import test from "node:test";
import assert from "node:assert/strict";
import { advise } from "../lib/web-v2/advice.ts";
import type { Row, Turn } from "../lib/web-v2/contract.ts";

function row(
  menuIndex: number,
  style: string,
  price: number | null,
  volumeMl: number | null,
  extra: Partial<Row> = {},
): Row {
  return { menuIndex, displayName: `酒${menuIndex}`, style, price, volumeMl, currency: "CNY", ...extra };
}
function turn(action: Turn["action"] = "recommend", extra: Partial<Turn> = {}): Turn {
  return { action, ids: [], ...extra };
}
const core = () => [
  row(1, "West Coast IPA", 85, 425),
  row(2, "Hazy IPA", 90, 300),
  row(3, "Kölsch", 55, 425),
];

test("怕苦时 Hazy 与 Kölsch 排在 West Coast 前，并说明取舍", () => {
  const result = advise(core(), { soft: true }, turn());
  assert.deepEqual(result.picks, [2, 3]);
  assert.match(result.reply, /可能较柔和/);
  assert.match(result.reply, /杯价高35元/);
  assert.match(result.reply, /容量少125ml/);
  assert.match(result.reply, /风格名称推断/);
});

test("清爽偏好把 Kölsch 放在首位", () => {
  const result = advise(core(), { crisp: true }, turn());
  assert.equal(result.picks[0], 3);
  assert.ok(!result.picks.includes(1));
});

test("比较给出价格、容量、单位价、绝对差额和百分比", () => {
  const result = advise(core(), {}, turn("compare", { ids: [1, 2] }));
  assert.deepEqual(result.picks, [1, 2]);
  assert.match(result.reply, /85元，容量425ml，20元\/100ml/);
  assert.match(result.reply, /90元，容量300ml，30元\/100ml/);
  assert.match(result.reply, /杯价相差5元/);
  assert.match(result.reply, /容量相差125ml/);
  assert.match(result.reply, /2号每100ml单价比1号高50%/);
  assert.match(result.reply, /West Coast IPA通常更苦/);
});

test("difference 使用父层传入的旧pair，无ids也可比较", () => {
  const result = advise(core().slice(0, 2), {}, turn("difference"));
  assert.deepEqual(result.picks, [1, 2]);
  assert.match(result.reply, /高50%/);
});

test("IPA最低85而预算80时明确无匹配并给出缺口", () => {
  const result = advise(
    [row(1, "West Coast IPA", 85, 425)],
    { ipa: true },
    turn("recommend", { budget: 80 }),
  );
  assert.deepEqual(result.picks, []);
  assert.match(result.reply, /最低85元/);
  assert.match(result.reply, /超出预算5元/);
});

test("预算排除未知价格、非人民币和超预算酒款，null可清除", () => {
  const rows = [
    row(1, "West Coast IPA", 85, 425),
    row(2, "Pils", null, 400),
    row(3, "Kölsch", 55, 425),
    row(4, "Hazy IPA", 60, 300, { currency: "USD" }),
    row(5, "Pils", 20, 400, { currency: undefined }),
  ];
  const limited = advise(rows, {}, turn("recommend", { budget: 60 }));
  assert.deepEqual(limited.picks, [3]);
  const cleared = advise(rows, { budget: 60 }, turn("recommend", { budget: null }));
  assert.ok(cleared.picks.includes(1));
});

test("同价同量时差额和溢价均为0", () => {
  const rows = [row(4, "Pils", 50, 500), row(8, "Kölsch", 50, 500)];
  const result = advise(rows, {}, turn("compare", { ids: [4, 8] }));
  assert.match(result.reply, /杯价相差0元/);
  assert.match(result.reply, /容量相差0ml/);
  assert.match(result.reply, /单价相同，溢价0%/);
});

test("容量缺失或为0时不计算单位价，也不产生NaN", () => {
  const rows = [row(1, "West Coast IPA", 85, null), row(2, "Hazy IPA", 90, 0)];
  const result = advise(rows, {}, turn("compare", { ids: [1, 2] }));
  assert.match(result.reply, /容量缺失或无效/);
  assert.match(result.reply, /无法比较每100ml单价/);
  assert.ok(!result.reply.includes("NaN"));
});

test("相同单位价但不同杯价和容量仍给出绝对差额", () => {
  const rows = [row(1, "Pils", 20, 100), row(2, "Pils", 40, 200)];
  const result = advise(rows, {}, turn("compare", { ids: [1, 2] }));
  assert.match(result.reply, /杯价相差20元/);
  assert.match(result.reply, /容量相差100ml/);
  assert.match(result.reply, /溢价0%/);
});

test("空菜单与未知id安全返回，且不复述未知id", () => {
  const empty = advise([], {}, turn());
  assert.deepEqual(empty.picks, []);
  const unknown = advise([row(7, "Pils", 20, 400)], {}, turn("compare", { ids: [99] }));
  assert.deepEqual(unknown.picks, []);
  assert.ok(!unknown.reply.includes("99"));
});
