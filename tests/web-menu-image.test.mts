import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { parseTapBoard, readLocalTapBoard } from "../lib/beer-agent/local-tap-board.ts";
import { runWebMenuImage } from "../lib/harness/web-image-budget.ts";

function card(n, price="¥65", abv="5.0") {
  const lines = [
    {x:.06,y:.1,text:String(n)}, {x:.2,y:.1,text:"ABV:"+abv+"% 425ml "+price},
    {x:.06,y:.70,text:"Example "+n}, {x:.06,y:.86,text:"DDH Hazy Pale Ale"},
    {x:.65,y:.88,text:"Sample | US"},
  ];
  return [lines, structuredClone(lines), structuredClone(lines)];
}

test("local OCR preserves printed gaps, ignores blanks and does not invent prices", () => {
  const clean = [card(8), [[],[],[]], card(4), card(1)];
  const rows = parseTapBoard(clean);
  assert.deepEqual(rows.map(row=>row.menuIndex), [1,4,8]);
  assert.equal(rows[0].serving, "425ml");
  assert.equal(rows[0].brewery,"Sample");
  assert.equal(rows[0].style,"DDH Hazy Pale Ale");
  assert.equal(rows[0].price,65);
  assert.deepEqual(parseTapBoard([card(1),card(2)]), []);
  assert.deepEqual(parseTapBoard([...clean,card(4)]), []);
  for (const bad of [card(3,"65"),card(3,"$65"),card(3,"¥0"),card(3,"¥65","50")]) {
    assert.deepEqual(parseTapBoard([card(1),card(2),bad]),[]);
  }
});
test("conflicting unconfirmed readings cannot win on a single OCR pass", () => {
  const noisy = card(2);
  noisy[1][1].text="ABV:5% 425ml ¥100";
  noisy[2][1].text="ABV:5% 425ml ¥105";
  assert.deepEqual(parseTapBoard([card(1),noisy,card(3)]),[]);
  noisy[2][1].text="ABV:5% 425ml ¥100";
  assert.equal(parseTapBoard([card(1),noisy,card(3)])[1].price,100);
});

test("expired budget starts no work and never exposes provider details", async () => {
  let calls=0;
  const result=await runWebMenuImage({}, Date.now()-61_000, new AbortController().signal, async()=>{calls++;throw Error("private");});
  assert.equal(calls,0);
  assert.equal(result.error,'image_timeout');
  assert.match(result.message,/酒名、价格和容量/);
});
test("a stalled skill cannot keep the response open or publish late progress", async () => {
  const parent=new AbortController();
  let events=0, scope;
  const response=runWebMenuImage({onProgress:()=>events++},Date.now(),parent.signal,ctx=>{
    scope=ctx;
    return new Promise(()=>{});
  });
  parent.abort();
  assert.equal((await response).error,"image_timeout");
  assert.equal(scope.signal.aborted,true);
  scope.onProgress({type:"stage_done"});
  assert.equal(events,0);
});
test("local tap board reads the actual public fixture without network", {
  skip:process.platform!=="darwin" || !existsSync(".beer-data/bin/menu-vision")
}, async () => {
  const image=readFileSync("public/images/tap-list.jpg");
  const rows=await readLocalTapBoard("data:image/jpeg;base64,"+image.toString("base64"));
  assert.ok(rows.length>=14);
  assert.ok(rows.every(row=>row.menuIndex!==5));
  const byTap=n=>rows.find(row=>row.menuIndex===n);
  assert.equal(byTap(3)?.price,85);
  assert.equal(byTap(3)?.serving,'425ml');
  assert.match(byTap(4)?.style,/Pale Ale/i);
  assert.equal(byTap(7)?.abv,4.8);
  assert.equal(byTap(18)?.abv,11.5);
});

import { recommendFromCandidates } from "../lib/beer-agent/recommendation/decision.ts";
import { selectVisibleCards } from "../app/chat/_components/visible-cards.ts";

test("Web keeps the menu but changes visible picks, budget gaps and explicit detail together", () => {
  const beer = (n, name, style, price, volumeMl, abv, currency="CNY") => ({
    menuIndex:n, candidateId:"tap"+n, displayName:name, brewery:"Example", style,
    price, currency, volumeMl, abv, riskFlags:[], evidence:[], hops:[], confidence:.8,
  });
  const rows = [
    beer(1,"Bold","Triple IPA",130,300,10), beer(3,"Dry","West Coast IPA",85,425,7.2),
    beer(4,"Cloud","DDH Hazy Pale Ale",70,425,5.8), beer(6,"Soft","Hazy IPA",90,300,7),
    beer(7,"Light","Kölsch",55,425,4.8), beer(9,"Foreign","Kölsch",2,500,4,"USD"),
  ];
  const select = (constraints, text, initialMenu=false) =>
    recommendFromCandidates(rows,null,constraints,false,text,{compact:true,web:true,initialMenu});
  const first=select([],"看看这张图");
  assert.equal(first.picks.topPick.candidateId,"tap7");
  assert.match(first.reply,/清爽/);
  assert.ok(first.reply.length<450);
  const capped=select(["IPA","maxPrice:80"],"只喝 IPA，80 元以内");
  assert.match(capped.reply,/超预算5元.*#3 Dry/);
  assert.equal(selectVisibleCards(capped.candidates,capped.picks).recommended.length,0);
  const relaxed=select(["IPA","maxPrice:90"],"只喝 IPA，哪款最划算？");
  assert.deepEqual(selectVisibleCards(relaxed.candidates,relaxed.picks).recommendedIds,["tap3","tap6"]);
  assert.equal(relaxed.candidates.length,6);
  assert.match(select([],"逐款介绍",true).reply,/整单解读（共 6 款/);
});
