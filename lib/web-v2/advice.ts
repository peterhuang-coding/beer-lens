import { isIPAStyleText } from "../beer-agent/recommendation/constraints.ts";
import { nextPref } from "./state.ts";
import type { Advice, Pref, Row, Turn } from "./contract.ts";

const num = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const cny = (r: Row) => ["CNY", "RMB"].includes((r.currency ?? "").toUpperCase());
const isIpa = (r: Row) => isIPAStyleText(r.style || r.displayName);
const isHazy = (r: Row) => /hazy|new england|浑浊|新英格兰/i.test(r.style);
const isCrisp = (r: Row) => /k[öo]lsch|koelsch|pils(?:ner)?|科隆|皮尔森/i.test(r.style);
const isWest = (r: Row) => /west\s*coast|西海岸/i.test(r.style);
const fmt = (n: number) => String(Math.round(n * 100) / 100);
const volume = (r: Row) => (num(r.volumeMl) && r.volumeMl > 0 ? r.volumeMl : null);
function unit(r: Row) {
  const v = volume(r),
    p = r.price;
  if (!cny(r) || !num(p) || v === null) return null;
  const u = (p * 100) / v;
  return Number.isFinite(u) ? u : null;
}
const name = (r: Row) => `#${r.menuIndex} ${r.displayName || r.style || "未命名酒款"}`;
function money(r: Row) {
  return !num(r.price)
    ? "价格未知"
    : cny(r)
      ? `${fmt(r.price)}元`
      : `${fmt(r.price)} ${r.currency || "币种未知"}`;
}
function facts(r: Row) {
  const u = unit(r),
    v = volume(r);
  return `${money(r)}，容量${v === null ? "未知" : `${fmt(v)}ml`}${u === null ? "" : `，${fmt(u)}元/100ml`}`;
}
const describe = (r: Row) =>
  `${name(r)}${r.style && r.style !== r.displayName ? "（" + r.style + "）" : ""} · ${facts(r)}`;

function noMatch(rows: Row[], pref: Pref, budget?: number): Advice {
  const scope = pref.ipa ? rows.filter(isIpa) : rows;
  if (!rows.length) return { reply: "当前菜单没有可推荐的酒款。", picks: [] };
  if (pref.ipa && !scope.length) return { reply: "当前菜单没有可识别的IPA，因此不推荐其他风格。", picks: [] };
  if (budget !== undefined) {
    const prices = scope
      .map((r) => (cny(r) && num(r.price) ? r.price : null))
      .filter((p): p is number => p !== null);
    const min = prices.length ? Math.min(...prices) : null;
    const label = pref.ipa ? "IPA" : "酒款";
    if (min !== null && min > budget)
      return {
        reply: `${fmt(budget)}元以内没找到符合条件的${label}。已知最低${fmt(min)}元，超出预算${fmt(min - budget)}元。要换个风格还是加一点预算？`,
        picks: [],
      };
    return {
      reply: `没有可按${fmt(budget)}元预算确认的${label}；价格未知、无效或非人民币的酒款不能计入。`,
      picks: [],
    };
  }
  return { reply: "暂时没有合适的选择。", picks: [] };
}

function styleRank(r: Row, p: Pref) {
  const crisp = isCrisp(r),
    hazy = isHazy(r),
    west = isWest(r);
  if (p.crisp && crisp) return 0;
  if (p.soft && hazy) return p.crisp ? 1 : 0;
  if ((p.soft || p.crisp) && crisp) return p.crisp ? 0 : 1;
  if ((p.soft || p.crisp) && west) return 3;
  return 2;
}
function why(r: Row, p: Pref) {
  if (p.crisp && isCrisp(r)) return "按风格名推断可能清爽易饮";
  if (p.soft && isHazy(r)) return "按风格名推断可能较柔和";
  if (p.soft && isCrisp(r)) return "按风格名推断可能清爽、苦感不突出";
  if (p.soft && isWest(r)) return "按常见风格印象苦感可能较明显，未必贴合怕苦偏好";
  if (p.ipa) return "符合IPA偏好";
  return "在符合条件的酒里优先看每 100 ml 价格";
}
function tradeoff(a: Row, b: Row) {
  const bits: string[] = [];
  if (cny(a) && cny(b) && num(a.price) && num(b.price)) {
    const d = a.price - b.price;
    if (d > 0) bits.push(`首选杯价高${fmt(d)}元`);
    if (d < 0) bits.push(`首选杯价低${fmt(-d)}元`);
  }
  const av = volume(a),
    bv = volume(b);
  if (av !== null && bv !== null && av !== bv)
    bits.push(`首选容量${av < bv ? "少" : "多"}${fmt(Math.abs(av - bv))}ml`);
  return bits.length ? `${bits.join("，")}。` : "可以按风格偏好选择。";
}
function recommend(rows: Row[], pref: Pref): Advice {
  const ranked = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const s = styleRank(a.r, pref) - styleRank(b.r, pref);
      if (s) return s;
      const au = unit(a.r),
        bu = unit(b.r);
      const u = (au ?? Infinity) - (bu ?? Infinity);
      return u || a.i - b.i;
    });
  const top = ranked[0].r,
    second = ranked[1]?.r;
  const picks = second ? [top.menuIndex, second.menuIndex] : [top.menuIndex];
  const caveat = pref.soft || pref.crisp ? "口感仅为风格名称推断，实际以酒款为准。" : "";
  if (!second) return { reply: `首选${describe(top)}。${why(top, pref)}。${caveat}`, picks };
  const reply = `首选${describe(top)}。${why(top, pref)}。备选${describe(second)}。${why(second, pref)}。${tradeoff(top, second)}${caveat}`;
  return { reply, picks };
}

function bitterness(a: Row, b: Row) {
  const west = [a, b].find(isWest),
    hazy = [a, b].find(isHazy);
  if (west && hazy && west !== hazy)
    return "按常见风格推断，West Coast IPA通常更苦，Hazy IPA通常更柔和；无IBU或配方，实际以酒款为准。";
  const crisp = [a, b].find(isCrisp);
  if (west && crisp && west !== crisp)
    return "若比较苦感，按常见风格推断，West Coast IPA通常比Kölsch/Pils更突出；无IBU，具体以酒款为准。";
  return "若问哪个更苦：没有IBU或配方，仅凭风格无法可靠判断具体酒款。";
}
function compare(pair: Row[], difference = false): Advice {
  if (!pair.length) return { reply: "没有找到可比较的已选酒款。", picks: [] };
  const text = pair.map(describe).join("；") + "。";
  if (pair.length === 1) return { reply: `${text}只有一款可比较。`, picks: [pair[0].menuIndex] };
  const [a, b] = pair,
    bits: string[] = [];
  if (cny(a) && cny(b) && num(a.price) && num(b.price))
    bits.push(`杯价相差${fmt(Math.abs(a.price - b.price))}元`);
  else bits.push("价格信息不足，无法计算杯价差");
  const av = volume(a),
    bv = volume(b);
  if (av !== null && bv !== null) bits.push(`容量相差${fmt(Math.abs(av - bv))}ml`);
  else bits.push("容量缺失或无效，无法计算容量差");
  const au = unit(a),
    bu = unit(b);
  if (au !== null && bu !== null) {
    if (au === bu) bits.push("每100ml单价相同，溢价0%");
    else {
      const hi = au > bu ? a : b,
        lo = au > bu ? b : a,
        low = Math.min(au, bu);
      if (low > 0)
        bits.push(
          `${hi.menuIndex}号每100ml单价比${lo.menuIndex}号高${fmt((Math.max(au, bu) / low - 1) * 100)}%`,
        );
      else bits.push("较低单价为0，无法计算溢价百分比");
    }
  } else bits.push("缺少有效人民币价格或容量，无法比较每100ml单价");
  const details = difference
    ? [a, b]
        .map((r) => {
          const u = unit(r);
          return name(r) + (u === null ? " 单位价未知" : " " + fmt(u) + "元/100ml");
        })
        .join("，") + "。"
    : text;
  return {
    reply: `${details}${bits.join("；")}。${difference ? "" : bitterness(a, b)}`,
    picks: pair.map((r) => r.menuIndex),
  };
}

export function advise(rows: Row[], prefs: Pref, turn: Turn): Advice {
  if (turn.action === "other")
    return { reply: "可说明预算、是否只要IPA、是否怕苦或想喝清爽一点，也可指定两款比较。", picks: [] };
  if (turn.action === "source")
    return { reply: "信息来自当前菜单输入；缺失的价格、容量或币种不作推测。", picks: [] };
  const pref = nextPref(prefs, turn);
  const budget = pref.budget;
  if (budget !== undefined && (!Number.isFinite(budget) || budget < 0))
    return { reply: "预算无效，无法筛选。", picks: [] };
  const eligible = rows.filter(
    (r) => (!pref.ipa || isIpa(r)) && (budget === undefined || (cny(r) && num(r.price) && r.price <= budget)),
  );
  if (!eligible.length) return noMatch(rows, pref, budget);
  if (turn.action === "compare" || turn.action === "difference") {
    let selected = eligible;
    if (turn.ids.length) {
      const byId = new Map(eligible.map((r) => [r.menuIndex, r]));
      selected = turn.ids.flatMap((id) => {
        const r = byId.get(id);
        return r ? [r] : [];
      });
    }
    const unique = [...new Map(selected.map((r) => [r.menuIndex, r])).values()];
    const pair = unique.slice(0, 2);
    if (pair.length === 2) {
      pair.sort(
        (a, b) => styleRank(a, pref) - styleRank(b, pref) || (unit(a) ?? Infinity) - (unit(b) ?? Infinity),
      );
    }
    const compared = compare(pair, turn.action === "difference");
    if (pair.length !== 2) return compared;
    if (turn.action === "difference" && !pref.soft && !pref.crisp) return compared;
    const [a, b] = pair;
    const byTaste = styleRank(a, pref) < styleRank(b, pref);
    const cost =
      (unit(a) ?? Infinity) < (unit(b) ?? Infinity)
        ? a
        : (unit(b) ?? Infinity) < (unit(a) ?? Infinity)
          ? b
          : null;
    const lead = byTaste
      ? `我会选${name(a)}，${why(a, pref)}。`
      : cost && unit(a) != null && unit(b) != null
        ? `看单位价格，选${name(cost)}更省。`
        : "";
    const trade = byTaste && cost === b && unit(a) != null ? `更在意性价比就选${name(b)}。` : "";

    const answer =
      turn.action === "difference" && pref.soft && byTaste && cost === b && isHazy(a) && unit(a) != null
        ? `为了更柔和的口感，可以先试 ${name(a)}。单看价格，我选 ${name(b)}。口感按风格推测。`
        : lead + trade;
    return { ...compared, reply: [answer, compared.reply].filter(Boolean).join("\n") };
  }
  return recommend([...new Map(eligible.map((r) => [r.menuIndex, r])).values()], pref);
}
