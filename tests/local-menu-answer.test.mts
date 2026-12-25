import test from "node:test";
import assert from "node:assert/strict";

import { answerLocalMenu } from "../lib/skills/beer-knowledge/local-answer.ts";
import type { MenuMemoryLike } from "../lib/skills/beer-knowledge/menu-context.ts";

function reviewed(overrides: Record<string, unknown> = {}) {
  return {
    usable: true,
    source: "brewery_site",
    sourceKind: "official",
    url: "https://brewery.example/beer",
    checkedAt: "2026-12-01T10:00:00Z",
    reviewStatus: "curated",
    excerpt: "synthetic evidence",
    ...overrides,
  };
}

function stringClaim(values: string[], overrides: Record<string, unknown> = {}) {
  return { ...reviewed(overrides), value: values };
}

function candidate(overrides: Record<string, unknown>) {
  return {
    candidateId: "c",
    menuIndex: 1,
    displayName: "Test Beer",
    brewery: "Test Brewery",
    style: "NEIPA",
    abv: 6.5,
    untappdScore: 4.9,
    untappdRatingCount: 999,
    ...overrides,
  };
}

function memory(
  candidates: unknown[],
  active?: NonNullable<MenuMemoryLike["activeBeer"]>,
): MenuMemoryLike {
  return {
    lastMenu: {
      traceId: "synthetic",
      source: "text",
      createdAt: "2026-12-01",
      candidates,
    },
    activeBeer: active ?? null,
  };
}

const activeSeven = { candidateId: "c7", displayName: "Seven", brewery: "Seven Brewery" };

test("3号 compound brewery and ABV question uses #3, name and menu-only label", () => {
  const mem = memory([
    candidate({ candidateId: "c3", menuIndex: 3, displayName: "Cloud Haze", brewery: "Cloud Brew", abv: 6.5 }),
    candidate({ candidateId: "c7", menuIndex: 7, displayName: "Seven", brewery: "Seven Brewery", abv: 8 }),
  ], activeSeven);
  const answer = answerLocalMenu(mem, "3号是哪家酒厂的？几度？");
  assert.ok(answer);
  assert.match(answer, /#3「Cloud Haze」/);
  assert.match(answer, /Cloud Brew/);
  assert.match(answer, /6\.5%/);
  assert.match(answer, /菜单标注 ABV/);
  assert.match(answer, /菜单标注/);
  assert.doesNotMatch(answer, /#7/);
});

test("第3款, #3 and this beer resolve through normalized references", () => {
  const mem = memory([
    candidate({
      candidateId: "c3",
      menuIndex: 3,
      displayName: "Cloud Haze",
      brewery: "Cloud Brew",
      dossier: {
        identity: { identityStatus: "confirmed" },
        hops: stringClaim(["Citra"], { url: "https://brewery.example/hops" }),
      },
    }),
    candidate({ candidateId: "c7", menuIndex: 7, displayName: "Seven", brewery: "Seven Brewery", abv: 8 }),
  ], activeSeven);

  const style = answerLocalMenu(mem, "第3款是什么风格？");
  assert.match(style ?? "", /#3「Cloud Haze」/);
  assert.match(style ?? "", /NEIPA/);

  const hops = answerLocalMenu(mem, "#3 用什么酒花？");
  assert.match(hops ?? "", /Citra/);
  assert.match(hops ?? "", /https:\/\/brewery\.example\/hops/);
  assert.match(hops ?? "", /快照/);
  assert.match(hops ?? "", /2026-12-01/);

  const here = answerLocalMenu(mem, "这款几度？");
  assert.match(here ?? "", /#7「Seven」/);
  assert.match(here ?? "", /8%/);
});

test("named beer resolves to its row and identity", () => {
  const mem = memory([candidate({ menuIndex: 4, displayName: "Julius", brewery: "Tree House" })]);
  const answer = answerLocalMenu(mem, "Julius 是哪家酒厂的？");
  assert.match(answer ?? "", /#4「Julius」/);
  assert.match(answer ?? "", /Tree House/);
});

test("7号好喝吗 compound sensory question reports missing proof and style generalities without raw score", () => {
  const mem = memory([candidate({
    candidateId: "c7",
    menuIndex: 7,
    displayName: "Seven",
    brewery: "Seven Brewery",
    untappdScore: 4.91,
    untappdRatingCount: 888,
    dossier: {
      identity: { identityStatus: "confirmed" },
      styleLayer: {
        source: "style_inference",
        style: "NEIPA",
        summary: "NEIPA 通常强调浑浊外观与热带水果香气。",
      },
    },
  })]);
  const answer = answerLocalMenu(mem, "7号好喝吗？什么口感？");
  assert.ok(answer);
  assert.match(answer, /#7「Seven」/);
  assert.match(answer, /风格通识/);
  assert.match(answer, /具体风味还没有核实/);
  assert.doesNotMatch(answer, /人评分/);
  assert.match(answer, /风格通识（非本款事实）/);
  assert.match(answer, /NEIPA 通常/);
  assert.doesNotMatch(answer, /4\.91/);
  assert.doesNotMatch(answer, /888/);
});

test("unreviewed, non-HTTPS or undated dossier claims are not proven", () => {
  const mem = memory([candidate({
    menuIndex: 3,
    displayName: "Proofless",
    dossier: {
      identity: { identityStatus: "confirmed" },
      hops: stringClaim(["Secret Hops"], { checkedAt: "" }),
      rating: {
        ...reviewed(),
        value: { score: 0, count: 20 },
      },
    },
  })]);
  const hops = answerLocalMenu(mem, "#3 酒花是什么？");
  assert.match(hops ?? "", /暂无已核实/);
  assert.doesNotMatch(hops ?? "", /Secret Hops/);
  const rating = answerLocalMenu(mem, "#3 评分多少？");
  assert.match(rating ?? "", /没有核实过的评分/);
  assert.doesNotMatch(rating ?? "", /0\/5/);

  const insecure = memory([candidate({
    menuIndex: 3,
    dossier: {
      identity: { identityStatus: "confirmed" },
      hops: stringClaim(["HTTP Hops"], { url: "http://brewery.example/hops" }),
    },
  })]);
  assert.doesNotMatch(answerLocalMenu(insecure, "#3 酒花") ?? "", /HTTP Hops/);
});

test("ABV observations and conflicts remain side by side", () => {
  const mem = memory([candidate({
    menuIndex: 3,
    displayName: "Versions",
    abv: 6,
    dossier: {
      identity: { identityStatus: "confirmed" },
      abv: {
        conflicted: true,
        observations: [
          { value: 6, ...reviewed({ url: "https://brewery.example/six" }) },
          { value: 7, ...reviewed({ url: "https://brewery.example/seven" }) },
        ],
      },
    },
  })]);
  const answer = answerLocalMenu(mem, "3号几度？");
  assert.match(answer ?? "", /6%/);
  assert.match(answer ?? "", /7%/);
  assert.match(answer ?? "", /来源存在冲突/);
  assert.match(answer ?? "", /不能自行选定/);
  assert.match(answer ?? "", /six/);
  assert.match(answer ?? "", /seven/);
});

test("valid rating uses dossier score/count and citation, never raw utScore", () => {
  const mem = memory([candidate({
    menuIndex: 7,
    displayName: "Rated",
    untappdScore: 3.2,
    untappdRatingCount: 10,
    dossier: {
      identity: { identityStatus: "confirmed" },
      rating: {
        ...reviewed({ url: "https://untappd.com/beer/synthetic" }),
        value: { score: 4.6, count: 321 },
      },
    },
  })]);
  const answer = answerLocalMenu(mem, "7号评分怎么样？");
  assert.ok(answer);
  assert.match(answer, /4\.6\/5/);
  assert.match(answer ?? "", /321 人评分/);
  assert.match(answer ?? "", /untappd\.com/);
  assert.match(answer ?? "", /快照/);
  assert.match(answer ?? "", /2026-12-01/);
  assert.doesNotMatch(answer, /3\.2/);
});

test("actual sensory evidence is cited and inference is not presented as fact", () => {
  const confirmed = memory([candidate({
    menuIndex: 7,
    dossier: {
      identity: { identityStatus: "confirmed" },
      sensory: stringClaim(["柑橘与松针"], { url: "https://review.example/taste" }),
      styleLayer: { source: "style_inference", style: "IPA", summary: "IPA 通常有明显酒花香气。" },
    },
  })]);
  const actual = answerLocalMenu(confirmed, "7号什么口感？");
  assert.match(actual ?? "", /本款感官证据/);
  assert.match(actual ?? "", /柑橘与松针/);
  assert.match(actual ?? "", /review\.example\/taste/);
  assert.match(actual ?? "", /风格通识（非本款事实）/);

  const inferred = memory([candidate({
    menuIndex: 8,
    dossier: {
      identity: { identityStatus: "confirmed" },
      sensory: stringClaim(["不应直接当成事实的推断风味"], { source: "agent_inference" }),
    },
  })]);
  const inference = answerLocalMenu(inferred, "8号口感如何？");
  assert.match(inference ?? "", /未核实推断/);
  assert.doesNotMatch(inference ?? "", /不应直接当成事实的推断风味/);
});

test("ambiguous names and unknown explicit numbers never fall back to active beer", () => {
  const mem = memory([
    candidate({ candidateId: "a", menuIndex: 1, displayName: "Helles", brewery: "Brew A", abv: 5 }),
    candidate({ candidateId: "b", menuIndex: 2, displayName: "Helles", brewery: "Brew B", abv: 5.2 }),
    candidate({ candidateId: "c3", menuIndex: 3, displayName: "Three", brewery: "C", abv: 6 }),
  ], activeSeven);
  assert.equal(answerLocalMenu(mem, "Helles 几度？"), null);
  assert.equal(answerLocalMenu(mem, "99号几度？"), null);
  assert.equal(answerLocalMenu(mem, "号是哪家酒厂的？"), null);

  const activeThree = memory([
    candidate({ menuIndex: 3, displayName: "Three", brewery: "C" }),
    candidate({ menuIndex: 7, displayName: "Seven", brewery: "D" }),
  ], { candidateId: "c3", displayName: "Three", brewery: "C" });
  assert.match(answerLocalMenu(activeThree, "7号哪家酒厂？") ?? "", /#7/);
});

test("general style, recommendation, budget, unrelated and empty-menu asks return null", () => {
  const mem = memory([candidate({ menuIndex: 3, displayName: "Cloud Haze" })], activeSeven);
  assert.equal(answerLocalMenu(mem, "什么是NEIPA？"), null);
  assert.equal(answerLocalMenu(mem, "NEIPA是什么？"), null);
  assert.equal(answerLocalMenu(mem, "推荐一款好喝的"), null);
  assert.equal(answerLocalMenu(mem, "预算100元怎么选？"), null);
  assert.equal(answerLocalMenu(mem, "3号多少钱？"), null);
  assert.equal(answerLocalMenu(mem, "今天天气怎么样？"), null);
  assert.equal(answerLocalMenu(null, "3号几度？"), null);
  assert.equal(answerLocalMenu(memory([]), "3号几度？"), null);
});

test("flagship is not inferred from classic reputation; generic classic scan covers row 9", () => {
  const rows = Array.from({ length: 9 }, (_, index) => candidate({
    candidateId: `c${index + 1}`,
    menuIndex: index + 1,
    displayName: `Beer ${index + 1}`,
    brewery: `Brewery ${index + 1}`,
    dossier: index === 2 ? {
      identity: { identityStatus: "confirmed" },
      rating: { ...reviewed(), value: { score: 4.8, count: 500 } },
      brewery: {
        reputation: [{
          ...reviewed(),
          value: { kind: "classic", text: "酒厂官网称其为经典款" },
        }],
      },
    } : index === 8 ? {
      identity: { identityStatus: "confirmed" },
      brewery: {
        reputation: [{
          ...reviewed({ url: "https://brewery.example/beer-nine" }),
          value: { kind: "classic", text: "第九款的酒厂经典表述" },
        }],
      },
    } : undefined,
  }));
  const mem = memory(rows);
  const flagship = answerLocalMenu(mem, "3号是旗舰吗？");
  assert.match(flagship ?? "", /#3「Beer 3」/);
  assert.match(flagship ?? "", /旗舰地位：未获/);
  assert.match(flagship ?? "", /不能单独证明/);
  assert.doesNotMatch(flagship ?? "", /酒厂官网称其为经典款［/);

  const generic = answerLocalMenu(mem, "哪款是酒厂经典款？");
  assert.match(generic ?? "", /#9「Beer 9」/);
  assert.match(generic ?? "", /第九款的酒厂经典表述/);
  assert.match(generic ?? "", /brewery\.example\/beer-nine/);
  assert.match(generic ?? "", /不等于旗舰/);
});
