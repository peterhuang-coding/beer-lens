import test from "node:test";
import assert from "node:assert/strict";
import { selectVisibleCards } from "../app/chat/_components/visible-cards.ts";

const candidates = [
  { candidateId: "a", displayName: "Alpha" },
  { candidateId: "b", displayName: "Beta" },
  { candidateId: "c", displayName: "Charlie" },
];

function ids(cards: Array<{ candidateId?: string | null }>): Array<string | null | undefined> {
  return cards.map((card) => card.candidateId);
}

test("example: repeated top and safe picks produce one Beta card and one other row", () => {
  const result = selectVisibleCards(candidates.slice(0, 2), {
    topPick: { candidateId: "b" },
    safePick: { candidateId: "b" },
  });

  assert.deepEqual(ids(result.recommended), ["b"]);
  assert.deepEqual(result.recommendedIds, ["b"]);
  assert.deepEqual(ids(result.others), ["a"]);
});

test("recommendations follow top, safe, explore order and dedup repeated IDs", () => {
  const result = selectVisibleCards(candidates, {
    explorePick: { candidateId: "c" },
    topPick: { candidateId: "b" },
    safePick: { candidateId: "b" },
  });

  assert.deepEqual(ids(result.recommended), ["b", "c"]);
  assert.deepEqual(ids(result.others), ["a"]);
});

test("blank and unknown IDs never become cards; avoidOrCaution is not a recommendation", () => {
  const result = selectVisibleCards(candidates, {
    topPick: { candidateId: "missing" },
    safePick: { candidateId: "   " },
    explorePick: { candidateId: "c" },
    avoidOrCaution: { candidateId: "a" },
  });

  assert.deepEqual(ids(result.recommended), ["c"]);
  assert.deepEqual(ids(result.others), ["a", "b"]);
});

test("empty picks yield no recommendations and retain every candidate as other entries", () => {
  const result = selectVisibleCards(candidates, {});

  assert.deepEqual(result.recommended, []);
  assert.deepEqual(result.recommendedIds, []);
  assert.deepEqual(ids(result.others), ["a", "b", "c"]);
});

test("duplicate candidate IDs are rendered at most once and selected IDs leave others", () => {
  const duplicated = [
    ...candidates,
    { candidateId: "b", displayName: "Duplicate Beta" },
  ];
  const result = selectVisibleCards(duplicated, {
    topPick: { candidateId: "b" },
  });

  assert.deepEqual(ids(result.recommended), ["b"]);
  assert.deepEqual(ids(result.others), ["a", "c"]);
});

test("matching trims pick IDs without changing candidate data or mutating inputs", () => {
  const input = [{ candidateId: "a", displayName: "Alpha", worthScore: 88 }];
  const picks = { topPick: { candidateId: " a " } };
  const snapshot = structuredClone(input);
  const result = selectVisibleCards(input, picks);

  assert.equal(result.recommended[0], input[0]);
  assert.equal(result.recommended[0]?.worthScore, 88);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(picks, { topPick: { candidateId: " a " } });
});

test("no candidates means no recommendation or other rows", () => {
  const result = selectVisibleCards([], { topPick: { candidateId: "a" } });

  assert.deepEqual(result.recommended, []);
  assert.deepEqual(result.others, []);
  assert.deepEqual(result.recommendedIds, []);
});
