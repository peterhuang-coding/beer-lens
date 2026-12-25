/**
 * Controller-level routing guard for knowledge follow-ups.
 *
 * The public keyword router is intentionally terse and maps "哪款…" to the
 * recommendation skill. On an active menu, a question such as "哪款酒花最香"
 * or "哪款是经典款" is asking for sourced beer knowledge, not another pick.
 * Keep this decision pure so it can be tested without loading model code.
 */
/** A question about origin taproom prices / local member+cup discounts must
 *  use the deterministic origin benchmark, not the LLM knowledge skill.
 *  Bare brewery/origin words are identity questions ("哪家酒厂酿的"), so they
 *  only become benchmark intents when a price/comparison ask is present. */
export function originBenchmarkIntent(text: string, hasActiveMenu: boolean): boolean {
  if (!hasActiveMenu) return false;
  const normalized = text || "";
  if (!normalized.trim()) return false;

  // These are explicit discount/benchmark operations, not merely origin words.
  if (/(?:85\s*折|八五折|会员价|折扣|溢价|杯子.*(?:15|折)|原厂价|出厂价)/i.test(normalized)) return true;

  const originContext = /(?:原酒厂|原厂|原产|酒厂|当地|国外|taproom|美国.*买)/i;
  const priceComparison = /(?:价格|价差|比价|售价|卖多少|多少钱|贵|便宜|划算|性价比|值不值|price|cheap|expensive|premium)/i;
  return originContext.test(normalized) && priceComparison.test(normalized);
}

const MENU_ITEM_REF = /#\s*\d+|(?:第\s*)?\d+\s*[号杯]|(?:第\s*)?[一二三四五六七八九十]+\s*号|第\s*(?:\d+|[一二三四五六七八九十]+)\s*款|这(?:款|个|杯|酒)|它|该(?:款|酒)|此(?:款|酒)/i;
const MENU_ITEM_ASK = /是什么酒|什么风格|是哪种风格|好喝(?:吗|么|不)|好不好喝|口感(?:如何|怎么样|怎样|咋样)|什么口感|味道(?:如何|怎么样|怎样|咋样)|什么味道|啥味道|([苦甜酸涩辣咸])不\1|[苦甜酸涩辣咸](?:吗|么)|几度|多少度|酒精度(?:多少|如何|怎么样|高不高|高吗|低吗)|\babv\b|评分(?:多少|如何|怎么样|怎样)|多少分|哪家酒厂|哪个酒厂|酒厂.{0,8}(?:哪家|哪里|哪个)|产地(?:是哪|在哪|哪里)|哪里产/i;
const STANDALONE_TASTE_ASK = /^(?:(?:口感|味道|风味)(?:如何|怎么样|怎样|咋样)|好喝(?:吗|么|不)|好不好喝|什么味道|啥味道|([苦甜酸涩辣咸])不\1|[苦甜酸涩辣咸](?:吗|么))(?:呢|啊)?[?？]?$/;
const MENU_TRANSACTION_OR_PRICE = /哪款|哪种|推荐|帮我选|预算|想要|我要|给我来|再来|换一|换成|下单|购买|怎么买|买单|结账|价格|多少钱|售价|原价|原厂价|出厂价|单价|折扣|会员价|划算|性价比/i;

/** Questions about a specific menu item, rather than feedback or a new pick. */
export function isMenuQuestion(text: string): boolean {
  const normalized = (text || "").trim();
  if (!normalized || /[\r\n]/.test(normalized)) return false;
  if (MENU_TRANSACTION_OR_PRICE.test(normalized)) return false;

  if (/^(?:那)?(?:这[款杯个]|它)?(?:的)?(?:口感|味道|风味|评分|酒花|度数)(?:呢[?？]?|[?？])$/.test(normalized)) return true;
  if (MENU_ITEM_REF.test(normalized) && MENU_ITEM_ASK.test(normalized)) return true;
  return STANDALONE_TASTE_ASK.test(normalized);
}

export function knowledgeFollowUpIntent(text: string, hasActiveMenu: boolean): boolean {
  if (!hasActiveMenu) return false;
  const normalized = (text || "").trim();
  if (!normalized) return false;
  if (originBenchmarkIntent(normalized, hasActiveMenu)) return false;
  if (isMenuQuestion(normalized)) return true;

  const knowledge = /酒花|啤酒花|\bhops?\b|经典款|经典地位|是经典|旗舰|评分|untappd|产地|原产|哪个国家|哪国产|原料|配料|工艺|历史|故事|为什么|区别|是什么|定义|如何酿|怎么酿|保存|陈年|酒厂/i;
  if (!knowledge.test(normalized)) return false;

  // An explicit transaction wins: budget/price/choose/swap requests stay on
  // the deterministic recommendation path. A knowledge word inside such a
  // request ("推荐一款经典 IPA") still stays a recommendation request.
  const transactional = /推荐|帮我选|选哪款|买哪款|哪款.*(?:最适合|适合我|好喝|值得|划算|便宜|贵)|预算|多少钱|价格|最便宜|性价比|单位价|换一|再来/i;
  return !transactional.test(normalized);
}
