import test from "node:test";
import assert from "node:assert/strict";
import { parseTurn } from "../lib/web-v2/intent.ts";

test("explicit menu references and comparisons", () => {
  assert.deepEqual(parseTurn("#21和#22哪个更苦"), { action: "compare", ids: [21, 22] });
  assert.deepEqual(parseTurn("比较一下3号和6号"), { action: "compare", ids: [3, 6] });
  assert.deepEqual(parseTurn("第三款怎么样"), { action: "other", ids: [3] });
  assert.deepEqual(parseTurn("B vs A"), { action: "compare", ids: [] });
  assert.deepEqual(parseTurn("比较3和6"), { action: "compare", ids: [3, 6] });
  assert.deepEqual(parseTurn("2和6只挑一个"), { action: "compare", ids: [2, 6] });
  const bitter = parseTurn("3号和6号哪个苦");
  assert.equal(bitter.action, "compare");
  assert.equal("soft" in bitter, false);
});

test("difference and evidence intents", () => {
  for (const q of ["多花五块值吗", "这两款的差价是多少", "这两杯哪个值", "这两款的差价和单位价"]) {
    assert.equal(parseTurn(q).action, "difference", q);
  }
  assert.deepEqual(parseTurn("#21和#22的差价"), { action: "difference", ids: [21, 22] });
  for (const q of ["哪些酒厂写的哪些是猜的", "证据从哪来"]) {
    assert.equal(parseTurn(q).action, "source", q);
  }
});

test("Arabic and Chinese budget updates", () => {
  const cases: Array<[string, number | null]> = [
    ["降到八十", 80],
    ["改成80元", 80],
    ["还是八十以内", 80],
    ["只剩七十五", 75],
    ["最多一百二", 120],
    ["预算一百二十元", 120],
    ["预算80", 80],
    ["预算不限", null],
    ["取消预算", null],
  ];
  for (const [q, budget] of cases) {
    assert.deepEqual(parseTurn(q), { action: "recommend", ids: [], budget }, q);
  }
});

test("prices, measurements, menu numbers and discounts are not budgets", () => {
  assert.equal(parseTurn("这两款差价5元").action, "difference");
  assert.equal("budget" in parseTurn("这两款差价5元"), false);
  for (const q of ["这瓶500ml", "酒精度8度", "打8折", "最多优惠20元", "第8款多少钱"]) {
    const turn = parseTurn(q);
    assert.equal("budget" in turn, false, q);
  }
  assert.deepEqual(parseTurn("第8款多少钱"), { action: "other", ids: [8] });
});

test("bitterness preferences distinguish dislike from acceptance", () => {
  for (const q of ["我不太能接受苦味", "不喜欢苦", "怕苦"]) {
    assert.deepEqual(parseTurn(q), { action: "recommend", ids: [], soft: true }, q);
  }
  for (const q of ["不怕苦", "能接受苦"]) {
    assert.deepEqual(parseTurn(q), { action: "recommend", ids: [], soft: false }, q);
  }
});

test("IPA and refreshing preferences", () => {
  assert.deepEqual(parseTurn("只挑IPA"), { action: "recommend", ids: [], ipa: true });
  for (const q of ["不限IPA", "风格随便", "不一定非要IPA"]) {
    assert.deepEqual(parseTurn(q), { action: "recommend", ids: [], ipa: false }, q);
  }
  assert.deepEqual(parseTurn("想喝点清爽的"), { action: "recommend", ids: [], crisp: true });
  assert.deepEqual(parseTurn("我偏好清淡轻盈一点"), { action: "recommend", ids: [], crisp: true });
});

test("pure factual and feedback turns stay other", () => {
  const cases: Array<[string, number[]]> = [
    ["第8款用什么酒花", [8]],
    ["这款评分多少", []],
    ["逐款介绍", []],
    ["比原厂贵多少", []],
    ["这款几度", []],
    ["我的口味记录", []],
    ["第5款呢", [5]],
    ["什么是IPA", []],
    ["喝完了我打4分", []],
  ];
  for (const [q, ids] of cases) {
    assert.deepEqual(parseTurn(q), { action: "other", ids }, q);
  }
});

test("explicit preference cancellation", () => {
  assert.deepEqual(parseTurn("取消IPA限制"), { action: "recommend", ids: [], ipa: false });
  assert.equal(parseTurn("取消苦味限制").soft, false);
  assert.equal(parseTurn("取消").budget, null);
});
