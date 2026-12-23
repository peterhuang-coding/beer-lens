/**
 * Origin taproom benchmark comparison.
 *
 * This is deliberately an ESTIMATE layer, not a market-quote engine:
 *   - origin price = configured country/brewery draft tier + configured tip;
 *   - FX = dated snapshot in data/prices/origin-taproom-estimates.json;
 *   - local price = menu price × member/cup discounts when the user states
 *     that context.
 * The only current actual taproom source in the shipped data is RaR's
 * BeerMenus PDF; every other country value is labelled as an estimate.
 * Never use a nearby country or another beer as a substitute.
 */
import { normalizedCurrency } from "./currency.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PickResult, ScoredCandidate } from "./types.ts";

export type OriginCountry = {
  currency: string;
  form: string;
  volumeMl: number;
  price: number;
  tier: "actual" | "actual-tier-proxy" | "estimate";
  basis: string;
  source: string;
  checkedAt: string;
};

export type OriginEstimateData = {
  version: number;
  kind: string;
  scope?: string;
  fx: { date: string; source: string; rates: Record<string, number> };
  tipRate: number;
  actualBreweries?: string[];
  actualTierNote?: string;
  localDefaults?: { memberDiscount?: number; cupDiscount?: number; note?: string };
  countries: Record<string, OriginCountry>;
  breweries: Record<string, string>;
  notes?: string[];
};

export type OriginRow = {
  candidate: ScoredCandidate;
  country: string;
  localUnit: number;
  originUnit: number;
  ratio: number;
  tier: "actual" | "actual-tier-proxy" | "estimate";
  untappdIdentity: "confirmed" | "version_unresolved" | "batch_unresolved" | "unmatched";
  untappdRated: boolean;
  untappdScore: number | null;
  untappdCount: number | null;
  sensorySourced: boolean;
  hopsSourced: boolean;
  ingredientsSourced: boolean;
  processSourced: boolean;
  basis: string;
};

export type OriginComparison = {
  reply: string;
  picks: PickResult;
  rows: OriginRow[];
  coverage: {
    actual: number;
    tierProxy: number;
    estimate: number;
    missing: number;
    untappdConfirmed: number;
    untappdUnresolved: number;
    untappdRated: number;
    untappdMissing: number;
    sensory: number;
    hops: number;
    ingredients: number;
    process: number;
    fxDate: string;
    fxAgeDays: number;
  };
};

const DATA_RELATIVE = path.join("data", "prices", "origin-taproom-estimates.json");

function normalizeBrewery(value: string): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/gi, "o")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function loadOriginEstimateData(
  root = process.cwd(),
): OriginEstimateData | null {
  try {
    const raw = readFileSync(path.join(root, DATA_RELATIVE), "utf8");
    const parsed = JSON.parse(raw) as OriginEstimateData;
    if (!parsed || parsed.version !== 1 || !parsed.fx || !parsed.countries) return null;
    const breweries: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.breweries ?? {})) {
      breweries[normalizeBrewery(key)] = value;
    }
    return { ...parsed, breweries };
  } catch {
    return null;
  }
}

function emptyPicks(): PickResult {
  const e = { candidateId: "", label: "", reason: "暂无", worthScore: 0, fitScore: 0 };
  return { topPick: e, safePick: e, explorePick: e, avoidOrCaution: e };
}

function discountMultiplier(
  constraints: string[],
  requestText: string,
  data: OriginEstimateData,
): { multiplier: number; label: string } {
  let member: number | null = null;
  let cup: number | null = null;
  for (const token of constraints) {
    const m = /^localDiscount:(0?\.\d+|\d+(?:\.\d+)?)$/.exec(token);
    if (m) {
      const value = Number(m[1]);
      if (value > 0 && value <= 1) member = value;
    }
    const c = /^cupDiscount:(0?\.\d+|\d+(?:\.\d+)?)$/.exec(token);
    if (c) {
      const value = Number(c[1]);
      if (value > 0 && value < 1) cup = value;
    }
  }
  // The user's "这个酒吧 + 杯子 + 再15%" context also carries the bar's
  // member 85折. Only apply that default when the request names the bar/cup;
  // a bare "杯子15%" without that context stays cup-only.
  if (member === null && cup !== null && /这家|这个酒吧|这个店|会员|杯子/.test(requestText)) {
    member = data.localDefaults?.memberDiscount ?? null;
  }
  const multiplier = Math.max(0.01, Math.min(1, (member ?? 1) * (1 - (cup ?? 0))));
  const parts: string[] = [];
  if (member !== null && member < 1) parts.push(`会员${Math.round(member * 100)}折`);
  if (cup !== null) parts.push(`杯子${Math.round(cup * 100)}% off`);
  return { multiplier, label: parts.length ? parts.join("×") : "无折扣" };
}

function money(value: number): string {
  return value.toFixed(2);
}

function ratioText(value: number): string {
  return `${value.toFixed(2)}x`;
}

function pickOf(row: OriginRow, label: string, reason: string): PickResult["topPick"] {
  return {
    candidateId: row.candidate.candidateId,
    label,
    reason,
    worthScore: row.candidate.worthScore,
    fitScore: row.candidate.fitScore,
  };
}

export function buildOriginComparison(
  rows: ScoredCandidate[],
  constraints: string[],
  requestText: string,
  data: OriginEstimateData | null,
  compact = false,
): OriginComparison | null {
  if (!data) return null;
  const discounts = discountMultiplier(constraints, requestText, data);
  const compared: OriginRow[] = [];
  const missing: string[] = [];

  for (const candidate of rows) {
    if (normalizedCurrency(candidate) !== "CNY" ||
        (candidate.servingMode !== undefined && !["draught", "draft"].includes(candidate.servingMode))) {
      missing.push(`${candidate.displayName}（仅比较人民币生啤）`);
      continue;
    }
    if (
      typeof candidate.price !== "number" || !Number.isFinite(candidate.price) || candidate.price <= 0 ||
      typeof candidate.volumeMl !== "number" || !Number.isFinite(candidate.volumeMl) || candidate.volumeMl <= 0
    ) {
      missing.push(`${candidate.displayName}（无价格/容量）`);
      continue;
    }
    const country = data.breweries[normalizeBrewery(candidate.brewery)];
    if (!country) {
      missing.push(`${candidate.displayName}（无酒厂国家映射）`);
      continue;
    }
    const spec = data.countries[country];
    if (!spec || spec.price <= 0 || spec.volumeMl <= 0) {
      missing.push(`${candidate.displayName}（${country} 无档位）`);
      continue;
    }
    const fx = data.fx.rates[spec.currency];
    if (typeof fx !== "number" || fx <= 0) {
      missing.push(`${candidate.displayName}（无 ${spec.currency}/CNY 汇率）`);
      continue;
    }
    const localUnit = candidate.price * discounts.multiplier / candidate.volumeMl * 100;
    const originUnit = spec.price * (1 + data.tipRate) * fx / spec.volumeMl * 100;
    const breweryKey = normalizeBrewery(candidate.brewery);
    const actualTier = (data.actualBreweries ?? []).map(normalizeBrewery).includes(breweryKey);
    const dossier = (candidate as unknown as {
      dossier?: {
        identity?: { identityStatus?: string };
        rating?: { value?: { score?: unknown; count?: unknown } };
        sensory?: unknown;
        hops?: unknown;
        ingredients?: unknown;
        process?: unknown;
      };
    }).dossier;
    const untappdIdentity = (["confirmed", "version_unresolved", "batch_unresolved", "unmatched"].includes(dossier?.identity?.identityStatus ?? "")
      ? dossier?.identity?.identityStatus
      : "unmatched") as OriginRow["untappdIdentity"];
    const score = dossier?.rating?.value?.score;
    const count = dossier?.rating?.value?.count;
    const untappdScore = typeof score === "number" && Number.isFinite(score) ? score : null;
    const untappdCount = typeof count === "number" && Number.isInteger(count) ? count : null;
    compared.push({
      candidate,
      country,
      localUnit,
      originUnit,
      ratio: localUnit / originUnit,
      tier: actualTier ? "actual-tier-proxy" : spec.tier,
      untappdIdentity,
      untappdRated: untappdScore !== null,
      untappdScore,
      untappdCount,
      sensorySourced: Boolean(dossier?.sensory),
      hopsSourced: Boolean(dossier?.hops),
      ingredientsSourced: Boolean(dossier?.ingredients),
      processSourced: Boolean(dossier?.process),
      basis: spec.basis,
    });
  }

  const fxAgeDays = Math.max(0, Math.floor((Date.now() - Date.parse(data.fx.date)) / 86_400_000));
  const coverage = {
    actual: compared.filter(row => row.tier === "actual").length,
    tierProxy: compared.filter(row => row.tier === "actual-tier-proxy").length,
    estimate: compared.filter(row => row.tier === "estimate").length,
    missing: missing.length,
    untappdConfirmed: compared.filter(row => row.untappdIdentity === "confirmed").length,
    untappdUnresolved: compared.filter(row =>
      row.untappdIdentity === "version_unresolved" || row.untappdIdentity === "batch_unresolved").length,
    untappdRated: compared.filter(row => row.untappdRated).length,
    untappdMissing: compared.filter(row => row.untappdIdentity === "unmatched").length,
    sensory: compared.filter(row => row.sensorySourced).length,
    hops: compared.filter(row => row.hopsSourced).length,
    ingredients: compared.filter(row => row.ingredientsSourced).length,
    process: compared.filter(row => row.processSourced).length,
    fxDate: data.fx.date,
    fxAgeDays,
  };

  if (compared.length === 0) {
    return {
      reply: `没查到同款的酒厂直售实价，无法判断哪杯比当地贵得最少。也没有可用的原厂 taproom 估算：${missing.slice(0, 8).join("、")}。我不会拿别的酒或国家常数替代。`,
      picks: emptyPicks(),
      rows: [],
      coverage,
    };
  }

  const byRatio = [...compared].sort((a, b) =>
    a.ratio - b.ratio || a.localUnit - b.localUnit || (a.candidate.menuIndex ?? 0) - (b.candidate.menuIndex ?? 0));
  const byLocal = [...compared].sort((a, b) =>
    a.localUnit - b.localUnit || a.ratio - b.ratio || (a.candidate.menuIndex ?? 0) - (b.candidate.menuIndex ?? 0));
  const top = byRatio[0];
  // Never promote the runner-up to “cheapest” just to fill a role.
  const safe = byLocal[0] !== top ? byLocal[0] : undefined;
  const explore = byRatio.find(row => row !== top && row !== safe);
  const avoid = byRatio[byRatio.length - 1];
  const picks = emptyPicks();
  picks.topPick = pickOf(top, "估算倍数最低", `${money(top.localUnit)} vs 原厂估算 ${money(top.originUnit)} 元/100ml（${ratioText(top.ratio)}）`);
  if (safe) picks.safePick = pickOf(safe, "本地单位价最低", `${money(safe.localUnit)} 元/100ml`);
  if (explore) picks.explorePick = pickOf(explore, "备选", `原厂估算 ${ratioText(explore.ratio)}`);
  if (avoid !== top && avoid !== safe && avoid !== explore && avoid.ratio > top.ratio) {
    picks.avoidOrCaution = pickOf(avoid, "谨慎", `原厂估算 ${ratioText(avoid.ratio)}，本单估算倍数最高`);
  }

  if (compact) {
    const basis = top.tier === "actual-tier-proxy" ? "同厂其他生啤的价格档位" : "当地生啤的价格档位";
    const difference = Math.round((top.ratio - 1) * 100);
    const delta = difference === 0 ? "大致持平" : `${difference > 0 ? "高" : "低"}约 ${Math.abs(difference)}%`;
    const reply = [
      `#${top.candidate.menuIndex || "?"} ${top.candidate.displayName} ${compared.length > 1 ? `在可比较的 ${compared.length} 款里相对估算价最划算` : "是唯一能做估算的酒款"}。按${basis}估算，无法确认同款实价。`,
      `每100ml 本店 ${money(top.localUnit)} 元，原厂估算 ${money(top.originUnit)} 元，本店比估算值${delta}。`,
      `${discounts.label}，产地按 ${Math.round(data.tipRate * 100)}% 小费计算，汇率取自 ${data.fx.date}（${data.fx.source}）${coverage.fxAgeDays > 14 ? "，已超过14天" : ""}。`,
      `${missing.length ? `另有 ${missing.length} 款缺可比数据。` : ""}可追问“原厂比价明细”。`,
    ].join("\n");
    return { reply, picks, rows: compared, coverage };
  }

  const table = compared.map(row => {
    const number = Number.isInteger(row.candidate.menuIndex) && row.candidate.menuIndex > 0
      ? row.candidate.menuIndex
      : "?";
    const marker = row.tier === "actual"
      ? " [实际]"
      : row.tier === "actual-tier-proxy"
        ? " [同厂实际档位代理]"
        : " [估算]";
    const ratingText = row.untappdScore !== null
      ? `${row.untappdScore.toFixed(2)}${row.untappdCount !== null ? `（${row.untappdCount}）` : ""}`
      : "";
    const untappd = row.untappdIdentity === "confirmed"
      ? ` · Untappd已确认${ratingText ? ` ${ratingText}` : ""}`
      : row.untappdIdentity === "version_unresolved" || row.untappdIdentity === "batch_unresolved"
        ? " · Untappd版本未决"
        : " · Untappd未匹配";
    return `#${number} ${row.candidate.displayName}（${row.candidate.brewery || "酒厂未知"}，${row.country}）：本地 ${money(row.localUnit)} / 原厂估算 ${money(row.originUnit)} 元/100ml = ${ratioText(row.ratio)}${marker}${untappd}`;
  });

  const minLocal = byLocal[0].localUnit;
  const lowestLocal = byLocal.filter(row => Math.abs(row.localUnit - minLocal) < 0.005);
  const lowestRatio = byRatio[0].ratio;
  const leastMarkup = byRatio.filter(row => Math.abs(row.ratio - lowestRatio) < 0.005);

  const byBrewery = new Map<string, OriginRow>();
  for (const row of byRatio) {
    const key = normalizeBrewery(row.candidate.brewery) || row.country;
    if (!byBrewery.has(key)) byBrewery.set(key, row);
  }
  const breweryLines = [...byBrewery.values()]
    .sort((a, b) => a.ratio - b.ratio)
    .map(row => `${row.candidate.brewery || row.country} ${ratioText(row.ratio)}`);

  const ipaRows = byRatio.filter(row => /ipa/i.test(`${row.candidate.style} ${row.candidate.displayName}`));
  const ipaBest = ipaRows[0];

  return {
    reply: [
      `【原厂 taproom 估算】不是实际报价。按本地价相对产地档位的倍数，优先看 #${top.candidate.menuIndex || "?"} ${top.candidate.displayName}。本地 ${money(top.localUnit)} 元/100ml，档位估算 ${money(top.originUnit)} 元/100ml（${ratioText(top.ratio)}）。`,
      `原厂价=国家/酒厂 draft 档位 + ${Math.round(data.tipRate * 100)}% tips，汇率 ${data.fx.date}（${data.fx.source}）；本地价=菜单价×${Number(discounts.multiplier.toFixed(4))}（${discounts.label}）。`,
      `覆盖：原厂档位 实际精确 ${coverage.actual} / 同厂实际档位代理 ${coverage.tierProxy} / 估算 ${coverage.estimate} / 无映射 ${coverage.missing}；Untappd 款级 已确认 ${coverage.untappdConfirmed} / 版本或批次未决 ${coverage.untappdUnresolved} / 未匹配 ${coverage.untappdMissing} / 有评分 ${coverage.untappdRated}；汇率龄 ${coverage.fxAgeDays} 天${coverage.fxAgeDays > 14 ? "（已超过14天，请刷新）" : ""}。`,
      `款级知识：感官 ${coverage.sensory} / 酒花 ${coverage.hops} / 配料 ${coverage.ingredients} / 工艺 ${coverage.process}（共 ${compared.length} 款，未列出的款不猜配方）。`,
      ...table,
      "",
      `绝对最低（本地每100ml）：${lowestLocal.map(row => `#${row.candidate.menuIndex || "?"} ${row.candidate.displayName} ${money(row.localUnit)}`).join("；")}。`,
      `最不亏（本地/原厂估算倍数最低）：${leastMarkup.map(row => `#${row.candidate.menuIndex || "?"} ${row.candidate.displayName} ${ratioText(row.ratio)}`).join("；")}。`,
      `按酒厂（同厂取最低倍数）：${breweryLines.join("；")}。`,
      ipaBest ? `IPA 里最划算：#${ipaBest.candidate.menuIndex || "?"} ${ipaBest.candidate.displayName}，${ratioText(ipaBest.ratio)}，本地 ${money(ipaBest.localUnit)} 元/100ml。` : "",
      missing.length ? `无原厂估算：${missing.slice(0, 8).join("、")}。` : "",
      `边界：只有 RaR 的 $8/$10 16oz 档是当前实际 taproom 菜单${data.actualTierNote ? `（${data.actualTierNote}）` : ""}；其余是国家/酒厂档位估算。不能把这套估算写成实际 taproom 报价，也不能拿别的酒/国家常数替代。`,
    ].filter(Boolean).join("\n"),
    picks,
    rows: compared,
    coverage,
  };
}
