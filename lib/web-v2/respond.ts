import type { BeerCandidate, Pick } from "../beer-agent/types.ts";
import type { SkillResult } from "../agent/types.ts";
import type { ShortTermMemory } from "../beer-agent/memory/short-term.ts";
import { answerLocalMenu } from "../skills/beer-knowledge/local-answer.ts";
import { buildOriginComparison, loadOriginEstimateData } from "../beer-agent/recommendation/origin-price.ts";
import { normalizedCurrency } from "../beer-agent/recommendation/currency.ts";
import { sourcedTasteHint } from "../beer-agent/recommendation/reply-builder.ts";
import { constraintFailures } from "../beer-agent/recommendation/constraints.ts";

import { advise } from "./advice.ts";
import type { Pref, Turn } from "./contract.ts";
import type { Plan } from "./planner.ts";

const asRow = (c: BeerCandidate) => ({
  ...c,
  currency: normalizedCurrency(c),
  price: c.price ?? null,
  volumeMl: c.volumeMl ?? null,
});
function asPick(c?: BeerCandidate): Pick {
  return {
    candidateId: c?.candidateId ?? "",
    label: c?.displayName ?? "",
    reason: c ? "见本轮比较" : "暂无",
    worthScore: c?.worthScore ?? 0,
    fitScore: c?.fitScore ?? 0,
  };
}

export function preferences(tokens: string[]): Pref {
  const cap = tokens.find((c) => c.startsWith("maxPrice:"));
  return {
    ...(cap ? { budget: Number(cap.split(":")[1]) } : {}),
    ipa: tokens.includes("IPA"),
    soft: tokens.includes("不苦"),
    crisp: tokens.includes("crisp"),
  };
}
export function patchConstraints(tokens: string[], turn: Turn) {
  const keep = tokens.filter(
    (c) =>
      !(turn.ipa !== undefined && /^(?:IPA|lager|wheat|sour|stout|excludeStyle:)/.test(c)) &&
      !(turn.soft !== undefined && /^(?:不苦|想喝苦|不怕苦)$/.test(c)) &&
      !(turn.crisp !== undefined && c === "crisp") &&
      !(turn.budget !== undefined && /^(?:max|min)Price:/.test(c)),
  );
  if (turn.ipa) keep.push("IPA");
  if (turn.soft) keep.push("不苦");
  if (turn.crisp) keep.push("crisp");
  if (turn.budget != null) keep.push("maxPrice:" + turn.budget);
  return keep;
}

export function respond(stm: ShortTermMemory, plan: Plan, question: string): SkillResult {
  const menu = stm.lastMenu!;
  const all = menu.candidates;
  const turn = plan.turn!;
  const active = all.find((c) => c.candidateId === stm.activeBeer?.candidateId);
  const previous = stm.webPair ?? [];
  const focused = stm.webFocus ?? [];
  const prefs = preferences(stm.currentConstraints ?? []);
  function reply(text: string, chosen: number[] = [], pair?: number[]): SkillResult {
    const [a, b] = chosen.map((n) => all.find((c) => c.menuIndex === n));
    return {
      skillId: "follow-up-filter",
      reply: text,
      profileSummary: "",
      errors: [],
      candidates: pair ? all : [],
      picks: { topPick: asPick(a), safePick: asPick(b), explorePick: asPick(), avoidOrCaution: asPick() },
      data: { webPair: pair },
    };
  }
  if (menu.traceId !== plan.trace) return reply("酒单刚有更新，请按最新编号再问一次。");
  for (const id of turn.ids) {
    if (all.filter((c) => c.menuIndex === id).length !== 1)
      return reply("这张酒单无法唯一确认 #" + id + "，请核对编号。");
  }
  const subject = turn.ids.length ? all.find((c) => c.menuIndex === turn.ids[0]) : active;
  if (turn.action === "source") {
    if (!subject) return reply("请告诉我要核对哪一杯的编号。");
    const lastQuestion = stm.recentTurns.at(-1)?.userText ?? "";
    const hint = /酒花/.test(lastQuestion)
      ? answerLocalMenu(stm, "#" + subject.menuIndex + " 用了什么酒花？")
      : sourcedTasteHint(asRow(subject));
    return reply(
      "#" +
        subject.menuIndex +
        " " +
        subject.displayName +
        "\n" +
        (hint ? "可追溯的款级资料 · " + hint + "\n不能据此认定为酒厂原话。" : "暂未核实该款的酒厂原文。") +
        "\n口味方向是按风格推测。价格和杯量来自这张酒单。",
    );
  }
  if (turn.action === "other") {
    if (/原厂|酒厂|产地|当地|溢价|taproom/i.test(question) && subject) {
      const c = asRow(subject);
      const actual = buildOriginComparison([c], [], question, loadOriginEstimateData(), true);
      if (actual?.rows[0]?.tier === "actual") return reply(actual.reply);
      const price =
        c.currency === "CNY" && c.price && c.volumeMl
          ? "本店 " +
            c.price +
            " 元 / " +
            c.volumeMl +
            " ml，约 " +
            ((100 * c.price) / c.volumeMl).toFixed(2) +
            " 元 / 100 ml。"
          : "";
      return reply(
        "#" +
          c.menuIndex +
          " " +
          c.displayName +
          " · " +
          price +
          "没查到同款同版本的酒厂堂饮生啤实价，无法判断真实溢价。",
      );
    }
    if (question.includes("酒花") && subject) {
      const ids = [...new Set([...(turn.ids.length < 2 && active ? [active.menuIndex] : []), ...turn.ids])];
      return reply(
        ids
          .map((n) => answerLocalMenu(stm, "#" + n + " 用了什么酒花？") ?? "#" + n + " 酒花资料不足。")
          .join("\n") + "\n仅对照已核实的酒花，资料缺失不代表没有使用。",
      );
    }
    return reply(
      (plan.method === "unavailable" ? "语义服务暂不可用。" : "") +
        "我没把握你指的是哪杯，已保留原酒单。可以说“3号和6号比一比”或“预算80元，怕苦”。",
    );
  }
  const ids = turn.ids.length
    ? turn.ids
    : turn.action === "difference" || turn.action === "compare"
      ? /这两|刚才两/.test(question) && focused.length === 2
        ? focused
        : previous
      : [];
  if (["difference", "compare"].includes(turn.action) && ids.length !== 2)
    return reply("要比哪两杯的价格？请给我两个编号。");
  const rows = (
    ids.length
      ? ids.map((id) => all.find((c) => c.menuIndex === id)).filter((c): c is (typeof all)[number] => !!c)
      : all
  ).map(asRow);
  const constraints = patchConstraints(stm.currentConstraints ?? [], turn);
  const otherLimits = constraints.filter(
    (token) =>
      !["IPA", "crisp", "不苦", "想喝苦", "不怕苦"].includes(token) && !token.startsWith("maxPrice:"),
  );
  const allowed = rows.filter((row) => !constraintFailures(row, otherLimits).length);
  if (!allowed.length) return reply("当前酒单没有符合其他筛选条件的酒。要先取消限制吗？", [], []);
  // A factual comparison remains answerable when neither glass can be bought
  // within the budget. Do not turn a comparison into an over-budget pick.
  if (
    turn.action === "difference" &&
    rows.length === 2 &&
    rows.some((r) => constraintFailures(r, constraints).length)
  ) {
    const comparison = advise(rows, {}, { action: "difference", ids });
    return reply("只比较标价，未满足当前筛选条件的酒不作推荐。\n" + comparison.reply);
  }
  const result = advise(allowed, prefs, turn);
  return reply(result.reply, result.picks, ids.length === 2 ? ids : result.picks.slice(0, 2));
}
