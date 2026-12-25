import test from "node:test";
import assert from "node:assert/strict";
import { parseBoard, nextPref } from "../lib/web-v2/state.ts";
import { interpret } from "../lib/web-v2/semantic.ts";

test("numbered board preserves single-character names, decimal ABV and sparse ids", () => {
  const rows = parseBoard("#21. 甲 | A | West Coast IPA 425ml ¥85\n#23. 丙 | B | Kölsch 5.5% 425ml ¥55");
  assert.deepEqual(
    rows?.map((r) => [r.menuIndex, r.beerName, r.style, r.abv, r.price, r.volumeMl]),
    [
      [21, "甲", "West Coast IPA", 0, 85, 425],
      [23, "丙", "Kölsch", 5.5, 55, 425],
    ],
  );
  assert.equal(parseBoard("算了，不限 IPA，来杯清爽的，还是八十以内。"), null);
  assert.equal(parseBoard("只看这张菜单上90元以内的IPA，#21和#22哪个更苦？"), null);
});
test("reset only the requested field", () => {
  const prior = { budget: 80, ipa: true, soft: true };
  assert.deepEqual(nextPref(prior, { action: "recommend", ids: [], ipa: false }), { budget: 80, soft: true });
  assert.deepEqual(nextPref(prior, { action: "recommend", ids: [], budget: null }), {
    ipa: true,
    soft: true,
  });
});
test("SDK sends only this question to the pinned plan and validates the patch", async () => {
  let calls = 0;
  const result = await interpret(
    "别过七十，别苦",
    new AbortController().signal,
    "fake",
    async (url, init) => {
      calls++;
      assert.equal(String(url), "https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions");
      assert.equal(init?.redirect, "error");
      const b = JSON.parse(String(init?.body));
      assert.equal(b.model, "doubao-seed-evolving");
      assert.equal(b.messages.at(-1).content, "别过七十，别苦");
      return Response.json({
        id: "t",
        created: 1,
        model: b.model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: JSON.stringify({ action: "recommend", ids: [], budget: 70, soft: true }),
            },
            finish_reason: "stop",
          },
        ],
      });
    },
  );
  assert.equal(calls, 1);
  assert.deepEqual(result, { action: "recommend", ids: [], budget: 70, soft: true });
});
test("no second provider, retries or unvalidated prose on failure", async () => {
  let calls = 0;
  await assert.rejects(
    interpret("q", new AbortController().signal, "fake", async () => {
      calls++;
      return Response.json({ error: { message: "busy" } }, { status: 429 });
    }),
  );
  assert.equal(calls, 1);
  await assert.rejects(
    interpret("q", new AbortController().signal, "fake", async () =>
      Response.json({
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: '{"action":"compare","ids":[-1],"reply":"invented"}' },
            finish_reason: "stop",
          },
        ],
      }),
    ),
  );
});
