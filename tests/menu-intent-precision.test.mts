import test from 'node:test';
import assert from 'node:assert/strict';
import { knowledgeFollowUpIntent, originBenchmarkIntent } from '../lib/agent/skill-routing.ts';
import { extractConstraints, mergeConstraints } from '../lib/beer-agent/recommendation/constraints.ts';
import { keywordRoute } from '../lib/harness/router-rules.ts';
import { registerSkill, unregisterSkill } from '../lib/harness/router.ts';

test('origin benchmark intent requires an active menu and a price comparison', () => {
  const priceQuestions = [
    '比原酒厂买哪款便宜',
    '在当地酒厂贵多少',
    '跟酒厂比溢价',
    '按酒厂比哪个划算',
    '会员85折怎么算',
    'taproom 价格',
  ];
  for (const text of priceQuestions) {
    assert.equal(originBenchmarkIntent(text, true), true, text);
    assert.equal(originBenchmarkIntent(text, false), false, text);
  }

  const knowledgeQuestions = [
    '哪家酒厂酿的',
    '原产地是哪',
    '哪个酒厂的经典款',
    '美国IPA推荐',
  ];
  for (const text of knowledgeQuestions) {
    assert.equal(originBenchmarkIntent(text, true), false, text);
  }
  assert.equal(knowledgeFollowUpIntent('哪家酒厂酿的', true), true);
  assert.equal(knowledgeFollowUpIntent('原产地是哪', true), true);
  assert.equal(knowledgeFollowUpIntent('哪个酒厂的经典款', true), true);
});

test('bitterness polarity replaces only the previous bitterness preference', () => {
  for (const text of ['怕苦', '不喜欢苦味重的IPA', '不要太苦', '苦味重']) {
    assert.ok(extractConstraints(text).includes('不苦'), text);
  }
  for (const text of ['我不怕苦', '我喜欢苦味重的IPA']) {
    const constraints = extractConstraints(text);
    assert.ok(!constraints.includes('不苦'), text);
    assert.ok(constraints.includes(text === '我不怕苦' ? '不怕苦' : '想喝苦'), text);
  }

  const negatedIpa = extractConstraints('不喜欢苦味重的 IPA');
  assert.ok(negatedIpa.includes('IPA'));
  assert.ok(!negatedIpa.includes('excludeStyle:IPA'));

  const liked = mergeConstraints(
    ['不苦', 'maxPrice:80', 'volumeMl:330'],
    extractConstraints('我喜欢苦味重的IPA'),
  );
  assert.ok(!liked.includes('不苦'));
  assert.ok(liked.includes('想喝苦'));
  assert.ok(liked.includes('IPA'));
  assert.ok(liked.includes('maxPrice:80'));
  assert.ok(liked.includes('volumeMl:330'));

  const disliked = mergeConstraints(
    ['想喝苦', 'maxPrice:80'],
    extractConstraints('不要太苦'),
  );
  assert.ok(disliked.includes('不苦'));
  assert.ok(!disliked.includes('想喝苦'));
  assert.ok(disliked.includes('maxPrice:80'));
});

test('router keeps origin transactions, knowledge questions and explicit picks distinct', () => {
  const ids = ['follow_up_filter', 'beer_knowledge', 'menu_recommend', 'profile_query', 'label_check'] as const;
  for (const id of ids) {
    registerSkill({
      id,
      name: id,
      enabled: true,
      invoke: async () => ({ reply: '' }),
    } as unknown as Parameters<typeof registerSkill>[0]);
  }
  const route = (message: string, active = true) =>
    keywordRoute(message, true, undefined, null, false, active)?.skill_id;

  try {
    for (const text of ['比原酒厂买哪款便宜', '在当地酒厂贵多少', '跟酒厂比溢价', '按酒厂比哪个划算']) {
      assert.equal(route(text), 'follow_up_filter', text);
    }
    for (const text of ['哪家酒厂酿的', '原产地是哪', '哪个酒厂的经典款', '第3款的酒厂是哪家']) {
      assert.equal(route(text), 'beer_knowledge', text);
    }
    assert.equal(route('美国IPA推荐'), 'menu_recommend');
    assert.equal(route('我喜欢苦味重的IPA，推荐一杯'), 'menu_recommend');
    assert.equal(route('我喜欢喝什么风格'), 'profile_query');
    assert.equal(route('预算80元以内'), 'menu_recommend');
    assert.equal(route('跟酒厂比溢价', false), 'beer_knowledge');
    assert.equal(
      keywordRoute('这瓶IPA', true, undefined, null, true)?.skill_id,
      'label_check',
    );
  } finally {
    for (const id of ids) unregisterSkill(id);
  }
});
