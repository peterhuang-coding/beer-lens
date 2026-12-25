/** Recommendation uses one constraint/decision path for images, text and follow-ups. */
import { parseBoard } from "../../web-v2/state.ts";
import type { Plan } from "../../web-v2/planner.ts";
import type { AgentContext, SkillResult } from "@/lib/agent/types";
import type { BeerCandidate } from "@/lib/beer-agent/types";
import { VisionError, suggest as suggestVisionError } from "../../multimodal/index.ts";
import { resolveImageCall } from "../../multimodal/image-routing.ts";
import { originBenchmarkIntent } from "../../agent/skill-routing.ts";
import { extractConstraints, mergeConstraints } from "../../beer-agent/recommendation/constraints.ts";
import { parseMenuInput, inferStyle, hasNamedMenuItems, parseOrdinalReference } from "../../beer-agent/recommendation/menu-input.ts";
import { recommendFromCandidates } from "../../beer-agent/recommendation/decision.ts";
import { buildImageReply, wantsFullMenuList, isGenericImageRequest } from "../../beer-agent/recommendation/reply-builder.ts";
import type { ScoredCandidate } from "../../beer-agent/recommendation/types.ts";
import { formatImageCoverageNote } from "../../beer-agent/menu-coverage.ts";
import { readShortTermMemory } from "../../beer-agent/memory/short-term.ts";
import { throwIfTurnExpired } from "../../beer-agent/turn-deadline.ts";

function emptyPicks(): SkillResult["picks"] {
  const e = { candidateId: "", label: "", reason: "暂无", worthScore: 0, fitScore: 0 };
  return { topPick: e, safePick: e, explorePick: e, avoidOrCaution: e };
}

async function finish(ctx: AgentContext, candidates: BeerCandidate[], requestText: string, newMenu: boolean, initialMenu = false): Promise<SkillResult> {
  throwIfTurnExpired({ signal: ctx.signal });
  const { getProfileMemory } = await import("@/lib/beer-agent/memory/profile");
  const { isMemoryReadEnabled } = await import("@/lib/beer-agent/memory/memory-experiment");
  const memoryEnabled = await isMemoryReadEnabled(ctx.userId).catch(()=>false);
  const profile = memoryEnabled ? await getProfileMemory(ctx.userId).catch(()=>null) : null;
  const stm = newMenu ? null : await readShortTermMemory(ctx.conversationId,ctx.userId);
  const constraints = mergeConstraints(stm?.currentConstraints??[],extractConstraints(requestText));
  return {
    skillId: newMenu ? "recommend" : "follow-up-filter",
    ...recommendFromCandidates(candidates, profile, constraints, memoryEnabled, requestText, {
      initialMenu: ctx.channel === "web" && requestText.trim() ? wantsFullMenuList(requestText) : initialMenu,
      compact: ctx.channel === "feishu" || ctx.channel === "web",
      web: ctx.channel === "web",
    }),
    profileSummary: profile?.summary ?? "",
    errors: [],
  };
}

async function handleImage(ctx: AgentContext): Promise<SkillResult> {
  try {
    const { runImagePipeline, runLocalMenuKnowledge } = await import("@/lib/beer-agent/provider");
    if (ctx.channel === "web") {
      const { readLocalTapBoard } = await import("../../beer-agent/local-tap-board.ts");
      ctx.onProgress?.({ type: "stage_start", stage: "ocr" });
      const rows = await readLocalTapBoard(ctx.imageDataUrl!, ctx.signal);
      throwIfTurnExpired({ signal: ctx.signal });
      if (rows.length) {
        const local = await runLocalMenuKnowledge(rows, { onProgress: ctx.onProgress, signal: ctx.signal });
        const result = await finish(ctx, local.candidates, ctx.lastUserText, true);
        result.reply += "\n本机从图中读到 " + rows.length + " 款，仅比较读清的酒款。";
        return result;
      }
      if (process.env.BEER_WEB_MENU_LOCAL_ONLY === "1") {
        return {
          skillId: "recommend", candidates: [], picks: emptyPicks(), errors: [], profileSummary: "",
          reply: "本机没能可靠读出这张新酒单。请靠近拍清编号、价格和容量，或粘贴酒单文字。这次没有切换酒单，继续追问会沿用上次成功读到的内容。",
        };
      }
    }
    const resolved = resolveImageCall();
    // Legacy keeps its existing guard verbatim; package mode is already
    // fail-closed (AUTH) when the package key is missing.
    if (resolved.mode === "legacy" && !resolved.apiKey) {
      throw new Error("OPENROUTER_API_KEY not configured");
    }
    const pipeline = await runImagePipeline(resolved.apiKey,ctx.imageDataUrl!,ctx.lastUserText,ctx.profileSummary??"",ctx.onProgress,{ signal: ctx.signal });
    // A new image switches the active topic and every scored candidate is
    // kept for short-term memory. Only a recognition-only photo gets the
    // short direction prompt; concrete constraints, value comparisons,
    // whole-menu requests and no-match/clarification replies stay verbatim.
    const requestText = ctx.lastUserText;
    const result = await finish(ctx,pipeline.candidates,requestText,true,wantsFullMenuList(requestText));
    if (result.candidates.length > 0 && !(ctx.channel === "web" && isGenericImageRequest(requestText))) {
      result.reply = buildImageReply(
        result.candidates as unknown as ScoredCandidate[],
        result.picks,
        requestText,
        result.reply,
      );
    }
    // A lower row count can be a correct read of a cropped/reflective menu.
    // Surface the model's own boundaries; never silently call it complete.
    const coverage = formatImageCoverageNote(pipeline.stages?.extracted, pipeline.candidates.length);
    if (coverage) result.reply = `${coverage}\n\n${result.reply}`;
    return result;
  } catch (err) {
    // A deadline/caller abort is terminal; do not turn it into a content
    // fallback that looks like an ordinary analysis failure.
    if (ctx.signal?.aborted) throwIfTurnExpired({ signal: ctx.signal });
    return {skillId:"recommend",reply:err instanceof VisionError?suggestVisionError(err):"抱歉，分析这张图片时出错了。请再试一次或直接告诉我酒名。",candidates:[],picks:emptyPicks(),profileSummary:"",errors:[err instanceof Error?err.message:String(err)]};
  }
}

async function handleFollowUp(ctx: AgentContext): Promise<SkillResult> {
  const stm = await readShortTermMemory(ctx.conversationId,ctx.userId);
  const candidates:BeerCandidate[] = (stm?.lastMenu?.candidates??[]).map((c,i)=>({
    ...c,candidateId:c.candidateId,menuIndex:c.menuIndex??i+1,hops:c.hops??[],evidence:c.evidence??[],riskFlags:c.riskFlags??[],
    worthScore:0,fitScore:0,reason:"",untappdScore:c.rating??null,untappdRatingCount:c.ratingsCount??null,
  }));
  if (!candidates.length) return {skillId:ctx.messages.some(m=>m.role==="assistant")?"follow-up-filter":"fallback",reply:"我还没有可核验的完整酒单上下文。请重新发一下酒单图片或具体酒名和价格，我再按你的要求筛选。",candidates:[],picks:emptyPicks(),profileSummary:ctx.profileSummary??"",errors:[]};
  if (wantsFullMenuList(ctx.lastUserText)) return finish(ctx,candidates,ctx.lastUserText,false,true);
  const ordinal = parseOrdinalReference(ctx.lastUserText);
  if (ordinal != null && !/比较|比价|价差|差价|性价比|单位价/.test(ctx.lastUserText)) {
    const menuCandidate = candidates.find((candidate, index) => (candidate.menuIndex ?? index + 1) === ordinal);
    const rankedIds = [stm?.lastPicks?.topPick?.candidateId, stm?.lastPicks?.safePick?.candidateId, stm?.lastPicks?.explorePick?.candidateId]
      .filter((candidateId, index, all): candidateId is string => !!candidateId && all.indexOf(candidateId) === index);
    const rankedCandidate = candidates.find(candidate => candidate.candidateId === rankedIds[ordinal - 1]);
    const explicitMenu = /(?:菜单|酒单|原(?:菜单|酒单))/.test(ctx.lastUserText);
    const explicitRanking = /(?:推荐(?:列表)?(?:的)?|推荐结果|上次推荐)/.test(ctx.lastUserText);
    if (!explicitMenu && !explicitRanking && menuCandidate && rankedCandidate && menuCandidate.candidateId !== rankedCandidate.candidateId) {
      return {skillId:"follow-up-filter",reply:`“第 ${ordinal} 款”有两种含义：菜单第 ${ordinal} 款是 ${menuCandidate.displayName}，推荐列表第 ${ordinal} 款是 ${rankedCandidate.displayName}。请说明你问的是菜单序号还是推荐顺序。`,candidates:[],picks:emptyPicks(),profileSummary:ctx.profileSummary??"",errors:[]};
    }
    const selected = explicitRanking ? rankedCandidate : explicitMenu ? menuCandidate : menuCandidate ?? rankedCandidate;
    if (!selected) return {skillId:"follow-up-filter",reply:`当前菜单或推荐列表没有第 ${ordinal} 款，请使用已有序号重新选择。`,candidates:[],picks:emptyPicks(),profileSummary:ctx.profileSummary??"",errors:[]};
    return finish(ctx,[selected],ctx.lastUserText,false);
  }
  return finish(ctx,candidates,ctx.lastUserText,false);
}

async function handleText(ctx: AgentContext): Promise<SkillResult> {
  const board = ctx.channel==="web" && process.env.BEER_WEB_V2==="1" ? parseBoard(ctx.lastUserText) : null;
  const parsed = board ? {items:board, isMenu:true, requestText:""} : parseMenuInput(ctx.lastUserText);
  let items = parsed.items;
  if (parsed.isMenu && !items.length) return finish(ctx,[],parsed.requestText,true);
  if (!items.length) {
    const named = ctx.lastUserText.match(/[A-Za-z][A-Za-z0-9'’ -]{2,}/g)?.map(s=>s.trim()).filter(s=>! /^(?:IPA|NEIPA|ABV|stout|sour|lager|pilsner|hazy IPA|west coast IPA)$/i.test(s))??[];
    const queries = named.length ? named : genericRecommendationQueries(ctx.lastUserText);
    items = queries.map((beerName,i)=>({beerName,brewery:"",style:inferStyle(beerName),abv:0,ibu:null,price:null,volumeMl:null,menuIndex:i+1,rawText:beerName}));
  }
  const { runLocalMenuKnowledge } = await import("@/lib/beer-agent/provider");
  // Text and OCR share cache/DB/grounding and the final identity-gap queue.
  // Generic style exploration is not a collectible beer identity.
  const local = await runLocalMenuKnowledge(
    items.map(item=>({...item,serving:item.volumeMl!=null?`${item.volumeMl}ml`:"",confidence:1})),
    { queueKnowledgeGaps: parsed.isMenu || hasNamedMenuItems(parsed.items), signal: ctx.signal },
  );
  const candidates = local.candidates.map(c=>({...c,candidateId:c.candidateId.replace('ocr_','text_'),evidence:c.evidence.map(e=>e.source==='ocr'?{...e,source:'manual_user_input' as const}:e)}));
  return finish(
    ctx,
    candidates,
    parsed.isMenu||hasNamedMenuItems(parsed.items)?parsed.requestText:ctx.lastUserText,
    true,
    parsed.isMenu || parsed.items.length > 1,
  );
}

/**
 * A one-line request such as "我要喝 IPA，按毫升比价" is a follow-up, not a
 * new menu. A real text menu has multiple lines, a pipe separator, or a
 * price+volume offer line. This guard runs only when an active menu exists.
 */
function looksLikeMenuBlock(text: string): boolean {
  const lines = text.split(/\r?\n/).filter(line => line.trim() !== "");
  if (lines.length >= 2) return true;
  if (/\|/.test(text)) return true;
  return /\d+\s*(?:元|¥|￥)\s*(?:\/|／)?\s*\d+\s*(?:ml|毫升)/i.test(text);
}

function isFollowUpRequest(text: string): boolean {
  if (/(?:比价|性价比|单位价|每\s*100|按毫升|预算|哪款|推荐|要喝|想喝|怕苦|不苦|苦味|酒花|经典|多少钱|价格|第\s*[0-9一二三四五六七八九十]|原厂|原产|taproom|杯子|85折|八五折|会员|折扣|溢价|按酒厂|哪家酒厂|哪个酒厂)/i.test(text)) return true;
  return text.trim().length <= 20 && /(?:IPA|拉格|皮尔森|酸啤|世涛|黑啤|小麦)/i.test(text);
}

export async function execute(ctx:AgentContext,_params:Record<string,unknown>):Promise<SkillResult> {
  if(ctx.hasImage&&ctx.imageDataUrl) return handleImage(ctx);
  if (ctx.channel==="web" && process.env.BEER_WEB_V2==="1" && _params.webPlan) {
    const plan = _params.webPlan as Plan;
    if (plan.id==="menu_recommend") return handleText(ctx);
    if (plan.turn) {
      const current = await readShortTermMemory(ctx.conversationId, ctx.userId);
      if (current?.lastMenu) {
        const { respond } = await import("../../web-v2/respond.ts");
        return respond(current,plan,ctx.lastUserText);
      }
    }
    return handleFollowUp(ctx);
  }
  const parsed=parseMenuInput(ctx.lastUserText);
  const stm=await readShortTermMemory(ctx.conversationId,ctx.userId);
  const hasMenu=(stm?.lastMenu?.candidates.length??0)>0;
  // With an active menu, a short style/value question must use that menu.
  // Otherwise parseMenuInput can mistake "我要喝 IPA，按毫升比价" for a new
  // one-row menu and replace the 17-row snapshot.
  if (hasMenu && !looksLikeMenuBlock(ctx.lastUserText) &&
      (wantsFullMenuList(ctx.lastUserText) || originBenchmarkIntent(ctx.lastUserText, hasMenu) || isFollowUpRequest(ctx.lastUserText))) {
    return handleFollowUp(ctx);
  }
  if(parsed.isMenu) return handleText(ctx);
  const isFollowUp=isDeterministicShortQuestion(ctx.lastUserText)||extractConstraints(ctx.lastUserText).length>0||/第\s*[一二三四五六七八九十0-9]+|哪(?:款|个)|换一款|再来一杯|性价比|划算|单位价|最便宜|少花|省钱/.test(ctx.lastUserText);
  // A newly supplied proper name takes precedence over a style word inside it.
  const newName=hasNamedMenuItems(parsed.items);
  const referencesPrevious=/^(?:第\s*[一二三四五六七八九十0-9]+|(?:菜单|酒单|推荐(?:列表)?(?:的)?)?第\s*[一二三四五六七八九十0-9]+|这个|这里面|这几款|这几杯|哪(?:个|款)|有没有|酒精度高不高|放宽到|调整到|提高到)/.test(ctx.lastUserText);
  if((hasMenu || referencesPrevious) && (isFollowUp || referencesPrevious) && !newName) return handleFollowUp(ctx);
  return handleText(ctx);
}

export function isDeterministicShortQuestion(text: string): boolean {
  const normalized = (text || "").trim();
  if (normalized.length === 0 || normalized.length > 12) return false;
  const patterns: RegExp[] = [
    /^(哪款|哪一款|哪一种|哪一杯|哪一个)\s*[?？。.\s]*$/i,
    /^这个\s*[?？。.\s]*$/i,
    /^(hello|hi|hey|你好|在吗)\s*[!！?？。.\s]*$/i,
  ];
  return patterns.some((p) => p.test(normalized));
}

function genericRecommendationQueries(text: string): string[] {
  const queries: string[] = [];
  if (/west\s*coast\s*ipa|西海岸/i.test(text)) queries.push("West Coast IPA");
  if (/hazy\s*ipa|浑浊\s*IPA/i.test(text)) queries.push("Hazy IPA");
  if (/IPA|ipa/i.test(text)) { queries.push("West Coast IPA"); queries.push("IPA"); }
  if (/拉格|lager|皮尔森|pils/i.test(text)) queries.push("Lager");
  if (/世涛|stout/i.test(text)) queries.push("Stout");
  if (/酸|sour|gose/i.test(text)) queries.push("Sour");
  if (/小麦|wheat|白啤|wit/i.test(text)) queries.push("Wheat Beer");
  if (/清爽|不苦|淡|light/i.test(text)) queries.push("Pilsner", "Session IPA");
  if (/烈|重口|帝国|double|imperial/i.test(text)) queries.push("Imperial Stout", "Double IPA");
  if (queries.length === 0) queries.push("IPA", "Stout", "Lager", "Sour");
  return [...new Set(queries)].slice(0, 4);
}
