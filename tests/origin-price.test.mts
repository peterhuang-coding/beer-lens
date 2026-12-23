import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOriginComparison, type OriginEstimateData } from '../lib/beer-agent/recommendation/origin-price.ts';
import { recommendFromCandidates } from '../lib/beer-agent/recommendation/decision.ts';
import { extractConstraints } from '../lib/beer-agent/recommendation/constraints.ts';
import type { ScoredCandidate } from '../lib/beer-agent/recommendation/types.ts';

const data: OriginEstimateData = {
  version: 1,
  kind: 'origin-taproom-estimate',
  fx: { date: '2026-12-08', source: 'fixture', rates: { USD: 6.6735, CAD: 4.6791, CNY: 1 } },
  tipRate: 0.10,
  actualBreweries: ['rar'],
  actualTierNote: 'fixture RaR tier proxy',
  localDefaults: { memberDiscount: 0.85, cupDiscount: 0.15 },
  countries: {
    US: { currency: 'USD', form: 'draft', volumeMl: 473, price: 8, tier: 'estimate', basis: 'fixture', source: 'fixture', checkedAt: '2026-12-08' },
    CA: { currency: 'CAD', form: 'draft', volumeMl: 473, price: 8, tier: 'estimate', basis: 'fixture', source: 'fixture', checkedAt: '2026-12-08' },
    CN: { currency: 'CNY', form: 'draft', volumeMl: 300, price: 45, tier: 'estimate', basis: 'fixture', source: 'fixture', checkedAt: '2026-12-08' },
  },
  breweries: { rar: 'US', wills: 'CA', corae: 'CN' },
};

const candidate = (id: string, index: number, name: string, brewery: string, style: string, price: number): ScoredCandidate => ({
  candidateId: id, menuIndex: index, displayName: name, brewery, style, abv: 5,
  price, volumeMl: 300, hops: [], evidence: [], worthScore: 50, fitScore: 50, riskFlags: [], reason: '',
}) as ScoredCandidate;

const rows = [
  candidate('us', 4, 'Plunder Buddies', 'RaR', 'West Coast IPA', 65),
  candidate('ca', 3, 'Tropicalia', 'Wills', 'Hazy IPA', 85),
  candidate('cn', 13, 'Love Lychee', 'CORAE', 'Fruited Sour', 65),
];

test('origin comparison applies member 85折 + cup 15% and per-100ml origin estimates', () => {
  const result = buildOriginComparison(rows, ['localDiscount:0.85', 'cupDiscount:0.15'], '这个酒吧有85折，杯子再15%', data);
  assert.ok(result);
  const us = result.rows.find(row => row.candidate.candidateId === 'us')!;
  const cn = result.rows.find(row => row.candidate.candidateId === 'cn')!;
  assert.equal(Number(us.localUnit.toFixed(2)), 15.65);
  assert.equal(Number(us.originUnit.toFixed(2)), 12.42);
  assert.equal(Number(cn.localUnit.toFixed(2)), 15.65);
  assert.equal(Number(cn.originUnit.toFixed(2)), 16.50);
  assert.ok(cn.ratio < us.ratio, 'CN estimate is less marked up in this fixture');
  assert.match(result.reply, /原厂 taproom 估算/);
  assert.match(result.reply, /覆盖：原厂档位 实际精确 0/);
  assert.match(result.reply, /Untappd 款级 已确认 0/);
  assert.match(result.reply, /Untappd未匹配/);
  assert.match(result.reply, /同厂实际档位代理/);
  assert.equal(result.coverage.untappdConfirmed, 0);
  assert.equal(result.coverage.untappdUnresolved, 0);
  assert.equal(result.coverage.untappdMissing, 3);
  assert.equal(result.coverage.sensory, 0);
  assert.equal(result.coverage.hops, 0);
  assert.match(result.reply, /款级知识：感官 0/);
  assert.match(result.reply, /按酒厂/);
  assert.match(result.reply, /绝对最低/);
  assert.equal(result.coverage.tierProxy, 1);
  assert.equal(result.coverage.estimate, 2);
  assert.equal(result.coverage.missing, 0);
});

test('origin comparison keeps IPA-only rows when the active menu is filtered to IPA', () => {
  const ipaRows = rows.filter(row => /IPA/i.test(row.style));
  const result = buildOriginComparison(ipaRows, ['IPA', 'localDiscount:0.85', 'cupDiscount:0.15'], '按酒厂比，哪个 IPA 最划算', data)!;
  assert.ok(result);
  assert.equal(result.rows.length, 2);
  assert.equal(result.picks.topPick.candidateId, 'us');
  assert.match(result.reply, /IPA 里最划算：#4 Plunder Buddies/);
});

test('discount tokens are extracted and survive merge', () => {
  const constraints = extractConstraints('这个酒吧有85折，杯子再给我15%');
  assert.ok(constraints.includes('localDiscount:0.85'));
  assert.ok(constraints.includes('cupDiscount:0.15'));
});

test('recommendation path uses the origin benchmark for a brewery/discount question', () => {
  const result = recommendFromCandidates(rows, null, ['localDiscount:0.85', 'cupDiscount:0.15'], false, '按酒厂来说，哪个最划算？');
  assert.match(result.reply, /原厂 taproom 估算/);
  assert.match(result.reply, /按酒厂/);
});

test('an origin estimate leads with the answer and never mislabels a second beer as cheapest', () => {
  const result = buildOriginComparison(rows.slice(0, 2), [], '按酒厂比哪个最划算', data)!;
  assert.match(result.reply.split('\n')[0], /#4.*估算|估算.*#4/);
  assert.match(result.reply.split('\n')[0], /同款.*(未|没有|缺)|不是实际报价/);
  assert.notEqual(result.picks.safePick.candidateId, 'ca');
  assert.notEqual(result.picks.avoidOrCaution.candidateId, result.picks.topPick.candidateId);
});

test('foreign prices, unknown currencies and cans do not enter the local draft estimate', () => {
  for (const patch of [{currency:'USD'}, {currency:'unknown'}, {servingMode:'can'}, {servingMode:'unknown'}]) {
    const result = buildOriginComparison([{...rows[0], ...patch}], [], '比原厂价', data)!;
    assert.equal(result.rows.length, 0);
    assert.equal(result.picks.topPick.candidateId, '');
  }
});
