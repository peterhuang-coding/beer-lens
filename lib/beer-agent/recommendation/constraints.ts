import { normalizedCurrency } from './currency.ts';

type CandidateFacts = { riskFlags?: string[]; currency?: string; evidence?: Array<{ summary?: string }>; displayName: string; style?: string; price?: number | null; volumeMl?: number | null; abv?: number; ibu?: number | null };

const STYLES: Record<string, RegExp> = {
  IPA: /\b(?:neipa|ipa)\b|浑浊|西海岸|印度淡色/i,
  lager: /lager|pils(?:ner)?|拉格|皮尔森|皮尔斯/i,
  stout: /stout|porter|世涛|波特/i,
  sour: /sour|gose|berliner|lambic|酸啤|酸的|古斯/i,
  wheat: /wheat|hefe|witbier|小麦|白啤/i,
};

const IPA_NAME = /\b(?:neipa|dipa|tipa|ipa)\b|india\s+pale\s+ale|印度淡色艾尔/i;
const NON_IPA_STYLE = /\bpale\s+ale\b|淡色艾尔|\bkolsch\b|科隆|\bschwarzbier\b|\bfarmhouse(?:\s+ale)?\b|\blager\b|\bpils(?:ner)?\b|拉格|皮尔森|皮尔斯|\bstout\b|\bporter\b|世涛|波特|\bwheat\b|\bhefe\b|\bwitbier\b|小麦|白啤|\bsour\b|\bgose\b|\blambic\b|酸啤|古斯/i;

function normalizeStyleText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '');
}

/** Strict menu-name evidence: haze alone is insufficient, and explicit non-IPA qualifiers win over regional words. */
export function isIPAStyleText(text: string): boolean {
  const value = normalizeStyleText(text);
  if (IPA_NAME.test(value)) return true;
  if (NON_IPA_STYLE.test(value)) return false;
  // Preserve the legacy shorthand for a bare West Coast menu label.
  return /西海岸/i.test(value);
}

function matchesCandidateStyle(style: string, candidate: CandidateFacts): boolean {
  if (style === 'IPA') {
    const explicitStyle = candidate.style?.trim() ?? '';
    if (explicitStyle && !IPA_NAME.test(normalizeStyleText(explicitStyle)) && NON_IPA_STYLE.test(normalizeStyleText(explicitStyle))) {
      return false;
    }
    return isIPAStyleText(explicitStyle) || isIPAStyleText(candidate.displayName);
  }
  return STYLES[style].test(`${candidate.style ?? ''} ${candidate.displayName}`);
}

// Opposite bitterness preferences replace one another across turns.
const BITTERNESS_CONSTRAINTS = new Set(['不苦', '想喝苦', '不怕苦']);

/** Parse only the request, never the menu body. Tokens remain compatible with scoring. */
export function extractConstraints(text: string): string[] {
  const result: string[] = [];
  for (const [style, pattern] of Object.entries(STYLES)) {
    if (!pattern.test(text)) continue;
    const negated = /(?:不要|不喝|不想喝|排除|除了|不喜欢)\s*(?:任何)?\s*([^，,。；;]+)/g;
    let exclude = false;
    for (const match of text.matchAll(negated)) {
      // “不要太苦的 IPA” is still a request for IPA.
      if (!/^(?:太苦|苦|很苦)/.test(match[1]) && pattern.test(match[1].split(/(?:来个|来一|要一|改成|换成)/)[0])) exclude = true;
    }
    result.push(exclude ? `excludeStyle:${style}` : style);
  }
  // “不怕苦” is acceptance of bitterness, while “怕苦” is the opposite.
  // Keep bare “苦味重” on the legacy low-bitterness path, but not when it is
  // explicitly the user's positive taste (“我喜欢苦味重的 IPA”).
  const withoutNotAfraid = text.replace(/不怕(?:太)?苦/gi, '');
  const likesBitter = /(?:(?<!不)喜欢(?:喝)?苦|(?<!不)爱(?:喝)?苦|(?<!不)想喝苦|(?<!不)想要苦)/i.test(text);
  const lowBitter = /不太苦|不(?:要太|喜欢|爱)?苦|不要苦|低苦|少苦|不想太苦|怕苦|怕太苦|最不苦|受不了苦|不能接受苦|不想喝苦/i.test(withoutNotAfraid)
    || (/苦味重/i.test(text) && !likesBitter && !/不怕|能接受/.test(text));
  if (lowBitter) result.push('不苦');
  else if (likesBitter) result.push('想喝苦');
  else if (/不怕(?:太)?苦|(?<!不)能接受苦/.test(text)) result.push('不怕苦');
  if (/85折|八五折|会员.*85|会员价/i.test(text)) result.push('localDiscount:0.85');
  if (/杯子|杯.*15|再.*15|85折.*15/i.test(text)) result.push('cupDiscount:0.15');
  if (/清爽|轻盈|crisp/i.test(text)) result.push('crisp');
  if (/尝新|探索|特别|explore/i.test(text)) result.push('explore');
  if (/第一杯|开场/i.test(text)) result.push('第一杯');
  if (/单位价|每\s*100\s*(?:ml|毫升)|每毫升/i.test(text)) result.push('priceGoal:unit');
  else if (/性价比|划算|值不值/i.test(text)) result.push('priceGoal:compare');
  else if (/最便宜|少花|省钱|总价最低|杯价最低/i.test(text)) result.push('priceGoal:total');

  const number = '(\\d+(?:\\.\\d+)?)';
  const priceRange = text.match(new RegExp(`预算(?:为|是|在)?\\s*[¥￥]?\\s*${number}\\s*(?:-|~|至|到|—)\\s*[¥￥]?\\s*${number}(?:\\s*(?:元|块))?`, 'i'))
    ?? text.match(new RegExp(`[¥￥]?\\s*${number}\\s*(?:-|~|至|到|—)\\s*[¥￥]?\\s*${number}\\s*(?:元|块)`, 'i'));
  if (priceRange) {
    const low = Number(priceRange[1]);
    const high = Number(priceRange[2]);
    result.push(`minPrice:${Math.min(low, high)}`, `maxPrice:${Math.max(low, high)}`);
  }
  const pricePatterns = [
    new RegExp(`(?:预算|价格上限|杯价上限|总价上限)\\s*(?:改成|改为|改到|调整到|调整为|提高到|放宽到|不超过|最多|为|是|在)?\\s*[¥￥]?\\s*${number}(?![\\d.]|\\s*(?:ml|毫升|%|IBU))\\s*(?:元|块)?`, 'i'),
    // Without a price noun, a currency unit is required: “IBU最多30” is not a budget.
    new RegExp(`(?:最多|不超过|不超|上限|放宽到|调整到|提高到|改到|改成)(?:为|是|在)?\\s*[¥￥]?\\s*${number}\\s*(?:元|块)`),
    new RegExp(`(?:最多|不超过|不超|上限|放宽到|调整到|提高到|改到|改成)(?:为|是|在)?\\s*[¥￥]\\s*${number}`),
    new RegExp(`${number}\\s*(?:元|块)\\s*(?:以内|以下|内|封顶)`),
    new RegExp(`[¥￥]\\s*${number}\\s*(?:以内|以下)`),
  ];
  if (!priceRange) {
    for (const p of pricePatterns) {
      const m = text.match(p);
      if (m) { result.push(`maxPrice:${Number(m[1])}`); break; }
    }
  }
  const range = text.match(/(?:ABV|酒精度)\s*(\d+(?:\.\d+)?)\s*[-~至到—]\s*(\d+(?:\.\d+)?)/i);
  if (range) result.push(`minAbv:${Number(range[1])}`, `maxAbv:${Number(range[2])}`);
  else {
    const max = text.match(/(?:ABV|酒精度)\s*(?:改成|改为|调整到)?\s*(?:不超过|低于|最多|最高|小于|低过)\s*(\d+(?:\.\d+)?)/i)
      ?? text.match(/(\d+(?:\.\d+)?)\s*%\s*(?:以下|以内)/i);
    if (max) result.push(`maxAbv:${Number(max[1])}`);
    else if (/低度|酒精度低|低酒精/i.test(text)) result.push('maxAbv:4.5');
  }
  const ibuRange = text.match(/IBU\s*(\d+(?:\.\d+)?)\s*[-~至到—]\s*(\d+(?:\.\d+)?)/i);
  if (ibuRange) result.push(`minIbu:${Math.min(Number(ibuRange[1]), Number(ibuRange[2]))}`, `maxIbu:${Math.max(Number(ibuRange[1]), Number(ibuRange[2]))}`);
  else {
    const maxIbu = text.match(/(?:苦度|IBU)\s*(?:改成|改为|调整到)?\s*(?:不超过|低于|最多|小于|≤|<=)\s*(\d+(?:\.\d+)?)/i)
      ?? text.match(/(?:苦度|IBU)\s*(\d+(?:\.\d+)?)\s*(?:以下|以内)/i);
    if (maxIbu) result.push(`maxIbu:${Number(maxIbu[1])}`);
  }
  // Serving requirements are hard constraints, independent of total/unit price.
  if (/(?:容量不限|不限容量|(?:两种|这两种|所有|任何)容量都?(?:接受|可以))/.test(text)) {
    result.push('volumeMl:any');
  } else {
    const maxVolume = text.match(/(?:容量\s*)?(?:最多|不超过|不超|上限(?:为|是)?)\s*(\d+(?:\.\d+)?)\s*(?:ml|毫升)/i)
      ?? text.match(/(\d+(?:\.\d+)?)\s*(?:ml|毫升)\s*(?:以下|以内)/i);
    const minVolume = text.match(/(?:容量\s*)?(?:至少|不低于|下限(?:为|是)?)\s*(\d+(?:\.\d+)?)\s*(?:ml|毫升)/i);
    if (maxVolume) result.push(`maxVolumeMl:${Number(maxVolume[1])}`);
    if (minVolume) result.push(`minVolumeMl:${Number(minVolume[1])}`);
    if (!maxVolume && !minVolume) {
      // Around-volume wording keeps the numeric anchor: suffixes 左右/上下/附近 or
      // prefixes 约/近似/接近 produce aroundVolumeMl:N. No invented tolerance, and
      // it must never collapse to volumeMl:any like the previous suffix branch did.
      // 想要 is a serving verb too (mid-sentence, e.g. 预算80，想要约300ml), and the
      // lookbehind keeps unit-price 每100ml wording from becoming a serving token.
      const volume = text.match(/(?:只要|只想喝|只喝|想要|容量\s*(?:改[成为](?:为)?)?|改[成为](?:为)?|换成)\s*(约|近似|接近)?\s*(?:为|是)?\s*(?<!每\s*)(\d+(?:\.\d+)?)\s*(?:ml|毫升)\s*(左右|上下|附近)?/i)
        ?? text.match(/^\s*(约|近似|接近)?\s*(\d+(?:\.\d+)?)\s*(?:ml|毫升)\s*(左右|上下|附近)/i)
        ?? text.match(/^\s*(约|近似|接近)\s*(\d+(?:\.\d+)?)\s*(?:ml|毫升)/i)
        ?? text.match(/^\s*(\d+(?:\.\d+)?)\s*(?:ml|毫升)\s*$/i);
      if (volume) {
        const around = volume[3] !== undefined || (volume[2] !== undefined && volume[1] !== undefined);
        result.push(around ? `aroundVolumeMl:${Number(volume[2] ?? volume[1])}` : `volumeMl:${Number(volume[2] ?? volume[1])}`);
      }
    }
  }
  return [...new Set(result)];
}

/** Current values replace the same kind of earlier constraint, instead of accumulating forever. */
export function mergeConstraints(previous: string[], current: string[]): string[] {
  const family = (c: string) => STYLES[c] || c.startsWith('excludeStyle:') ? 'style' : BITTERNESS_CONSTRAINTS.has(c) ? 'bitterness' : /^(?:min|max)Abv:/.test(c) ? 'abv' : /^(?:min|max)Ibu:/.test(c) ? 'ibu' : /^(?:min|max)Price:/.test(c) ? 'price' : /^(?:aroundVolumeMl|volumeMl|minVolumeMl|maxVolumeMl):/.test(c) ? 'volume' : c.startsWith('priceGoal:') ? 'priceGoal' : c.split(':')[0];
  const replaced = new Set(current.map(family));
  return [...new Set([...previous.filter(c => !replaced.has(family(c))), ...current])];
}

export function constraintFailures(candidate: CandidateFacts, constraints: string[]): string[] {
  const failures: string[] = [];
  // OCR may say "unknown" while the row itself shows ¥. Use the same visible-
  // symbol inference as offerText; a genuinely symbol-less row stays unknown
  // and cannot satisfy a yuan budget.
  if (constraints.some(c=>/^(?:min|max)Price:/.test(c)) && normalizedCurrency(candidate) !== 'CNY') {
    failures.push('币种不是已确认人民币，无法确认符合人民币预算');
  }
  const requestedStyles = constraints.filter(c => STYLES[c]);
  if (requestedStyles.length && !requestedStyles.some(s => matchesCandidateStyle(s, candidate))) failures.push(`不符合要求的风格：${requestedStyles.join('或')}`);
  for (const c of constraints) {
    if (/^(?:aroundVolumeMl|volumeMl|minVolumeMl|maxVolumeMl):/.test(c) && c !== 'volumeMl:any') {
      const value = Number(c.split(':')[1]);
      const volume = candidate.volumeMl;
      if (volume == null || !Number.isFinite(volume) || volume <= 0) failures.push('容量未知，无法确认是否符合要求');
      else if (c.startsWith('maxVolumeMl:') ? volume > value : c.startsWith('minVolumeMl:') ? volume < value : volume !== value) failures.push('容量不符合要求');
    }
    if (c.startsWith('excludeStyle:')) {
      const style = c.slice(13);
      if (STYLES[style] && matchesCandidateStyle(style, candidate)) failures.push('属于排除的风格');
    }
    if (c.startsWith('maxPrice:')) {
      const max = Number(c.slice(9));
      if (candidate.price == null || candidate.price <= 0) failures.push('价格未知，无法确认是否符合预算');
      else if (candidate.price > max) failures.push(`超出预算 ¥${max}`);
    }
    if (c.startsWith('minPrice:')) {
      const min = Number(c.slice(9));
      if (candidate.price == null || candidate.price <= 0) failures.push('价格未知，无法确认是否符合预算');
      else if (candidate.price < min) failures.push(`低于预算下限 ¥${min}`);
    }
    if (c === 'priceGoal:unit' || c === 'priceGoal:compare') {
      if (candidate.price == null || candidate.price <= 0) failures.push('价格未知，无法比较单位价');
      if (candidate.volumeMl == null || candidate.volumeMl <= 0) failures.push('容量未知，无法比较单位价');
    }
    if (c === 'priceGoal:total' && (candidate.price == null || candidate.price <= 0)) failures.push('价格未知，无法比较总价');
    if (c.startsWith('maxAbv:') || c.startsWith('minAbv:')) {
      const value = Number(c.split(':')[1]);
      if (candidate.riskFlags?.some(flag => /ABV.*(?:不一致|冲突)|abv_database_disagreement/i.test(flag))) failures.push('酒精度来源有冲突，无法确认是否符合要求');
      else if (!candidate.abv || candidate.abv <= 0) failures.push('酒精度未知，无法确认是否符合要求');
      else if (c.startsWith('maxAbv:') ? candidate.abv > value : candidate.abv < value) failures.push('酒精度不符合要求');
    }
    if (c.startsWith('maxIbu:') || c.startsWith('minIbu:')) {
      const value = Number(c.split(':')[1]);
      if (candidate.ibu == null || candidate.ibu < 0) failures.push('IBU 未知，无法确认是否符合苦度要求');
      else if (c.startsWith('maxIbu:') ? candidate.ibu > value : candidate.ibu < value) failures.push('IBU 不符合要求');
    }
  }
  return [...new Set(failures)];
}
