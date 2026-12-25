import { isMenuQuestion, knowledgeFollowUpIntent, originBenchmarkIntent } from "../agent/skill-routing.ts";
import { readShortTermMemory } from "../beer-agent/memory/short-term.ts";
import { parseMenuInput } from "../beer-agent/recommendation/menu-input.ts";
import { wantsFullMenuList } from "../beer-agent/recommendation/reply-builder.ts";
import { isSingleMenuPrice } from "../skills/beer-knowledge/menu-price.ts";
import { parseBoard } from "./state.ts";
import { parseTurn } from "./intent.ts";
import type { Turn } from "./contract.ts";

export type Plan = {
  id: "menu_recommend" | "follow_up_filter" | "beer_knowledge";
  method: "local" | "model" | "unavailable";
  turn?: Turn;
  trace?: string;
};

// Only the Web endpoint opts in. V1 and the Feishu bot retain their own dispatch.
export async function planMenu(
  q: string,
  conversation: string,
  user: string,
  signal: AbortSignal,
): Promise<Plan | null> {
  const board = parseBoard(q);
  const lines = q.trim().split(/\r?\n/);
  if (board || (lines.length > 1 && parseMenuInput(q).items.length > 1)) {
    return { id: "menu_recommend", method: "local" };
  }
  const menu = (await readShortTermMemory(conversation, user))?.lastMenu;
  if (!menu?.candidates.length) return null;
  const trace = menu.traceId;
  const follow = (turn?: Turn, method: Plan["method"] = "local"): Plan => ({
    id: "follow_up_filter",
    method,
    trace,
    turn,
  });
  const local = parseTurn(q);
  const origin = /原厂|产地|当地|酒厂.*(?:价|贵|便宜|喝)|溢价|taproom/i.test(q);
  if (origin && originBenchmarkIntent(q, true)) return follow({ ...local, action: "other" });
  if (wantsFullMenuList(q)) return follow();
  if (/哪些.*(?:猜|推|写|证据)|证据.*(?:哪|出处)|依据.*哪/.test(q) || local.action === "source")
    return follow({ ...local, action: "source" });
  if (
    /酒花/.test(q) &&
    ((/跟|和|不同|区别|对比|比较/.test(q) && local.ids.length) ||
      (!local.ids.length && /推荐的|首选|刚才|上轮/.test(q)))
  )
    return follow({ ...local, action: "other" });
  if (isSingleMenuPrice(q)) return { id: "beer_knowledge", method: "local" };
  if (
    /评分|度数|几度|酒花|旗舰|经典款|酒厂|什么感觉|口感如何/.test(q) &&
    (isMenuQuestion(q) || knowledgeFollowUpIntent(q, true) || /酒花/.test(q))
  ) {
    return { id: "beer_knowledge", method: "local" };
  }
  // Keep specialist comparators for complex filters and explicit sorting.
  if (
    /拉格|世涛|小麦|皮尔森|酸啤|性价比|最划算|最便宜|折扣|会员|\d+折|ABV|IBU|\d+\s*(?:%|ml|毫升)|不喝\s*IPA|排除|只喝(?:拉格|小麦|世涛|酸啤)/i.test(
      q,
    )
  ) {
    return follow();
  }
  if (local.action !== "other") return follow(local);
  if (knowledgeFollowUpIntent(q, true) || isMenuQuestion(q)) return { id: "beer_knowledge", method: "local" };
  if (/第\s*[一二三四五六七八九十0-9]+款呢|^#\d+呢/.test(q)) return follow();
  if (/反馈|记一下|我打|我的口味|喝过|喝完|档案|纠正|什么是|什么叫|删除/.test(q)) return null;
  // Semantic escalation gets only the new short question. Never send an image,
  // the stored menu or prior conversation. No retry or provider fallback.
  if (
    process.env.BEER_V2_SEMANTIC === "1" &&
    process.env.CODING_PLAN_API_KEY &&
    lines.length === 1 &&
    q.length <= 240
  ) {
    try {
      const { interpret } = await import("./semantic.ts");
      const proposed = await interpret(q, signal, process.env.CODING_PLAN_API_KEY);
      if (proposed.action !== "other" && proposed.ids.every((id) => local.ids.includes(id))) {
        return follow({ ...proposed, ...local, action: proposed.action }, "model");
      }
      return follow({ action: "other", ids: [] }, "model");
    } catch {
      signal.throwIfAborted();
      return follow({ action: "other", ids: [] }, "unavailable");
    }
  }
  // An unresolved sentence must never become a new beer.
  return follow({ action: "other", ids: [] });
}
