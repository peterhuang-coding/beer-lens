import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isMenuQuestion,
  knowledgeFollowUpIntent,
  originBenchmarkIntent,
} from "../lib/agent/skill-routing.ts";

const menuQuestions = [
  "7号好喝吗？什么口感？",
  "这款口感如何",
  "这个好喝吗",
  "第3款几度",
  "#3 ABV",
  "3号是哪家酒厂的？几度？",
  "第三款评分多少",
  "它苦不苦",
  "这杯什么味道",
  "口感怎么样？",
  "口感呢？",
  "那这个口感呢",
];

const nonQuestions = [
  "7号好喝",
  "7号口感不错",
  "我刚喝了这款好喝",
  "这杯我打4分",
  "记一下这杯",
  "我的口味记录",
  "想要口感清爽的",
  "推荐一款不苦的",
  "哪款好喝",
  "哪款评分最高",
  "3号多少钱",
  "3号原厂价多少",
  "推荐购买3号",
  "1号很好喝\n2号有点苦，3号好喝吗",
  "第5款呢？",
  "IPA是什么口感？",
  "世涛苦不苦？",
];

test("isMenuQuestion recognizes specific item and contextual taste questions", () => {
  for (const text of menuQuestions) {
    assert.equal(isMenuQuestion(text), true, text);
  }
});

test("isMenuQuestion leaves feedback, selection, transaction and generic style text alone", () => {
  for (const text of nonQuestions) {
    assert.equal(isMenuQuestion(text), false, text);
  }
});

test("knowledge intent uses menu questions only with an active menu", () => {
  for (const text of menuQuestions) {
    assert.equal(knowledgeFollowUpIntent(text, true), true, text);
    assert.equal(knowledgeFollowUpIntent(text, false), false, text);
  }
});

test("origin and unrelated knowledge routing retain their precedence", () => {
  assert.equal(originBenchmarkIntent("3号原厂价多少", true), true);
  assert.equal(knowledgeFollowUpIntent("3号原厂价多少", true), false);
  assert.equal(knowledgeFollowUpIntent("3号是哪家酒厂的？原厂价多少", true), false);
  assert.equal(knowledgeFollowUpIntent("啤酒花有什么作用", true), true);
  assert.equal(knowledgeFollowUpIntent("推荐一款经典IPA", true), false);
});
