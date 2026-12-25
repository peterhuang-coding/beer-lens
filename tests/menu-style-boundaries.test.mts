import test from 'node:test';
import assert from 'node:assert/strict';
import { constraintFailures } from '../lib/beer-agent/recommendation/constraints.ts';
import { inferStyle, parseMenuInput } from '../lib/beer-agent/recommendation/menu-input.ts';

function facts(displayName: string, style: string, price: number | null = 85) {
  return { displayName, style, price, volumeMl: 425, abv: 6.5, currency: 'CNY', riskFlags: [] };
}

test('parsed West Coast IPA and hazy pale ale stay on opposite sides of IPA constraints', () => {
  const parsed = parseMenuInput('酒单：\n3. Sample West Coast IPA | Alpha | 7.2% 425ml ¥85\n4. Demo DDH Hazy Pale Ale | Beta | 5.8% 425ml ¥90');
  assert.equal(parsed.items.length, 2);
  const [westCoast, hazyPale] = parsed.items;
  assert.equal(westCoast.beerName, 'Sample West Coast IPA');
  assert.equal(westCoast.brewery, 'Alpha');
  assert.equal(westCoast.price, 85);
  assert.equal(westCoast.volumeMl, 425);
  assert.equal(westCoast.abv, 7.2);
  assert.equal(westCoast.style, 'IPA');
  assert.equal(hazyPale.beerName, 'Demo DDH Hazy Pale Ale');
  assert.equal(hazyPale.brewery, 'Beta');
  assert.equal(hazyPale.style, 'Pale Ale');

  assert.deepEqual(constraintFailures(facts(westCoast.beerName, westCoast.style), ['IPA']), []);
  assert.ok(constraintFailures(facts(hazyPale.beerName, hazyPale.style), ['IPA']).some(reason => reason.includes('风格')));
  assert.ok(constraintFailures(facts(westCoast.beerName, westCoast.style), ['excludeStyle:IPA']).some(reason => reason.includes('排除')));
  assert.deepEqual(constraintFailures(facts(hazyPale.beerName, hazyPale.style), ['excludeStyle:IPA']), []);
});

test('actual IPA variants are retained while haze, pale ale and pilsner qualifiers are not enough', () => {
  for (const name of ['Hazy IPA', 'NEIPA', 'Double IPA', 'Triple IPA', 'DIPA', 'TIPA', 'West Coast IPA', 'India Pale Ale', '印度淡色艾尔']) {
    assert.match(inferStyle(name), /IPA/i, name);
  }
  for (const name of ['Hazy', '浑浊', 'DDH Hazy Pale Ale', 'Hazy Pale Ale', '浑浊淡色艾尔', 'West Coast Pilsner', '西海岸皮尔森', 'Pale Ale', 'Kölsch', 'Schwarzbier', 'Farmhouse Ale']) {
    assert.doesNotMatch(inferStyle(name), /IPA/i, name);
  }
  assert.equal(inferStyle('West Coast Pilsner'), 'Lager');
  assert.equal(inferStyle('Pale Ale'), 'Pale Ale');
  assert.equal(inferStyle('Kölsch'), 'Kölsch');
  assert.equal(inferStyle('Schwarzbier'), 'Schwarzbier');
  assert.equal(inferStyle('Farmhouse Ale'), 'Farmhouse Ale');
});

test('an explicit non-IPA style overrides IPA wording in the display name for inclusion and exclusion', () => {
  for (const style of ['Pale Ale', 'Hazy Pale Ale', '浑浊淡色艾尔', 'Kölsch', 'Schwarzbier', 'Farmhouse Ale', 'West Coast Pilsner']) {
    const candidate = facts('Flying Fist IPA', style);
    assert.ok(constraintFailures(candidate, ['IPA']).some(reason => reason.includes('风格')), style);
    assert.deepEqual(constraintFailures(candidate, ['excludeStyle:IPA']), [], style);
  }
  assert.deepEqual(constraintFailures(facts('Demo Pale Ale', 'Hazy IPA'), ['IPA']), []);
});

test('style arbitration does not skip price gates', () => {
  const expensiveIpa = facts('Sample West Coast IPA', 'IPA', 85);
  const ipaFailures = constraintFailures(expensiveIpa, ['IPA', 'maxPrice:80']);
  assert.ok(!ipaFailures.some(reason => reason.includes('风格')));
  assert.ok(ipaFailures.some(reason => reason.includes('预算')));

  const expensivePale = facts('Demo DDH Hazy Pale Ale', 'Pale Ale', 90);
  const paleFailures = constraintFailures(expensivePale, ['IPA', 'maxPrice:80']);
  assert.ok(paleFailures.some(reason => reason.includes('风格')));
  assert.ok(paleFailures.some(reason => reason.includes('预算')));

  const unknownPrice = facts('Sample West Coast IPA', 'IPA', null);
  assert.ok(constraintFailures(unknownPrice, ['maxPrice:80']).some(reason => reason.includes('价格未知')));
});
