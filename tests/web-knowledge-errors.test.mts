import test from "node:test";
import assert from "node:assert/strict";
import { invokeSkill, registerSkill } from "../lib/harness/router.ts";
import { execute } from "../lib/skills/beer-knowledge/execute.ts";
import type { AgentContext } from "../lib/agent/types.ts";
import type { Skill, SkillContext } from "../lib/harness/types.ts";

test("Web knowledge separates setup, API and parsing failures without leaking exceptions", async t => {
  const old = { ...process.env };
  const real = fetch;
  t.after(() => { globalThis.fetch = real; process.env = old; });
  process.env.BEER_TEXT_PROVIDER = "coding-plan";
  delete process.env.CODING_PLAN_API_KEY;
  const question = "这家示例酒厂的历史是什么？";
  const ctx = { channel: "web", lastUserText: question, messages: [{role:"user",content:question}],
    userId:"error-test", conversationId:"no-menu" } as AgentContext;
  registerSkill({ id:"beer_knowledge", enabled:true, invoke: () => execute(ctx,{}) } as Skill);
  let calls = 0;
  const secret = "private-test-failure";
  for (const [status, code] of [
    [0,"text_unconfigured"],[401,"text_auth"],[429,"text_rate_limit"],
    [503,"text_network"],[200,"text_parse"],[-1,"text_network"],
  ] as const) {
    if (status) process.env.CODING_PLAN_API_KEY = "synthetic";
    const before = calls;
    globalThis.fetch = async () => {
      calls++;
      if (status < 0) throw Error(secret);
      return new Response(secret, {status});
    };
    const result = await invokeSkill("beer_knowledge", {} as SkillContext);
    assert.equal(result.ok,false);
    if (result.ok) throw Error("unexpected success");
    assert.equal(result.error,code);
    assert.equal(calls-before,status ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(result),/private-test-failure|synthetic|https?:|API_KEY/);
  }
  ctx.deadlineAtMs = Date.now() - 1;
  const result = await invokeSkill("beer_knowledge", {} as SkillContext);
  assert.ok(!result.ok && result.error === "text_timeout");
});
