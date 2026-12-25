// Pure, deterministic answers for safe menu follow-ups. No I/O or model calls.

import { buildMenuContext, normalizeMemory, type MenuMemoryLike } from "./menu-context.ts";

type MenuContext = ReturnType<typeof buildMenuContext>;
type Beer = MenuContext["shownCandidates"][number];
type Dossier = NonNullable<Beer["dossier"]>;
type Claim = NonNullable<Dossier["hops"]>;
type ReputationKind = "classic" | "flagship";

const BUDGET_OR_RECOMMENDATION =
  /推荐|建议选|选哪|怎么选|哪款[^？?]{0,12}(?:好喝|评分|高分|值得|划算|便宜|贵|买)|哪个[^？?]{0,12}(?:好喝|评分|高分|值得|划算|便宜|贵|买)|最好喝|预算|性价比|值不值|值得买|值得吗|划算|便宜|最贵|最便宜|价格|价钱|多少钱|价位|贵不贵|省钱|优惠|打折|下单|购买|口碑最好|评分最高|排名|排行/;
const GENERAL_STYLE_TOPIC =
  /neipa|ipa|apa|lager|ale|stout|porter|gose|sour|saison|pilsner|pils|wheat|世涛|酸啤|拉格|皮尔森|小麦|浑浊|赛松|古斯/;
const GENERAL_DEFINITION = /什么是|啥是|什么叫|是什么意思|啥意思|什么意思|科普|介绍一下|讲讲/;

function round2(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:T|\b)/.test(value) && Number.isFinite(Date.parse(value));
}

function credibleUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
  } catch {
    return false;
  }
}

function inferenceClaim(claim: Claim | null | undefined): boolean {
  if (!claim) return false;
  return /inference|inferred|speculat|推断|推测/.test(`${claim.source} ${claim.sourceKind}`);
}

/** A dossier statement is citable only after identity, review and source checks. */
function confirmedClaim(claim: Claim | null | undefined): claim is Claim {
  return !!claim && !inferenceClaim(claim) && credibleUrl(claim.url) &&
    validDate(claim.checkedAt) && claim.reviewStatus === "curated";
}

function confirmedDossier(beer: Beer): Dossier | null {
  return beer.dossier?.identityStatus === "confirmed" ? beer.dossier : null;
}

function citation(claim: Claim): string {
  const access = claim.access === "web_index_or_cache" ? "公开索引快照" : "资料快照";
  return `${new URL(claim.url).hostname} · ${access} · ${claim.checkedAt.slice(0, 10)}\n${claim.url}`;
}

function identity(beer: Beer): string {
  return beer.menuIndex !== null
    ? `#${beer.menuIndex}「${beer.displayName}」`
    : `「${beer.displayName}」`;
}

function normalizeNumberReferences(text: string): string {
  return text.replace(/(\d{1,4})\s*号/g, "#$1");
}

function referencedNumbers(text: string): number[] {
  const numbers = new Set<number>();
  for (const match of text.matchAll(/[#＃]\s*(\d{1,4})/g)) numbers.add(Number(match[1]));
  for (const match of text.matchAll(/第\s*(\d{1,4})\s*[行款个条]/g)) numbers.add(Number(match[1]));
  return [...numbers];
}

function malformedNumberReference(text: string): boolean {
  return /第几[号款行个条]|[#＃]\s*号|第\s*[款行个条]/.test(text);
}

function isGeneralStyleQuestion(text: string, ctx: MenuContext): boolean {
  if (referencedNumbers(text).length > 0 || /这[个款只支瓶杯种条]|那[个款只支瓶杯种条]/.test(text)) {
    return false;
  }
  // A roster-name match is a specific beer question, not a general style primer.
  if (ctx.reference.kind === "menu" || ctx.reference.kind === "ambiguous") return false;
  return GENERAL_DEFINITION.test(text) ||
    (GENERAL_STYLE_TOPIC.test(text.toLowerCase()) && /苦|好喝|口感|风味|味道|区别|度数|酒精度|介绍|什么|吗/.test(text));
}

function selectBeer(ctx: MenuContext, text: string): Beer | null {
  const numbers = referencedNumbers(text);
  if (numbers.length > 1 || (numbers.length === 0 && malformedNumberReference(text))) return null;

  if (numbers.length === 1) {
    const number = numbers[0];
    if (number === undefined) return null;
    // An unknown/mistyped explicit number must never fall through to activeBeer.
    if (!ctx.roster.some(row => row.menuIndex === number)) return null;
    if (ctx.reference.kind !== "menu" || ctx.reference.beers.length !== 1) return null;
    const beer = ctx.reference.beers[0];
    if (!beer) return null;
    return beer.menuIndex === number ? beer : null;
  }

  if (ctx.reference.kind === "menu") {
    return ctx.reference.beers.length === 1 ? ctx.reference.beers[0] : null;
  }
  if (ctx.reference.kind === "active") {
    if (/哪款|哪一款|哪些|所有|每款|哪几个|哪杯/.test(text)) return null;
    // A sparse active pointer outside this menu has no menu facts to answer with.
    return ctx.shownCandidates.includes(ctx.reference.beer) ? ctx.reference.beer : null;
  }
  return null;
}

interface Intents {
  brewery: boolean;
  abv: boolean;
  style: boolean;
  hops: boolean;
  rating: boolean;
  sensory: boolean;
  flagship: boolean;
  classic: boolean;
}

function readIntents(text: string): Intents {
  const identify = /什么酒(?!花|厂|精)|哪款酒(?!花|厂|精)|是什么[?？。]?$|介绍一下/.test(text);
  return {
    brewery: identify || /哪家酒厂|哪个酒厂|什么酒厂|酒厂是|酿酒厂| brewery\b|谁酿|哪家酿造|哪个品牌/i.test(text),
    abv: identify || /酒精度|几度|多少度|度数|\babv\b|alcohol\s*(?:content|by\s*volume)?/i.test(text),
    style: identify || /什么风格|啥风格|风格|什么类型|哪种类型|\bstyle\b|是\s*(?:ipa|neipa|stout|porter|lager|sour)\b|是不是\s*(?:ipa|neipa|stout|porter|lager|sour)/i.test(text),
    hops: /酒花|啤酒花|\bhops?\b/i.test(text),
    rating: /评分|分数|得分|口碑|评价|\buntappd\b|\brating\b/i.test(text),
    sensory: /好喝吗|好喝么|好喝不|好不好喝|甜不甜|甜吗|口感|风味|味道|香气|香味|喝起来|闻起来|入口|酒体|苦不苦|苦吗|酸不酸|酸吗|甜度|\bsensory\b|\btaste\b|mouthfeel|aroma/i.test(text),
    flagship: /旗舰|招牌|主打款/.test(text),
    classic: /经典款|经典啤酒|经典酒|经典/.test(text),
  };
}

function hasIntent(intents: Intents): boolean {
  return Object.values(intents).some(Boolean);
}

function answerAbv(beer: Beer): string[] {
  const dossier = confirmedDossier(beer);
  const observations = (dossier?.abv.observations ?? [])
    .filter(observation => confirmedClaim(observation.claim));
  const lines: string[] = [];

  if (beer.abv !== null) {
    lines.push(`菜单标注 ABV ${round2(beer.abv)}%。`);
  }
  if (observations.length === 1 && observations[0].value === beer.abv && !dossier?.abv.conflicted) return lines;
  if (observations.length > 0) {
    lines.push(`档案 ABV ${observations.map(observation =>
      `${round2(observation.value)}%［${citation(observation.claim)}］`).join("；")}。`);
  } else if (beer.abv === null) {
    lines.push("ABV：菜单未提供，也没有可核实的款级档案观察，不能按 0% 或无酒精处理。");
  }

  const distinct = new Set(observations.map(observation => observation.value));
  if (dossier?.abv.conflicted || distinct.size > 1) {
    lines.push("ABV 来源存在冲突：以上观察需并列保留并核对版本/批次，不能自行选定一个确定值。");
  } else if (beer.abv !== null && observations.length === 1 &&
             beer.abv !== observations[0]?.value) {
    lines.push("菜单 ABV 与档案观察不一致，可能涉及版本或批次，不能合并成单一确定值。");
  }

  return lines;
}

function answerRating(beer: Beer): string[] {
  const dossier = confirmedDossier(beer);
  const rating = dossier?.rating;
  if (rating && confirmedClaim(rating.claim) && rating.score > 0 && rating.score <= 5 &&
      Number.isInteger(rating.count) && rating.count > 0) {
    return [`评分快照 ${round2(rating.score)}/5，${rating.count} 人评分。\n${citation(rating.claim)}`];
  }
  if (beer.dossier && beer.dossier.identityStatus !== "confirmed") {
    const reason = beer.dossier.identityStatus === "batch_unresolved" ? "批次或年份未确认" :
      beer.dossier.identityStatus === "version_unresolved" ? "版本未确认" : "尚未核实为同款";
    return [`${reason}，暂时没有可引用的评分。`];
  }
  return ["暂时没有核实过的评分快照。"];
}

function answerSensory(beer: Beer): string[] {
  const dossier = confirmedDossier(beer);
  const sensory = dossier?.sensory;
  const lines: string[] = [];
  if (sensory && confirmedClaim(sensory)) {
    lines.push(`本款感官证据（已核实款级档案）：${sensory.text}［${citation(sensory)}］。`);
  } else if (sensory && inferenceClaim(sensory)) {
    lines.push("口感：现有相关描述属于未核实推断，不作为本款事实。");
  } else if (beer.evidence.some(evidence =>
             evidence.source === "agent_inference" || /inference|推断/i.test(evidence.source))) {
    lines.push("口感：资料中的未核实推断不会作为本款事实；暂无已核实的款级感官证据。");
  } else if (beer.dossier && beer.dossier.identityStatus !== "confirmed") {
    lines.push("这杯的具体风味还没有核实。");
  } else {
    lines.push("这杯的具体风味还没有核实。");
  }

  const styleLayer = beer.dossier?.styleLayer;
  if (styleLayer?.summary && styleLayer.style) {
    lines.push(`风格通识（非本款事实）${styleLayer.style ? `·${styleLayer.style}` : ""}：${styleLayer.summary}`);
  }
  return lines;
}

function provenReputation(beer: Beer, kind: ReputationKind): Claim[] {
  const dossier = confirmedDossier(beer);
  return (dossier?.reputation ?? []).filter(claim =>
    claim.kind === kind && confirmedClaim(claim));
}

function answerReputation(beer: Beer, kind: ReputationKind): string[] {
  const claims = provenReputation(beer, kind);
  const label = kind === "flagship" ? "旗舰" : "经典";
  if (claims.length > 0) {
    return claims.map(claim =>
      `已核实资料中有酒厂“${label}”相关表述：${claim.text}［${citation(claim)}］`);
  }
  if (kind === "flagship") {
    return ["旗舰地位：未获明确且已核实的旗舰资料证实；高分、评分人数、奖项或“经典”自述都不能单独证明旗舰或最畅销。"];
  }
  return ["经典款地位：暂无明确且已核实的酒厂“经典”表述；高分或高评分不能替代这一证据。"];
}

function answerSpecific(beer: Beer, intents: Intents, text: string): string {
  const lines = [identity(beer)];
  if (/好喝吗|好喝么|好喝不|好不好喝/.test(text)) {
    const style = beer.dossier?.styleLayer?.style ?? "";
    if (/k[oö]lsch|pilsner/i.test(style)) lines.push("喜欢清爽、干净的口感可以试这杯。想要浓郁果香的话，它可能偏淡。");
    else if (/west coast ipa/i.test(style)) lines.push("喜欢干爽和明显苦味可以试。怕苦的话，建议先尝一小口。");
  }
  if (intents.brewery) lines.push(`酒厂：${beer.brewery || "菜单未提供，且没有可核实的款级酒厂资料。"}`);
  if (intents.abv) lines.push(...answerAbv(beer));
  if (intents.style) {
    lines.push(`菜单标注风格：${beer.style || "未提供；不能据酒名推断本款风格。"}`);
  }
  if (intents.hops) {
    const hops = confirmedDossier(beer)?.hops;
    if (hops && confirmedClaim(hops)) {
      lines.push(`已查到的酒花有 ${hops.text}。\n${citation(hops)}`);
    } else if (beer.dossier && beer.dossier.identityStatus !== "confirmed") {
      lines.push("具体版本或身份未确认，不能确定用了哪些酒花。");
    } else {
      lines.push("酒花：暂无已核实的款级资料，不能从风格或酒名推断具体酒花。");
    }
  }
  if (intents.rating) lines.push(...answerRating(beer));
  if (intents.sensory) lines.push(...answerSensory(beer));
  if (intents.flagship) lines.push(...answerReputation(beer, "flagship"));
  if (intents.classic) lines.push(...answerReputation(beer, "classic"));
  return lines.join("\n");
}

function genericReputationQuestion(text: string): boolean {
  return /哪款|哪些|哪几款|有什么|有没有/.test(text) &&
    /旗舰|经典|招牌|主打/.test(text) &&
    referencedNumbers(text).length === 0 &&
    !/这[个款只支瓶杯种条]|那[个款只支瓶杯种条]/.test(text);
}

function answerGenericReputation(
  memory: MenuMemoryLike | null | undefined,
  wantsFlagship: boolean,
  wantsClassic: boolean,
): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const beer of normalizeMemory(memory).beers) {
    for (const kind of [
      ...(wantsFlagship ? ["flagship" as const] : []),
      ...(wantsClassic ? ["classic" as const] : []),
    ]) {
      for (const claim of provenReputation(beer, kind)) {
        const line = `${identity(beer)}：${claim.text}［${citation(claim)}］`;
        if (seen.has(line)) continue;
        seen.add(line);
        lines.push(line);
      }
    }
  }
  if (lines.length > 0) {
    if (wantsClassic && !wantsFlagship) {
      return `菜单中有这些已核实的酒厂“经典”表述：\n${lines.join("\n")}\n“经典”是来源中的声誉表述，不等于旗舰或最畅销。`;
    }
    return `菜单中有这些已核实的旗舰/经典表述：\n${lines.join("\n")}`;
  }
  if (wantsFlagship && !wantsClassic) {
    return "当前菜单没有足够的已核实资料确认哪款是酒厂旗舰；高分、高评分、奖项或“经典”自述都不能单独证明旗舰或最畅销。";
  }
  return "当前菜单没有足够的已核实资料确认哪款是酒厂经典款；高分或高评分不能替代明确的酒厂经典表述，也不能据此推断旗舰地位。";
}

/**
 * Answer only bounded, menu-local fact questions. Return null when the model
 * should handle recommendations, general knowledge, ambiguity or unrelated chat.
 */
export function answerLocalMenu(
  memory: MenuMemoryLike | null | undefined,
  text: string,
): string | null {
  if (!text.trim() || !memory?.lastMenu) return null;
  const normalizedText = normalizeNumberReferences(text);
  const ctx = buildMenuContext(memory, normalizedText);
  if (!ctx.present) return null;
  if (BUDGET_OR_RECOMMENDATION.test(normalizedText)) return null;

  const wantsGenericFlagship = genericReputationQuestion(normalizedText) && /旗舰|招牌|主打/.test(normalizedText);
  const wantsGenericClassic = genericReputationQuestion(normalizedText) && /经典/.test(normalizedText);
  if (wantsGenericFlagship || wantsGenericClassic) {
    return answerGenericReputation(memory, wantsGenericFlagship, wantsGenericClassic);
  }
  if (isGeneralStyleQuestion(normalizedText, ctx)) return null;

  const intents = readIntents(normalizedText);
  if (!hasIntent(intents)) return null;
  const beer = selectBeer(ctx, normalizedText);
  if (!beer) return null;

  return answerSpecific(beer, intents, normalizedText);
}
