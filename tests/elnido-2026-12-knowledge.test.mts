import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  groundMenuSupplements,
  readMenuSupplements,
} from "../lib/beer-agent/menu-supplements.ts";
import { attachBeerDossiers } from "../lib/beer-agent/dossier/build-dossier.ts";

const snapshot = JSON.parse(
  readFileSync("docs/test-results/2026-12-10-untappd-coverage/current-menu-candidates.json", "utf8"),
) as { candidates: any[] };

test("the 2026-12 supplement keeps only sourced Untappd facts", () => {
  const doc = JSON.parse(readFileSync("data/menus/elnido-2026-12.json", "utf8"));
  assert.equal(doc.entries.length, 12);
  for (const entry of doc.entries) {
    assert.ok(entry.sources.length >= 1);
    assert.ok(entry.sources.every((source: any) => /^https:\/\//.test(source.url)));
  }
  const broken = doc.entries.find((entry: any) => entry.id === "elnido-2026-12-08");
  assert.ok(broken.sourced_facts.sensory.values.some((value: string) => value.includes("青柠棉花糖")));
  assert.ok(broken.sourced_facts.hops.values.includes("Citra"));
  const dark = doc.entries.find((entry: any) => entry.id === "elnido-2026-12-09");
  assert.equal(dark.sourced_facts.reputation.values[0].kind, "award");
  assert.equal(dark.sourced_facts.reputation.values[0].text, "2024 GABF Bronze Medal Winner");
});

test("grounded dossiers expose sensory, hops, process, and award claims for the current menu", async () => {
  const entries = await readMenuSupplements();
  const grounded = attachBeerDossiers(
    groundMenuSupplements(snapshot.candidates, entries),
    entries,
  );
  const byIndex = new Map(grounded.map(candidate => [candidate.menuIndex, candidate]));

  const broken = byIndex.get(8)!;
  assert.equal(broken.dossier?.identity.identityStatus, "confirmed");
  assert.ok(broken.dossier?.sensory);
  assert.ok(broken.dossier?.hops?.value.includes("Freestyle Nectaron"));
  assert.ok(broken.dossier?.process?.value.some(value => value.includes("Shred Beer")));
  assert.equal(broken.untappdScore, 4.46);
  assert.equal(broken.untappdRatingCount, 393);
  assert.ok(!broken.riskFlags.includes("公开补充资料不含可用评分，继承的旧评分/ID/链接已清除"));
  assert.ok(!broken.riskFlags.includes("无评分数据"));

  const dark = byIndex.get(9)!;
  assert.ok(dark.dossier?.sensory?.value.some(value => value.includes("烘焙巧克力")));
  assert.equal(dark.dossier?.brewery.reputation[0]?.value.kind, "award");

  const tropicalia = byIndex.get(3)!;
  assert.ok(tropicalia.dossier?.sensory?.value.some(value => value.includes("香气明亮")));

  const beam = byIndex.get(15)!;
  assert.ok(beam.dossier?.process?.value.some(value => value.includes("Azvex")));

  const confirmed = grounded.filter(candidate => candidate.dossier?.identity.identityStatus === "confirmed");
  assert.equal(confirmed.length, 11);
  assert.equal(grounded.filter(candidate => candidate.dossier?.sensory).length, 6);
  assert.equal(grounded.filter(candidate => candidate.dossier?.hops).length, 5);
});
