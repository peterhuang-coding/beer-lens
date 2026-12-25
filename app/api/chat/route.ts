import type { RouteLLMResult } from "@/lib/harness/router-llm";
import { planMenu } from "@/lib/web-v2/planner";
import { runWebMenuImage } from "@/lib/harness/web-image-budget";
import { resolveWebIdentity } from "@/lib/beer-agent/web-identity";
/**
 * POST /api/chat — harness chat endpoint.
 *
 * Wire contract:
 *   Request:  application/json, { message: string, conversationId?: string }
 *   Response: text/event-stream
 *               event: meta     data: {"skill_id":"menu_recommend","reason":"..."}
 *               event: delta   data: {"text":"partial reply"}
 *               event: done    data: {"skill_id":"...", "latency_ms":1234}
 *               event: error   data: {"code":"...", "message":"..."}   (terminal)
 *
 * Pipeline:
 *   1. routeByLLM(userMessage)
 *   2. if skill_id is "none" or routing failed → emit a friendly fallback
 *   3. invokeSkill(skill_id, ctx) (deterministic)
 *   4. stream the skill's reply character-by-character (or compose via LLM)
 *
 * The endpoint never throws — every failure mode is converted to an
 * `error` SSE event so the client UI can show a toast and the connection
 * can be closed cleanly.
 */

import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { routeByLLM } from "@/lib/harness/router-llm";
import { invokeSkill, listEnabledSkillIds } from "@/lib/harness/router";
// Side-effect import: ensures the 8 default skills are registered before
// any rule lookup or skill invocation. Without this, listSkills() returns
// an empty array and every prompt would fall through to the LLM.
import "@/lib/harness/skill-registry";
import type { SkillId, SkillContext, AgentReply } from "@/lib/harness/types";
import { buildReplyComposerMessages } from "@/lib/harness/llm/prompts/reply-composer";
import { OpenAICompatibleProvider, streamToAsyncIterable } from "@/lib/harness/llm/openai-compatible";
import { loadLLMConfig } from "@/lib/harness/llm/config";
import { LLMConfigError, LLMUpstreamError, type ChatDelta } from "@/lib/harness/llm/provider";
import { appendStage, previewMessage } from "@/lib/harness/trace-buffer";
import { runWithTrace } from "@/lib/harness/trace-context";
import { runRulesForStage } from "@/lib/harness/rules-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ChatRequestBody {
  message?: unknown;
  conversationId?: unknown;
  imageDataUrl?: unknown;
  imageName?: unknown;
  imageType?: unknown;
}

const encoder = new TextEncoder();

function sseEvent(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// ── Beer-cache label lookup ───────────────────────────────────────────────
// The SkillResult.candidates array doesn't carry labelImage by default — it
// only carries text fields. We load data/beer_cache.json once at module
// load (≈200 KB, parsed once per process) and use it to attach label URLs
// + Untappd links so the chat UI can render beer cards with photos.

interface BeerCacheRecord {
  id: string;
  beerName: string;
  breweryName: string | null;
  labelImage: string | null;
  untappdUrl: string | null;
  ratingScore: number | null;
  ratingCount: number | null;
}

let _labelIndex: Map<string, BeerCacheRecord> | null = null;

function loadLabelIndex(): Map<string, BeerCacheRecord> {
  if (_labelIndex) return _labelIndex;
  try {
    const raw = readFileSync(
      join(process.cwd(), "data/beer_cache.json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as { beers: Record<string, BeerCacheRecord> };
    const idx = new Map<string, BeerCacheRecord>();
    for (const r of Object.values(parsed.beers ?? {})) {
      const key = `${r.beerName}::${r.breweryName ?? ""}`.toLowerCase();
      if (!idx.has(key)) idx.set(key, r);
    }
    _labelIndex = idx;
  } catch {
    _labelIndex = new Map();
  }
  return _labelIndex;
}

function enrichCandidateWithLabel(c: Record<string, unknown>): Record<string, unknown> {
  if (c.labelImage) return c;
  const idx = loadLabelIndex();
  const name = String(c.displayName ?? "").trim();
  const brewery = String(c.brewery ?? "").trim();
  if (!name) return c;
  const hit = idx.get(`${name}::${brewery}`.toLowerCase())
    ?? idx.get(`${name}::`.toLowerCase());
  if (!hit) return c;
  return {
    ...c,
    labelImage: hit.labelImage,
    untappdUrl: c.untappdUrl ?? hit.untappdUrl,
    untappdId: c.untappdId ?? hit.id,
  };
}

export async function POST(request: Request): Promise<Response> {
  const t0 = Date.now();

  const identity = resolveWebIdentity(request);
  const response = await runWithTrace({ root_ts: t0, parent_ts: null }, async () => {
    // ── Parse body ──────────────────────────────────────────────────────────
    let body: ChatRequestBody;
    try {
      body = (await request.json()) as ChatRequestBody;
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) {
      return NextResponse.json({ error: "message required" }, { status: 400 });
    }
    const imageDataUrl =
      typeof body.imageDataUrl === "string" && body.imageDataUrl.startsWith("data:")
        ? body.imageDataUrl
        : undefined;
    // Server-side guard: reject absurdly large images that the client
    // compressor failed to shrink. 8MB cap leaves headroom for a 6MB
    // compressed JPEG + JSON envelope.
    if (imageDataUrl && imageDataUrl.length > 8 * 1024 * 1024) {
      return NextResponse.json(
        { error: "image_too_large", message: "Image dataUrl exceeds 8MB even after client compression. Please use a smaller image." },
        { status: 413 },
      );
    }
    const imageName =
      typeof body.imageName === "string" ? body.imageName : undefined;
    const imageType =
      typeof body.imageType === "string" ? body.imageType : undefined;
    const conversationId =
      typeof body.conversationId === "string" && body.conversationId
        ? body.conversationId
        : `conv_${Date.now().toString(36)}`;

  // ── Route via LLM ──────────────────────────────────────────────────────
  // pre-route hook: rules can override to "label_check" etc. if the LLM
  // would otherwise pick "unclear" (rule 4: routing-freshness-pre-override).
  const preRoute = runRulesForStage("pre-route", { message }, { root_ts: t0, parent_ts: null });
  if (preRoute.action?.kind === "route_override") {
    // Don't bother with full re-route; honour the override and skip the LLM.
    appendStage(t0, null, "route:override", {
      decision: { from: "pre-route-rule", to: preRoute.action.skill_id, reason: preRoute.action.reason },
    });
  }
  const v2 = process.env.BEER_WEB_V2 === "1";
  const plan = v2 && !imageDataUrl && preRoute.action?.kind !== "route_override"
    ? await planMenu(message, conversationId, identity.userId, request.signal) : null;
  let routeRes: RouteLLMResult = plan
    ? { ok:true, source:plan.method === "model" ? "llm" : "rule",
        decision:{skill_id:plan.id,params:{},reason:"web-v2/" + plan.method} }
    : await routeByLLM(message, { root_ts: t0, parent_ts: null, hasImage: !!imageDataUrl });
  if (preRoute.action?.kind === "route_override") {
    routeRes = {
      ok: true,
      decision: { skill_id: preRoute.action.skill_id, params: {}, reason: preRoute.action.reason },
      source: "rule" as const,
    };
  }
  // post-route hook: rule 5 logs low-confidence LLM routes.
  runRulesForStage(
    "post-route",
    {
      message,
      skill_id: routeRes.ok ? routeRes.decision.skill_id : undefined,
      source: routeRes.ok ? routeRes.source : "error",
    },
    { root_ts: t0, parent_ts: null },
  );
  if (!routeRes.ok) {
    // Routing failed — return a streaming error rather than 500 so the UI
    // can display the cause without losing the connection.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          sseEvent("error", { code: routeRes.reason, message: {
            config: "通用问题分类服务未配置。请试试按酒单编号提问，或直接说预算和口味。",
            upstream: "问题分类服务暂不可用，请稍后再试。",
            parse: "无法解析问题分类结果，请换一种问法。",
            unknown_skill: "当前没有可处理这类问题的功能。",
          }[routeRes.reason] }),
        );
        controller.enqueue(
          sseEvent("done", { skill_id: "none", latency_ms: Date.now() - t0 }),
        );
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  }
  const { skill_id, params, reason } = routeRes.decision;
  // 水下思考:路由/识别/匹配的关键步骤,SSE 发给前端「🔍 思考过程」展示
  const thinkingSteps: string[] = [];
  thinkingSteps.push(
    `路由:${routeRes.source === "rule" ? "关键词规则" : "LLM"} → ${skill_id} · ${reason || "无原因"}`,
  );

  // ── Build SSE stream ────────────────────────────────────────────────────
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(sseEvent("meta", { skill_id, reason, params }));

        // Path A: no skill fits → friendly fallback line.
        if (skill_id === "none") {
          const reply = "我还在学习中,先告诉我你想推荐啤酒、查酒标,还是聊点啤酒知识?";
          controller.enqueue(sseEvent("delta", { text: reply }));
          controller.enqueue(sseEvent("done", { skill_id, latency_ms: Date.now() - t0 }));
          appendStage(t0, null, "chat", {
            message: previewMessage(message),
            skill_id: "none",
            source: "none",
            ok: true,
            candidate_count: 0,
            has_image: !!imageDataUrl,
            reason,
            started_at: t0,
            ts: t0,
          });
          controller.close();
          return;
        }

        // Path B: invoke the skill deterministically.
        const ctx: SkillContext = {
          request: {
            // Minimal BeerDialogRequest — only fields the harness uses today.
            channel: "web",
            userId: identity.userId,
            conversationId,
            turnId: `t_${Date.now().toString(36)}`,
            messages: [{ role: "user", content: message }],
            image: imageDataUrl
              ? {
                  dataUrl: imageDataUrl,
                  name: imageName ?? "upload",
                  type: imageType ?? "image/png",
                }
              : undefined,
          },
          userId: identity.userId,
          conversationId,
          params: v2 ? { ...params, webPlan: plan } : params,
          _trace_ctx: { root_ts: t0, parent_ts: null },
          // Forward skill progress (vision OCR etc.) to the client so the
          // user sees which stage is running.
          onProgress: (evt) => {
            const messages: Record<string, string> = {
              vision: "正在识别酒单文字和价格…",
              ocr: "📝 正在抽取文本…",
              recommendation: "🧠 正在生成推荐…",
            };
            const stageNames: Record<string, string> = {
              vision: "图片识别",
              ocr: "文本抽取",
              recommendation: "推荐分析",
            };
            let text = "";
            if (evt.type === "stage_start") {
              text = messages[evt.stage ?? ""] ?? `⏳ ${evt.label ?? evt.stage ?? "处理中"}…`;
            } else if (evt.type === "stage_done") {
              text = `✅ ${stageNames[evt.stage ?? ""] ?? evt.label ?? evt.stage ?? "步骤"}完成`;
            } else if (evt.type === "enrich_start") {
              text = `📚 正在匹配酒库（${evt.count ?? 0} 款候选）…`;
            } else if (evt.type === "enrich_progress") {
              text = `📚 匹配中 ${evt.done ?? 0}/${evt.total ?? "?"}…`;
            }
            if (text) {
              controller.enqueue(sseEvent("progress", { text, stage: evt.stage }));
            }
          },
        };
        // pre-skill hook: rule 2 (cross-skill-freshness-block) reads
        // annotations.label_check.freshness and may block here.
        const preSkill = runRulesForStage(
          "pre-skill",
          {
            message,
            skill_id,
            source: routeRes.source,
            annotations: {}, // filled in by previous rules; pre-skill sees starter #2's
          },
          { root_ts: t0, parent_ts: null },
        );
        if (preSkill.action?.kind === "block") {
          controller.enqueue(
            sseEvent("error", { code: "rule_block", message: preSkill.action.reason }),
          );
          controller.enqueue(sseEvent("done", { skill_id, latency_ms: Date.now() - t0 }));
          appendStage(t0, null, "chat", {
            message: previewMessage(message),
            skill_id,
            source: "rule",
            ok: false,
            error_code: "rule_block",
            candidate_count: 0,
            has_image: !!imageDataUrl,
            reason: preSkill.action.reason,
            started_at: t0,
            ts: t0,
          });
          controller.close();
          return;
        }
        const result = imageDataUrl && skill_id === "menu_recommend"
          ? await runWebMenuImage(ctx, t0, request.signal, input => invokeSkill("menu_recommend", input))
          : await invokeSkill(skill_id as SkillId, ctx);
        if (!result.ok) {
          controller.enqueue(
            sseEvent("error", { code: result.error, message: imageDataUrl && skill_id === "menu_recommend" && result.error === "skill_failed"
              ? "这张酒单没能识别成功。请拍近一些，或直接粘贴酒名、价格和容量。"
              : result.message }),
          );
          controller.enqueue(sseEvent("done", { skill_id, latency_ms: Date.now() - t0 }));
          appendStage(t0, null, "chat", {
            message: previewMessage(message),
            skill_id,
            source: routeRes.source,
            ok: false,
            error_code: result.error,
            candidate_count: 0,
            has_image: !!imageDataUrl,
            decision: { error_count: result.error_count ?? 0 },
            started_at: t0,
            ts: t0,
          });
          controller.close();
          return;
        }

        const skillReply: AgentReply = result;

        // post-skill hook: rule transform_reply may rewrite the user-visible
        // text. Annotations accumulate onto the SSE result payload so the
        // chat UI can read profile.bias_style etc.
        const postSkill = runRulesForStage(
          "post-skill",
          {
            message,
            skill_id,
            source: routeRes.source,
            candidates: skillReply.candidates,
            reply: skillReply.reply,
          },
          { root_ts: t0, parent_ts: null },
        );
        if (postSkill.transformedReply) {
          appendStage(t0, null, "skill:reply_transformed", {
            decision: { from: skillReply.reply, to: postSkill.transformedReply },
          });
          skillReply.reply = postSkill.transformedReply;
        }

        // Emit candidates/picks as their own SSE event so the chat UI can
        // render beer cards (labelImage + brewery + score) instead of just
        // text. Backwards compatible: any client that ignores "result" still
        // gets the full delta text below.
        const enrichedCandidates = (skillReply.candidates ?? []).map((c) => {
          if (skill_id !== "menu_recommend" && skill_id !== "follow_up_filter") {
            return enrichCandidateWithLabel(c as unknown as Record<string, unknown>);
          }
          // Use the same dated, version-aware rating as the written menu.
          // A name-only cache hit must not add a score, link or label.
          const rating = c.dossier?.rating?.usable ? c.dossier.rating : null;
          return {
            ...c,
            untappdScore: rating?.value.score ?? null,
            untappdRatingCount: rating?.value.count ?? null,
            ratingCheckedAt: rating?.checkedAt ?? null,
            untappdUrl: rating?.url ?? null,
            labelImage: rating ? c.labelImage : null,
          };
        });
        const hasLabels = enrichedCandidates.some((c) => (c as { labelImage?: string | null }).labelImage);
        const scoredCount = enrichedCandidates.filter(
          (c: unknown) => (c as { untappdScore?: number | null }).untappdScore != null,
        ).length;
        thinkingSteps.push(
          `识别/匹配:${(skillReply.candidates ?? []).length} 款候选,${scoredCount} 款带评分`,
        );

        // 水下思考 → 前端展示
        controller.enqueue(sseEvent("thinking", { steps: thinkingSteps }));

        // 多轮记忆:写会话 STM,追问「第2款呢 / 不太苦的」才有上下文
        try {
          const { updateShortTermMemory } = await import(
            "@/lib/beer-agent/memory/short-term"
          );
          const emptyPick = { candidateId: "", label: "" };
          const safePicks = skillReply.picks ?? {
            topPick: emptyPick,
            safePick: emptyPick,
            explorePick: emptyPick,
            avoidOrCaution: emptyPick,
          };
          // Budget changes can be routed to menu_recommend but reuse the
          // current menu. Write once, after post-processing, using the actual intent.
          await updateShortTermMemory(
            ctx.request,
            {
              traceId: String(t0),
              turnId: ctx.request.turnId,
              candidates: skillReply.candidates ?? [],
              picks: safePicks,
              reply: skillReply.reply,
              intentResult: { intent: skillReply.skillId === "follow-up-filter" ? "follow_up_filter" : skill_id },
            } as never,
            typeof skillReply.data?.focusId === "string" && typeof skillReply.data?.menuTrace === "string"
              ? { candidateId: skillReply.data.focusId, traceId: skillReply.data.menuTrace }
              : undefined,
            v2 ? {plan, pair: Array.isArray(skillReply.data?.webPair) ? skillReply.data.webPair : undefined} : undefined,
          );
        } catch (err) {
          console.warn("[chat] stm write failed:", err);
        }

        controller.enqueue(
          sseEvent("result", {
            skill_id,
            reply: skillReply.reply,
            candidates: enrichedCandidates,
            picks: skillReply.picks,
            profileSummary: skillReply.profileSummary ?? "",
            hasLabels,
          }),
        );
        appendStage(t0, null, "chat", {
          message: previewMessage(message),
          skill_id,
          source: routeRes.source,
          ok: true,
          candidate_count: enrichedCandidates.length,
          has_image: !!imageDataUrl,
          reason,
          started_at: t0,
          ts: t0,
        });

        // Path C: optionally stream the composer output. The composer is OFF
        // by default because the reasoning model (doubao-seed-evolving) eats
        // 30-60s on a 200-token wrapper pass and the skill's own reply is
        // already a polished line. Opt back in via LLM_COMPOSE_REPLY=1 if
        // you need the composer for a specific skill.
        const useComposer = !plan && !imageDataUrl && process.env.LLM_COMPOSE_REPLY === "1";
        const composerStream = useComposer ? await tryCompose(message, skill_id, skillReply) : null;
        if (composerStream) {
          for await (const delta of composerStream) {
            if (delta.contentDelta) {
              controller.enqueue(sseEvent("delta", { text: delta.contentDelta }));
            }
          }
        } else {
          // Static fallback — chunk the skill reply so the UI gets a "stream".
          const text = skillReply.reply || "(无回复)";
          const CHUNK = 4;
          for (let i = 0; i < text.length; i += CHUNK) {
            controller.enqueue(sseEvent("delta", { text: text.slice(i, i + CHUNK) }));
          }
        }

        controller.enqueue(
          sseEvent("done", {
            skill_id,
            latency_ms: Date.now() - t0,
            enabled: listEnabledSkillIds(),
          }),
        );
        controller.close();
      } catch (err) {
        controller.enqueue(
          sseEvent("error", {
            code: "internal",
            message: "本地处理出错，请稍后再试。",
          }),
        );
        controller.enqueue(sseEvent("done", { skill_id, latency_ms: Date.now() - t0 }));
        appendStage(t0, null, "chat", {
          message: previewMessage(message),
          skill_id: skill_id ?? "error",
          source: "error",
          ok: false,
          error_code: "internal",
          candidate_count: 0,
          has_image: !!imageDataUrl,
          reason,
          started_at: t0,
          ts: t0,
        });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
  });
  if (identity.setCookie) response.headers.append("Set-Cookie",identity.setCookie);
  return response;
}

/**
 * Try the LLM reply composer. Returns null on any error so the caller can
 * fall back to streaming the static skill reply.
 */
async function tryCompose(
  userMessage: string,
  skillId: string,
  skillReply: AgentReply,
): Promise<AsyncIterable<ChatDelta> | null> {
  try {
    const provider = new OpenAICompatibleProvider(loadLLMConfig());
    const messages = buildReplyComposerMessages(userMessage, skillId, skillReply);
    const stream = await provider.chat({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: 0.4,
      maxTokens: 200,
      stream: true,
    });
    return streamToAsyncIterable(stream);
  } catch (err) {
    if (err instanceof LLMConfigError || err instanceof LLMUpstreamError) return null;
    return null;
  }
}
