import type { Turn } from "./contract.ts";

const NUM = String.raw`(?:\d+(?:\.\d+)?|[一二两三四五六七八九十百零]+)`;
const DIGIT: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function numberValue(s: string): number {
  if (/^\d/.test(s)) return Number(s);
  if (/百[一二两三四五六七八九]$/.test(s) && !s.includes("零")) s += "十";
  let total = 0,
    section = 0,
    digit = 0;
  for (const ch of s) {
    if (ch in DIGIT) digit = DIGIT[ch];
    else {
      const unit = ch === "十" ? 10 : ch === "百" ? 100 : 1000;
      section += (digit || 1) * unit;
      digit = 0;
      if (unit >= 100) {
        total += section;
        section = 0;
      }
    }
  }
  return total + section + digit;
}

function menuIds(q: string): number[] {
  const ids: number[] = [];
  const add = (s: string) => {
    const n = numberValue(s);
    if (n > 0 && !ids.includes(n)) ids.push(n);
  };
  const patterns = [
    new RegExp(`#\\s*(${NUM})`, "g"),
    new RegExp(`第\\s*(${NUM})\\s*(?=款|号|个|杯|瓶|种|和|与|跟|$|[?？])`, "g"),
    new RegExp(`(${NUM})\\s*号`, "g"),
  ];
  for (const re of patterns) for (const m of q.matchAll(re)) add(m[1]);
  return ids;
}

function barePair(q: string, ids: number[]): number[] {
  if (ids.length >= 2) return ids;
  const matches = [
    ...q.matchAll(/(?<![\d#第])(\d+(?:\.\d+)?)(?![\d.])(?!\s*(?:元|块|ml|毫升|度|°|%|％|折|分|款|号))/gi),
  ];
  if (matches.length !== 2) return ids;
  for (const m of matches) {
    const n = Number(m[1]);
    if (!ids.includes(n)) ids.push(n);
  }
  return ids;
}

function budget(q: string): number | null | undefined {
  if (
    /(?:预算\s*(?:不限|无限|随便|没有|没了|取消|去掉|解除)|没有预算|不限预算|取消预算|预算\s*取消|无上限|不设上限)/.test(
      q,
    )
  )
    return null;
  if (!q.includes("预算") && /差价|单位价|优惠|折扣|打折|立减|满减|券|原厂/.test(q)) return;
  const patterns = [
    new RegExp(
      `预算(?:改成|改为|改到|调到|调整到|降到|降至|提高到|放宽到|不超过|上限|最多|为|是|在)?[¥￥\\s]*(${NUM})`,
      "i",
    ),
    new RegExp(
      `(?:放宽到|调整到|降到|降至|降为|改成|改为|调到|调至|提高到|提到|压到|控制在|只剩|最多|至多|不超过|还是)\\s*(${NUM})`,
      "i",
    ),
    new RegExp(`(${NUM})\\s*(?:元|块)?\\s*(?:以内|以下|之内)`, "i"),
  ];
  for (const re of patterns) {
    const m = q.match(re);
    if (!m) continue;
    const after = q.slice((m.index ?? 0) + m[0].length);
    if (/^\s*(?:度|°|%|％|ml|毫升|折|款|个|杯|瓶|号|种|家|次|分|星)/.test(after)) continue;
    return numberValue(m[1]);
  }
}

export function parseTurn(q: string): Turn {
  const ids = menuIds(q);
  const source =
    /证据|出处|数据来源|信息来源|哪些酒厂写的|哪些是猜的|来源.{0,5}(?:哪|怎么)|(?:推荐|判断).{0,6}依据/.test(
      q,
    );
  if (source) return { action: "source", ids };
  const difference = /差价|单位价|这两(?:杯|款).{0,10}哪个值|哪个更?值|多花.{0,10}(?:值|划算)/.test(q);
  const compareWord = /比较|对比|哪个|哪款|谁更|苦|选|只挑/.test(q);
  const factualPair = /多少|几度|介绍|评分|酒花|价格|原厂|分别|什么/.test(q);
  // Comparing two beers can also change the budget and taste. Do not
  // return early until all parts of the request have been read.
  const versus = /\b(?:vs|versus)\b/i.test(q);
  if (versus || difference || compareWord) barePair(q, ids);
  const compare = versus || (ids.length >= 2 && (compareWord || (/[和与跟]/.test(q) && !factualPair)));
  const out: Turn = { action: "other", ids };
  let recommend = false;
  const b = budget(q);
  if (b !== undefined) {
    out.budget = b;
    recommend = true;
  }
  const ipaOff =
    /不限\s*ipa|ipa\s*(?:不限|随便|无所谓|取消)|不限\s*风格|风格\s*(?:随便|不限|随意|无所谓)|随便什么风格|不一定\s*(?:非要|必须|要)?\s*ipa|不(?:一定|必须|非要)\s*ipa|取消\s*ipa/i.test(
      q,
    );
  const ipaOn =
    !ipaOff &&
    /(?:只|仅|必须|非得|一定|就要|只要|只喝|只挑)[^?？]{0,5}ipa|只看.{0,20}ipa|ipa\s*[- ]?only/i.test(q);
  if (ipaOff) {
    out.ipa = false;
    recommend = true;
  } else if (ipaOn) {
    out.ipa = true;
    recommend = true;
  }
  const bitterOff = /不怕苦|(?<![不太])能接受苦|可以接受苦/.test(q);
  const bitterOn =
    /不太?能接受苦|不能接受苦|接受不了苦|不(?:太|很)?喜欢苦|不爱喝苦|不要太苦|不太苦|不苦的|不想喝苦|(?<!不)怕苦|讨厌苦|不要苦/.test(
      q,
    );
  if (bitterOn) {
    out.soft = true;
    recommend = true;
  } else if (bitterOff) {
    out.soft = false;
    recommend = true;
  }
  if (/取消.{0,5}(?:苦|口味|清爽)|(?:苦|清爽).{0,4}(?:不限|取消)/.test(q) && !bitterOn) {
    if (/苦|口味/.test(q)) out.soft = false;
    if (/清爽|口味/.test(q)) out.crisp = false;
    recommend = true;
  }
  if (
    /(?:想喝|想要|喜欢|偏好|追求|来点|来杯|喝点|要|推荐)[^?？]{0,8}(?:清爽|清淡|轻盈)|(?:清爽|清淡|轻盈)[^?？]{0,4}(?:一点|一些)/.test(
      q,
    )
  ) {
    out.crisp = true;
    recommend = true;
  }
  if (/^(?:全部)?取消(?:限制|筛选|条件)?[吧啊了]?$/.test(q.trim())) {
    Object.assign(out, { budget: null, ipa: false, soft: false, crisp: false });
    recommend = true;
  }
  if (/推荐|来点|来一杯|想喝|帮我(?:选|挑)|选一款|只挑/.test(q)) recommend = true;
  if (difference || /这两(?:杯|款).{0,6}(?:便宜|贵|价格)/.test(q)) out.action = "difference";
  else if (compare) out.action = "compare";
  else if (recommend) out.action = "recommend";
  return out;
}
