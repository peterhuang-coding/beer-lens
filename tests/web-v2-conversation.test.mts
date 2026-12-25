import test from "node:test";
import assert from "node:assert/strict";
import { parseTurn } from "../lib/web-v2/intent.ts";
import { patchConstraints, respond } from "../lib/web-v2/respond.ts";
import type { ShortTermMemory } from "../lib/beer-agent/memory/short-term.ts";

const sample: ShortTermMemory = {
  conversationId: "case",
  updatedAt: "",
  userId: "local",
  recentTurns: [],
  lastMenu: {
    traceId: "blue",
    source: "ocr",
    createdAt: "",
    candidates: [
      { menuIndex: 31, displayName: "甲", style: "West Coast IPA", price: 85, volumeMl: 425 },
      { menuIndex: 42, displayName: "乙", style: "Hazy IPA", price: 90, volumeMl: 300 },
      { menuIndex: 53, displayName: "丙", style: "Kölsch", price: 55, volumeMl: 425 },
    ].map((c) => ({
      ...c,
      candidateId: String(c.menuIndex),
      currency: "CNY",
      brewery: "sample",
      abv: 5,
      reason: "",
      riskFlags: [],
      hops: [],
      evidence: [],
      worthScore: 0,
      fitScore: 0,
    })),
  },
};
test("same sentence carries taste, price and both IDs. Revision preserves other conditions", () => {
  const q = "我不太能接受苦味，31号和42号只选一杯，预算90，给个理由。";
  const t = parseTurn(q);
  assert.deepEqual(t, { ids: [31, 42], action: "compare", soft: true, budget: 90 });
  const a = respond(sample, { id: "follow_up_filter", method: "local", trace: "blue", turn: t }, q);
  assert.equal(a.picks.topPick.candidateId, "42");
  assert.match(a.reply, /柔和/);
  const next = patchConstraints(patchConstraints([], t), parseTurn("预算降到八十，只要 IPA"));
  assert.deepEqual(new Set(next), new Set(["不苦", "IPA", "maxPrice:80"]));
  const end = parseTurn("算了，不限 IPA，来杯清爽的，还是八十以内。");
  assert.deepEqual(new Set(patchConstraints(next, end)), new Set(["不苦", "crisp", "maxPrice:80"]));
});
test("discount is not a budget, snapshot mismatch and invalid IDs never produce picks", () => {
  assert.equal(parseTurn("会员85折").budget, undefined);
  for (const [trace, q] of [
    ["red", "31号和42号选哪个"],
    ["blue", "31号和32号选哪个"],
  ]) {
    const result = respond(sample, { id: "follow_up_filter", method: "local", trace, turn: parseTurn(q) }, q);
    assert.equal(result.picks.topPick.candidateId, "");
    assert.equal(result.candidates.length, 0);
  }
});
test("never select a beer against a previously set hard cap in a comparison", () => {
  const a = respond(
    { ...sample, currentConstraints: ["maxPrice:80"] },
    { id: "follow_up_filter", method: "local", trace: "blue", turn: parseTurn("31号和42号选哪个") },
    "31号和42号选哪个",
  );
  assert.equal(a.picks.topPick.candidateId, "");
  assert.match(a.reply, /85/);
});
test("explicit bitterness reversal removes only that preference", () => {
  assert.deepEqual(patchConstraints(["不苦", "maxPrice:80", "IPA"], parseTurn("不怕苦")), [
    "maxPrice:80",
    "IPA",
  ]);
});
