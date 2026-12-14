/**
 * Offline coverage audit for a saved menu candidate snapshot.
 *
 * Reads the same fixed supplement files as production, applies the same
 * grounding/dossier builders and the origin-benchmark comparison, then prints
 * identity/rating/origin coverage. No network, no model, no database writes.
 *
 * Usage:
 *   node --import tsx scripts/audit-untappd-coverage.mts \
 *     --candidates docs/test-results/2026-12-10-untappd-coverage/current-menu-candidates.json \
 *     --out docs/test-results/2026-12-10-untappd-coverage/coverage.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BeerCandidate } from "../lib/beer-agent/types.ts";
import {
  groundMenuSupplements,
  readMenuSupplements,
} from "../lib/beer-agent/menu-supplements.ts";
import { attachBeerDossiers } from "../lib/beer-agent/dossier/build-dossier.ts";
import {
  buildOriginComparison,
  loadOriginEstimateData,
} from "../lib/beer-agent/recommendation/origin-price.ts";
import type { ScoredCandidate } from "../lib/beer-agent/recommendation/types.ts";

function arg(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? null : null;
}

const candidatesPath = arg("--candidates") ??
  path.join("docs", "test-results", "2026-12-10-untappd-coverage", "current-menu-candidates.json");
const outPath = arg("--out");
const originOutPath = arg("--origin-out");

const raw = JSON.parse(readFileSync(candidatesPath, "utf8")) as {
  candidates?: BeerCandidate[];
};
const input = Array.isArray(raw.candidates) ? raw.candidates : [];
if (input.length === 0) throw new Error(`no candidates in ${candidatesPath}`);

const entries = await readMenuSupplements();
const grounded = attachBeerDossiers(
  groundMenuSupplements(input, entries),
  entries,
);
const scored = grounded as unknown as ScoredCandidate[];

const origin = buildOriginComparison(
  scored,
  ["localDiscount:0.85", "cupDiscount:0.15"],
  "按酒厂来说，哪个最划算？这个酒吧有85折，杯子再15%",
  loadOriginEstimateData(),
);

const rows = grounded.map(candidate => {
  const dossier = candidate.dossier;
  const originRow = origin?.rows.find(row => row.candidate.candidateId === candidate.candidateId);
  return {
    candidateId: candidate.candidateId,
    menuIndex: candidate.menuIndex,
    displayName: candidate.displayName,
    brewery: candidate.brewery,
    style: candidate.style,
    abv: candidate.abv,
    identity: dossier?.identity.identityStatus ?? "unmatched",
    canonicalName: dossier?.identity.canonicalName ?? null,
    rating: dossier?.rating?.value ?? null,
    ratingUrl: dossier?.rating?.url ?? null,
    sensory: Boolean(dossier?.sensory),
    hops: Boolean(dossier?.hops),
    ingredients: Boolean(dossier?.ingredients),
    process: Boolean(dossier?.process),
    originCountry: originRow?.country ?? null,
    originTier: originRow?.tier ?? null,
    untappdMarker: originRow?.untappdIdentity ?? "unmatched",
  };
});

const summary = {
  beers: rows.length,
  untappdConfirmed: rows.filter(row => row.identity === "confirmed").length,
  untappdVersionUnresolved: rows.filter(row => row.identity === "version_unresolved").length,
  untappdBatchUnresolved: rows.filter(row => row.identity === "batch_unresolved").length,
  untappdUnmatched: rows.filter(row => row.identity === "unmatched").length,
  untappdRated: rows.filter(row => row.rating !== null).length,
  sensorySourced: rows.filter(row => row.sensory).length,
  hopsSourced: rows.filter(row => row.hops).length,
  ingredientsSourced: rows.filter(row => row.ingredients).length,
  processSourced: rows.filter(row => row.process).length,
  originMapped: rows.filter(row => row.originTier !== null).length,
  originActual: rows.filter(row => row.originTier === "actual").length,
  originActualProxy: rows.filter(row => row.originTier === "actual-tier-proxy").length,
  originEstimate: rows.filter(row => row.originTier === "estimate").length,
  originMissing: rows.filter(row => row.originTier === null).length,
};

const result = {
  evidenceLayer:
    "offline replay over sanitized 2026-12-08 menu candidates; reads fixed supplement files; zero model/network; queue disabled",
  candidatesPath,
  summary,
  originCoverage: origin?.coverage ?? null,
  rows,
};

const text = JSON.stringify(result, null, 2);
if (outPath) writeFileSync(outPath, `${text}\n`);
if (originOutPath && origin) {
  writeFileSync(originOutPath, `${JSON.stringify({
    skill: "menu_recommend",
    candidateCount: scored.length,
    picks: origin.picks,
    reply: origin.reply,
  }, null, 2)}\n`);
}
console.log(text);
