/**
 * Harness Router — single invoke() entry for every Skill in the registry.
 *
 * The router stores skills in an in-memory Map keyed by SkillId. All public
 * functions are pure (no I/O), so they are safe to call from any module
 * without side effects beyond what's explicitly registered.
 *
 * Usage:
 *   registerSkill({ id: "menu_recommend", invoke: ... });
 *   const reply = await invokeSkill("menu_recommend", ctx);
 */

import type { Skill, SkillId, SkillContext, AgentReply } from "./types";

// ── In-memory registry ──

const skills = new Map<SkillId, Skill>();

// ── Registration ──

export function registerSkill(s: Skill): void {
  if (skills.has(s.id)) {
    // Last-registration wins. Warning lets us spot misconfiguration.
    console.warn(`[harness] overwriting skill "${s.id}"`);
  }
  skills.set(s.id, { ...s });
}

export function unregisterSkill(id: SkillId): boolean {
  return skills.delete(id);
}

export function getSkill(id: SkillId): Skill | undefined {
  return skills.get(id);
}

export function listSkills(): Skill[] {
  return [...skills.values()];
}

export function listEnabledSkillIds(): SkillId[] {
  return [...skills.values()].filter((s) => s.enabled).map((s) => s.id);
}

// ── Error shape returned by invokeSkill for disabled/unknown skills ──

// Only allow known transport codes through to the client, never provider text.
const knowledgeFailures = {
  MENU_CONTEXT: ["menu_context", "无法读取本轮酒单资料，请重新发酒单。"],
  SELECTION: ["text_unconfigured", "通用知识服务未配置。可以先发酒单，按编号问酒厂、度数、口感或预算。"],
  AUTH: ["text_auth", "知识服务鉴权失败，请检查访问权限。"],
  RATE_LIMIT: ["text_rate_limit", "知识服务当前限流，请稍后再试。"],
  TIMEOUT: ["text_timeout", "本轮知识问答超时，未得到可靠答案。"],
  NETWORK: ["text_network", "知识服务连接失败或上游暂不可用。"],
  PARSE: ["text_parse", "知识服务返回格式异常，无法核实回答。"],
} as const;
type KnowledgeFailure = keyof typeof knowledgeFailures;

export type InvokeError = {
  ok: false;
  error: "unknown_skill" | "skill_disabled" | "skill_failed" | "image_timeout" | (typeof knowledgeFailures)[KnowledgeFailure][0];
  /** Count preserves failure diagnostics without exposing provider response bodies. */
  error_count?: number;
  skill: SkillId;
  message: string;
};

export type InvokeOk = { ok: true } & AgentReply;

export type InvokeResult = InvokeOk | InvokeError;

// ── Single invoke() entry ──

/**
 * Dispatch a skill by id. The router is the ONLY supported way to run a skill
 * from inside the harness — callers must not import lib/skills/* directly.
 *
 * Behavior:
 *   - Unknown id         → throws `UnknownSkillError`
 *   - Known but disabled → returns `{ ok:false, error:"skill_disabled", ... }`
 *   - Executor failure  → returns a safe `{ ok:false, error:"skill_failed", ... }`
 *   - Successful reply  → returns `{ ok:true, ...reply }`
 *
 * The non-throwing disabled case lets the controller fall back gracefully
 * without try/catch noise.
 */
export async function invokeSkill(
  id: SkillId,
  ctx: SkillContext,
): Promise<InvokeResult> {
  const skill = getSkill(id);
  if (!skill) {
    throw new UnknownSkillError(id);
  }
  if (!skill.enabled) {
    return {
      ok: false,
      error: "skill_disabled",
      skill: id,
      message: `Skill "${id}" is currently disabled.`,
    };
  }
  const failure = (count: number): InvokeError => ({
    ok: false,
    error: "skill_failed",
    skill: id,
    error_count: count,
    message: "处理请求时服务暂时出错，请稍后重试；如果持续失败，请联系管理员检查服务配置。",
  });
  try {
    const reply = await skill.invoke(ctx);
    if (reply.errors?.length) {
      const code = reply.data?.textFailure;
      if (id === "beer_knowledge" && typeof code === "string" && Object.hasOwn(knowledgeFailures, code)) {
        const [error, message] = knowledgeFailures[code as KnowledgeFailure];
        return { ok: false, error, message, skill: id, error_count: reply.errors.length };
      }
      return failure(reply.errors.length);
    }
    return { ...reply, ok: true };
  } catch {
    // Provider errors may include response bodies, URLs, or credentials.
    // Keep the public result stable and never forward their raw messages.
    return failure(1);
  }
}

// ── Errors ──

export class UnknownSkillError extends Error {
  readonly id: SkillId;
  constructor(id: SkillId) {
    super(`Unknown skill: ${id}`);
    this.id = id;
    this.name = "UnknownSkillError";
  }
}
