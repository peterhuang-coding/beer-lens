import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { groundMenuSupplements, readMenuSupplements } from "../lib/beer-agent/menu-supplements.ts";
import { attachBeerDossiers } from "../lib/beer-agent/dossier/build-dossier.ts";

test("Web SSE: menu evidence, focus and taste questions stay local and scoped", async t => {
  const snapshot = JSON.parse(await readFile("docs/test-results/2026-12-10-untappd-coverage/current-menu-candidates.json","utf8"));
  const entries = await readMenuSupplements();
  const candidates = attachBeerDossiers(groundMenuSupplements(snapshot.candidates, entries), entries);
  const cwd = process.cwd(), oldEnv = { ...process.env }, oldFetch = fetch;
  const dir = await mkdtemp(path.join(tmpdir(), "web-menu-test-"));
  t.after(async () => {
    process.chdir(cwd); globalThis.fetch = oldFetch; process.env = oldEnv;
    await rm(dir, { recursive:true, force:true });
  });
  process.chdir(dir);
  process.env.BEER_WEB_MENU_LOCAL_ONLY = "1";
  process.env.BEER_TEXT_PROVIDER = "coding-plan";
  delete process.env.CODING_PLAN_API_KEY;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_COMPOSE_REPLY;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error("unexpected external call"); };
  const { POST } = await import("../app/api/chat/route.ts");
  const { keywordRoute } = await import("../lib/harness/router-rules.ts");
  assert.equal(keywordRoute("想要口感清爽的")?.skill_id, "menu_recommend");
  assert.equal(keywordRoute("7号口感不错")?.skill_id, "tasting_feedback");
  assert.equal(keywordRoute("口感呢？")?.skill_id, "beer_knowledge");
  const { updateShortTermMemory, readShortTermMemory } = await import("../lib/beer-agent/memory/short-term.ts");
  const id = "11111111-1111-1111-1111-111111111111", userId = "web_"+id;
  const pick = { candidateId:candidates[0].candidateId, label:"sample" };
  await updateShortTermMemory({userId,conversationId:"one",turnId:"test",messages:[{role:"user",content:"预算90元"}],image:{dataUrl:"synthetic"}} as never,
    {candidates, traceId:"one", intentResult:{intent:"menu_recommend"}, reply:"test",
      picks:{topPick:pick,safePick:pick,explorePick:pick,avoidOrCaution:pick}} as never);
  async function ask(message:string,conversationId="one") {
    const response = await POST(new Request("http://localhost/api/chat", {method:"POST",
      headers:{cookie:"beer_lens_user="+id},body:JSON.stringify({message,conversationId})}));
    const sse = await response.text();
    assert.doesNotMatch(sse,/event: error|"skill_id":"tasting_feedback"/);
    const match = sse.match(/event: result\ndata: (.*)/);
    assert.ok(match, sse);
    return JSON.parse(match[1]).reply as string;
  }
  assert.match(await ask("8号是哪家酒厂的？几度？"),/RaR Brewing.*9\.1%/s);
  assert.match(await ask("99号几度？"),/没读到 #99/);
  const hops = await ask("这款用的什么酒花？");
  assert.match(hops,/Citra.*Nectaron/s);
  assert.doesNotMatch(hops,/菜单标注 ABV/);
  const rating = await ask("第八款评分多少？");
  assert.ok(rating.includes(String(candidates.find(c=>c.menuIndex===8)!.dossier!.rating!.value.score)));
  assert.match(rating,/2026-12-10/);
  assert.match(await ask("这款价格是多少？"),/110.*300/s);
  assert.match(await ask("7号好喝吗？什么口感？"),/Demoliri/i);
  assert.match(await ask("什么是 NEIPA?和普通 IPA 有什么区别?"),/NEIPA.*IPA/is);
  const memory = await readShortTermMemory("one",userId);
  assert.equal(memory?.lastMenu?.candidates.length,14);
  assert.deepEqual(memory?.currentConstraints,["maxPrice:90"]);
  assert.match(await ask("第14款评分多少？"),/版本|未核实|无法确认/);
  assert.doesNotMatch(await ask("第12款评分多少？"),/4\.28|4\.20/);
  assert.doesNotMatch(await ask("8号是哪家酒厂的？几度？","other"),/RaR|9\.1%/);
  assert.equal(calls,0);
});
