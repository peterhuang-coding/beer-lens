/**
 * Harness Router — keyword rule fast-path.
 *
 * Lives in its own module so it can be imported by `routeByLLM` AND by
 * tests that don't want to drag in the OpenAI-compat provider (whose
 * TypeScript uses parameter-property syntax not supported by
 * `node --experimental-strip-types`).
 *
 * The rules cover the most common Chinese beer-related intents. Anything
 * not matched here falls through to the LLM classifier.
 */

import { parseMenuInput } from "../beer-agent/recommendation/menu-input.ts";
import { parseOrdinalReference } from "../beer-agent/recommendation/menu-input.ts";
import { listSkills } from "./router.ts";
import type { SkillId } from "./types.ts";
import type { RouteDecision } from "./llm/prompts/intent-classifier.ts";
import { appendStage } from "./trace-buffer.ts";
import { isMenuQuestion, knowledgeFollowUpIntent, originBenchmarkIntent } from "../agent/skill-routing.ts";

import { isSingleMenuPrice } from "../skills/beer-knowledge/menu-price.ts";

interface Rule {
  skill: SkillId;
  /** Match if ANY keyword (lowercased substring) appears in the message. */
  keywords: string[];
  /** Params extractor — pulled from the message when the rule fires. */
  params?: (msg: string) => Record<string, unknown>;
}

// Rule priority: more-specific intents win over generic recommendation.
// The first matching rule wins, so we order intent verbs before the
// catch-all style-name match in menu_recommend.
const RULES: Rule[] = [
  // 1. Knowledge questions ("什么是 NEIPA" / "为什么") win over recommendation
  //    even when the question contains a style name.
  {
    skill: "beer_knowledge",
    keywords: ["什么是", "是什么", "为什么", "区别", "定义", "品鉴", "工艺", "历史", "由来", "如何酿", "分类", "原因", "饮用时机", "作用", "计算", "故事", "酒厂", "哪家", "介绍一下", "介绍下"],
    params: (msg) => ({ question: msg }),
  },
  // 2. Memory corrections — the user is changing their preferences.
  {
    skill: "memory_correction",
    keywords: ["我其实", "其实不喜欢", "其实喜欢", "更正", "以后不要", "更新一下", "改一下", "重新记", "记住我", "请记住"],
    params: (msg) => ({ correction: msg }),
  },
  // 3. Tasting feedback — "刚喝了一款..." / "记一下" / "尝了".
  //    IMPORTANT: do NOT include "味道" here — it matches future-tense
  //    "想要味道浓郁的" (recommend intent) and breaks that route.
  {
    skill: "tasting_feedback",
    keywords: ["喝过", "尝了", "感觉", "口感", "反馈", "记一下", "记一笔", "记下来", "刚喝", "喝了", "今天喝了", "会再喝", "再喝", "不会喝", "打分", "评分", "给个分", "几分", "几颗星", "颗星"],
    params: (msg) => ({
      notes: msg,
      sentiment: msg.match(/好喝|不错|喜欢|棒|顺滑/) ? "positive"
        : msg.match(/不喜欢|难喝|一般|差/) ? "negative"
        : "neutral",
    }),
  },
  // 4. Profile queries.
  {
    skill: "profile_query",
    keywords: ["我喜欢", "我的偏好", "偏好", "我的画像", "我喝过什么", "统计一下", "总结一下", "我的口味", "口味总结", "品饮记录", "品酒记录", "口味数据", "口味画像", "我的记录"],
    params: (msg) => ({ topic: msg }),
  },
  // 5. Label check — needs image; we just route and let the UI handle.
  {
    skill: "label_check",
    keywords: ["酒标", "这瓶", "看看这瓶", "识别一下"],
    params: (msg) => ({ has_image: false, free_text: msg }),
  },
  // 6. Default: recommend by style/ABV. Last so the more specific intents
  //    above always win over a bare "推荐 NEIPA".
  {
    skill: "menu_recommend",
    keywords: [
      "推荐", "挑", "选", "想喝", "帮我选", "帮我挑", "有什么",
      "哪款", "值得喝", "值得一试", "整点", "性价比", "号那款",
      "neipa", "ipa", "stout", "lager", "pilsner", "ale", "sour",
      "拉格", "世涛", "酸啤", "艾尔", "小麦", "精酿",
    ],
    params: (msg) => {
      const params: Record<string, unknown> = {};
      const lower = msg.toLowerCase();
      const styleHit =
        ["neipa", "ipa", "stout", "lager", "pilsner", "sour", "ale"].find((s) =>
          lower.includes(s),
        );
      if (styleHit) params.style = styleHit.toUpperCase();
      const abv = msg.match(/abv\s*(\d+(?:\.\d+)?)/i);
      if (abv) {
        const n = Number(abv[1]);
        params.max_abv = n + 0.5;
        params.min_abv = n - 0.5;
      }
      params.free_text = msg;
      return params;
    },
  },
  // 7. Follow-up filter — usually on an existing menu ("第3个", "换一款").
  //    Placed AFTER recommend so "推荐一款不苦的IPA" 走推荐而不是追问
  //    (2026-08-28 实测:「不苦」曾抢先)。追问式 "第2款/再来一杯" 不含推荐词,仍会落这里。
  {
    skill: "follow_up_filter",
    keywords: ["第", "第一款", "第二款", "第三款", "换", "改成", "再来", "不苦", "更苦", "更烈", "低度", "高度"],
    params: (msg) => {
      const params: Record<string, unknown> = { free_text: msg };
      const idx = msg.match(/第\s*(\d+|[一二三四五六七八九十])/);
      if (idx) {
        const numMap: Record<string, number> = {
          一: 1, 二: 2, 三: 3, 四: 4, 五: 5,
          六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
        };
        params.index = numMap[idx[1]] ?? Number(idx[1]);
      }
      return params;
    },
  },
];

/**
 * Run the keyword table against `message`. Returns the first matching
 * RouteDecision, or null if nothing fires.
 *
 * When `root_ts` is provided, each rule check emits a `rule:eval` stage
 * entry to the trace buffer; a hit also emits `rule:match` so the trace
 * tree shows which rule fired (and the rule_idx of every non-match so
 * the UI can explain why the fast-path missed).
 */
export function keywordRoute(
  message: string,
  onlyEnabled = true,
  root_ts?: number,
  parent_ts?: number | null,
  hasImage = false,
  // Preserve the existing active-menu fast path; callers without a menu can
  // explicitly disable origin/knowledge follow-up detection.
  hasActiveMenu = true,
): RouteDecision | null {
  const lower = message.toLowerCase();
  const enabledIds = new Set(
    listSkills()
      .filter((s) => (onlyEnabled ? s.enabled : true))
      .map((s) => s.id),
  );
  if (hasImage) {
    const skill: SkillId = /这瓶|这罐|酒标|罐子|瓶子|包装|新鲜|生产日期|保质/.test(message) ? "label_check" : "menu_recommend";
    return {skill_id: enabledIds.has(skill) ? skill : "none", params: {has_image:true,free_text:message}, reason:"image-aware visual routing"};
  }
  if (parseMenuInput(message).isMenu) {
    return {skill_id:enabledIds.has("menu_recommend")?"menu_recommend":"none",params:{free_text:message},reason:"explicit text menu"};
  }
  // Personal questions/actions must win before words such as “是什么/历史/喝过”.
  const priority: Array<[SkillId,RegExp | ((message:string)=>boolean)]> = [
    ['follow_up_filter', /^(?:请|帮我)?(?:逐款介绍|展开全部|完整酒单|全部列出来)[。！？!?\s]*$/],
    ['memory_correction',/更正|纠正|记错了|(?:上次|前面|之前).*错了|不是这个口味是|不对.*(?:更爱|喜欢|口味)|改成.*(?:喜欢|偏好)|其实.*(?:喜欢|不喜欢)|(?:请)?记住.*(?:喜欢|不喜欢|偏好)|(?:重置|清空|清理|删除).*(?:记录|偏好|画像)/],
    ["menu_recommend", /^(?:请|帮我|我)?(?:推荐|想要|想喝|想找|要一杯|来一杯).*口感/],
    ["beer_knowledge", message => isMenuQuestion(message) || (!message.startsWith("第") && isSingleMenuPrice(message))],
    ['follow_up_filter',(message) => /^(?:(?:不要|不选|排除|跳过|别选)\s*)?(?:(?:菜单|酒单)\s*)?第\s*(?:\d+|[一二三四五六七八九十]+)\s*(?:款|个|杯|号)?(?:怎么样|如何|呢|的)?(?:评分|酒精度|苦度|价格|多少钱|好喝)?/.test(message)
      && !(enabledIds.has("beer_knowledge") && knowledgeFollowUpIntent(message, hasActiveMenu))],
    ['menu_recommend',/^(?:预算|容量|ABV|酒精度|IBU|苦度)\s*(?:改成|改为|改到|调整到|调整为|放宽到|提高到|不超过|最多|为|是)?\s*(?:不超过|最多)?\s*[¥￥]?\s*\d|^(?:只要|只想喝|容量不限|不限容量|两种容量都接受)/i],
    ['follow_up_filter',(message) => originBenchmarkIntent(message, hasActiveMenu)],
    ['follow_up_filter',/^(?:按)?(?:单位价|性价比|总价)|^(?:最便宜|哪款最划算|哪个最划算|少花|省钱)/],
    // An explicit pick request wins over the bare “我喜欢” profile keyword and
    // over brewery words inside a recommendation (“美国 IPA 推荐”).
    ['menu_recommend',/(?:我(?:不)?喜欢|酒厂|苦味).*(?:推荐|帮我选|帮我挑|选哪款|买哪款|来一杯)/i],
    ['profile_query',/(?:我的|我.*(?:喝过|之前)).*(?:偏好|口味|画像|记录|哪些|什么)|画像内容|(?:品酒|品饮)(?:记录|历史)|喝过.*列表|评分历史|^我不喜欢/],
    ['tasting_feedback',/^(?!.*(?:推荐|哪款|哪个|多少|几分|如何|怎么|是什么|为什么|意思|区别|定义|超过|高于|低于|以上|以下)).*\d+(?:\.\d+)?\s*分/],
    ['beer_knowledge',/(?:啤酒|精酿|IPA|世涛).*(?:能否陈年|怎么保存|如何保存)/i],
    ['menu_recommend',/^(?:推荐|帮我推荐).*评分|(?:哪款|哪个)评分.*(?:超|高|低|以上|以下)/],
    ['label_check',/这瓶|这罐|酒标|罐装.*检查|识别这是什么|^这是哪款/],
    // Sourced beer knowledge on the active menu ("哪款酒花最香", "用了什么
    // 酒花/原料"). Selection/purchase verbs stay on the recommendation path.
    ['beer_knowledge',/^(?!.*(?:推荐|帮我选|选哪款|买哪款|预算|多少钱|价格|最便宜|性价比|单位价|换一|再来|哪款.*(?:最适合|适合我|好喝|值得|划算|便宜|贵))).*(?:酒花|啤酒花|\bhops?\b|经典款|经典地位|是经典|旗舰|评分|untappd|产地|原产|哪个国家|哪国产|原料|配料|工艺|酒厂|哪家|酿的)/i],
    ['unclear',/^(?:随便吧|说说看吧)[。！？!?\s]*$/],
    ['follow_up_filter',/^(?:哪个最受欢迎|哪个酒精度最高|酒精度高不高)[。！？!?\s]*$/],
  ];
  for (const [skill,pattern] of priority) {
    const matched = typeof pattern === "function" ? pattern(message) : pattern.test(message);
    if (!enabledIds.has(skill) || !matched) continue;
    const params: Record<string, unknown> = {free_text:message};
    if (skill === 'follow_up_filter') {
      const ordinal = parseOrdinalReference(message);
      if (ordinal != null) params.index = ordinal;
    }
    return {skill_id:skill,params,reason:`specific request → ${skill}`};
  }
  const traceEnabled = typeof root_ts === "number";
  const pt = parent_ts ?? root_ts ?? null;
  for (let rule_idx = 0; rule_idx < RULES.length; rule_idx++) {
    const rule = RULES[rule_idx];
    if (!enabledIds.has(rule.skill)) continue;
    const matched = rule.keywords.some((k) => lower.includes(k.toLowerCase()));
    if (traceEnabled) {
      try {
        appendStage(root_ts!, pt, "rule:eval", {
          decision: { rule_idx, skill_id: rule.skill, matched, keyword_count: rule.keywords.length },
        });
      } catch { /* never let tracing kill routing */ }
    }
    if (matched) {
      if (traceEnabled) {
        try {
          appendStage(root_ts!, pt, "rule:match", {
            decision: { rule_idx, skill_id: rule.skill },
          });
        } catch { /* never let tracing kill routing */ }
      }
      return {
        skill_id: rule.skill,
        params: rule.params ? rule.params(message) : { free_text: message },
        reason: `keyword → ${rule.skill}`,
      };
    }
  }
  return null;
}

/** Exposed for tests — number of rules and which skills they cover. */
export const _internal = { RULES };
