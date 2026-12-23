import test from "node:test";
import assert from "node:assert/strict";

import {
  buildImageReply,
  buildNewMenuIntro,
  wantsFullMenuList,
} from "../lib/beer-agent/recommendation/reply-builder.ts";
import {
  offerText,
  purchaseDecision,
} from "../lib/beer-agent/recommendation/purchase.ts";
import { selectPicks } from "../lib/beer-agent/recommendation/pick-selector.ts";
import type { ScoredCandidate } from "../lib/beer-agent/recommendation/types.ts";

function candidate(
  overrides: Partial<ScoredCandidate> & { candidateId: string },
): ScoredCandidate {
  return {
    menuIndex: 0,
    displayName: overrides.candidateId,
    brewery: "",
    style: "",
    abv: 5,
    price: 80,
    volumeMl: 300,
    worthScore: 0,
    fitScore: 0,
    riskFlags: [],
    reason: "",
    currency: "CNY",
    servingMode: "draft",
    ...overrides,
  };
}

function photoMenu(): ScoredCandidate[] {
  return [
    candidate({ candidateId: "ipa", menuIndex: 1, displayName: "热带 IPA", style: "Hazy IPA" }),
    candidate({ candidateId: "lager", menuIndex: 2, displayName: "清爽拉格", style: "Pilsner" }),
    candidate({ candidateId: "sour", menuIndex: 3, displayName: "水果酸", style: "Fruited Sour" }),
  ];
}

test("generic photo keeps the short one-pick intro aligned with a real pick", () => {
  const menu = photoMenu();
  const picks = selectPicks(menu);
  const decisionReply = "ACTUAL_DECISION_REPLY";
  const reply = buildImageReply(menu, picks, "帮我看看这张图", decisionReply);

  assert.match(reply, /已切换到这张新酒单/);
  assert.match(reply, /初步建议/);
  assert.ok(!reply.includes(decisionReply));

  const preliminaryId = picks.topPick.candidateId;
  const preliminary = menu.find((c) => c.candidateId === preliminaryId);
  assert.ok(preliminary);
  assert.ok(reply.includes(`#${preliminary!.menuIndex}`));
  assert.ok(reply.includes(preliminary!.displayName));
});

test("empty picks preserve no-match/clarification and never fall back to row one", () => {
  const menu = photoMenu();
  const empty = selectPicks([]);
  const noMatch = "没有符合预算的酒，请补充预算或容量。";

  assert.equal(buildImageReply(menu, empty, "帮我看看这张图", noMatch), noMatch);

  const clarification = "无法唯一确认酒单第7号，请补充具体酒名或清晰编号后再比较。";
  assert.equal(buildImageReply(menu, empty, "第7号", clarification), clarification);

  const intro = buildNewMenuIntro(menu, empty, "帮我看看这张图");
  assert.ok(!intro.includes("初步建议"));
  assert.ok(!intro.includes(menu[0].displayName));
});

test("specific image requests preserve the actual decision reply verbatim", () => {
  const menu = photoMenu();
  const picks = selectPicks(menu);
  const requests = [
    "这张图里 IPA 预算70",
    "最划算",
    "这个300ml多少钱",
    "苦度不超过30",
    "整张酒单逐款介绍",
    "全部列出来",
  ];

  for (const request of requests) {
    const decisionReply = `DECISION:${request}`;
    assert.equal(
      buildImageReply(menu, picks, request, decisionReply),
      decisionReply,
      `must not replace decision for: ${request}`,
    );
  }

  assert.equal(wantsFullMenuList("整张酒单逐款介绍"), true);
  assert.equal(wantsFullMenuList("全部列出来"), true);
  assert.equal(wantsFullMenuList("帮我看看这张图"), false);
});

test("purchase winner and one alternative delta precede the full facts table", () => {
  const rows = [
    candidate({ candidateId: "ipa", menuIndex: 8, displayName: "酒花 IPA", price: 88, volumeMl: 400 }),
    candidate({ candidateId: "lager", menuIndex: 7, displayName: "清爽拉格", price: 60, volumeMl: 300 }),
    candidate({ candidateId: "stout", menuIndex: 9, displayName: "世涛", price: 100, volumeMl: 330 }),
  ];
  const result = purchaseDecision(rows, "最划算，按每100ml比价", false);
  assert.ok(result);
  const { reply, picks } = result!;
  const lines = reply.split("\n");

  const top = rows.find((row) => row.candidateId === "lager")!;
  const alt = rows.find((row) => row.candidateId === "ipa")!;
  assert.equal(picks.topPick.candidateId, top.candidateId);
  assert.equal(picks.safePick.candidateId, alt.candidateId);

  const winnerIndex = lines.findIndex((line) => line.startsWith("首选 "));
  const altIndex = lines.findIndex((line) => line.startsWith("备选 "));
  const firstFactIndex = lines.findIndex((line) => /^第\d+号 /.test(line));
  assert.equal(winnerIndex, 0);
  assert.ok(altIndex > winnerIndex);
  assert.ok(firstFactIndex > altIndex);

  const winnerLine = lines[winnerIndex];
  assert.ok(winnerLine.includes(`首选 ${top.displayName}：`));
  assert.ok(winnerLine.includes(`#${top.menuIndex}`));
  assert.ok(winnerLine.includes(offerText(top)));
  assert.ok(winnerLine.includes("单位价较低"));

  const altLine = lines[altIndex];
  assert.ok(altLine.includes(`#${alt.menuIndex}`));
  assert.ok(altLine.includes("比首选贵28元"));
  assert.ok(altLine.includes("每100ml 比首选高 2 元"));
  assert.ok(altLine.includes("按单位价优先仍选首选"));

  for (const row of rows) {
    assert.ok(reply.includes(`第${row.menuIndex}号 ${row.displayName}：${offerText(row)}`));
  }
  assert.ok(reply.includes("以上只比较当前酒单图示价格，单位价低不代表品质更好"));
});

test("desired-volume answer gives an actionable unit-price alternative delta", () => {
  const rows = [
    candidate({ candidateId: "small", menuIndex: 3, displayName: "小杯 IPA", price: 90, volumeMl: 300 }),
    candidate({ candidateId: "large", menuIndex: 4, displayName: "大杯 IPA", price: 100, volumeMl: 500 }),
  ];
  const result = purchaseDecision(rows, "只想喝300ml，性价比", false);
  assert.ok(result);
  const { reply, picks } = result!;

  assert.equal(picks.topPick.candidateId, "small");
  assert.equal(picks.safePick.candidateId, "large");
  const winnerLine = reply.split("\n").find((line) => line.startsWith("首选 "))!;
  const altLine = reply.split("\n").find((line) => line.startsWith("备选 "))!;
  assert.ok(winnerLine.includes("更接近本次300ml的容量需求"));
  assert.ok(altLine.includes("每100ml 比首选低 10 元"));
  assert.ok(altLine.includes("若更看重单位价，可改选备选"));
});

test("missing-info and currency/form gates keep their existing replies and empty picks", () => {
  const missing = candidate({ candidateId: "unknown-volume", menuIndex: 11, volumeMl: null });
  const missingResult = purchaseDecision([missing], "最划算", false);
  assert.ok(missingResult);
  assert.match(missingResult!.reply, /价格或容量信息缺失，无法可靠比较性价比/);
  assert.equal(missingResult!.picks.topPick.candidateId, "");

  const cny = candidate({ candidateId: "cny", menuIndex: 1 });
  const usd = candidate({ candidateId: "usd", menuIndex: 2, currency: "USD" });
  const currencyResult = purchaseDecision([cny, usd], "最划算", false);
  assert.ok(currencyResult);
  assert.match(currencyResult!.reply, /^当前只支持同币种人民币、同消费形式的价量比较/);
  assert.equal(currencyResult!.picks.topPick.candidateId, "");
});

test("photo intro uses only dated, sourced and confirmed beer facts", () => {
  const menu = photoMenu();
  const picks = selectPicks(menu);
  const top = menu.find(c => c.candidateId === picks.topPick.candidateId)!;
  const claim = { value: ["Krush"], checkedAt: "2026-12-10", url: "https://example.com/beer", source: "social_web", reviewStatus: "curated", usable: true };
  const reply = (identityStatus: string, patch = {}) => {
    top.dossier = { identity: {identityStatus}, hops: {...claim, ...patch} } as ScoredCandidate["dossier"];
    return buildImageReply(menu, picks, "帮我看看这张图", "decision");
  };
  assert.match(reply("confirmed"), /Krush.*2026-12-10.*example.com/);
  for (const invalid of [{url: ""}, {checkedAt: ""}, {usable: false}, {source: "style_inference"}, {reviewStatus: "unreviewed"}]) {
    assert.doesNotMatch(reply("confirmed", invalid), /Krush/);
  }
  assert.doesNotMatch(reply("version_unresolved"), /Krush/);
});
