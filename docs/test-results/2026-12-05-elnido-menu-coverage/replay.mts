import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = "/Volumes/SanDisk2TB/beer-lens-feishu-harness";
const DIR = path.join(ROOT, "docs/test-results/2026-12-05-elnido-menu-coverage");

// Field transcription of the 2026-12-05 El Nido menu image. The image also
// contains a Wi-Fi password card, an IPA tasting package, and three
// non-alcohol cards; those are deliberately not turned into beer rows here.
const items = [
  { menuIndex: 1, beerName: "逐浪 rhythm seekers", brewery: "everywhere", style: "德式深色拉格 Dunkel", abv: 5.2, price: 85, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 2, beerName: "凌云 L'Aspiration", brewery: "Brasserie Du Bas", style: "波西米亚皮尔森 Bohemian Pilsner", abv: 5.3, price: 75, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 3, beerName: "本原皮尔森 Wills pils", brewery: "Wills", style: "德式皮尔森 German Pilsner", abv: 5.0, price: 75, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 4, beerName: "摸金校尉 Plunder Buddies", brewery: "RaR", style: "West Coast IPA", abv: 7.0, price: 65, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 5, beerName: "街区IPA IPA De Quartier", brewery: "Wills", style: "浑浊IPA Hazy IPA", abv: 6.0, price: 85, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 6, beerName: "战雾 Haze War", brewery: "Brasserie Du Bas", style: "美式IPA American IPA", abv: 6.0, price: 85, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 7, beerName: "崩#0037 Demolition#0037", brewery: "Messorem", style: "浑浊IPA Hazy IPA", abv: 7.0, price: 85, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 8, beerName: "随性一笔 Loose Strokes", brewery: "RaR", style: "Double Hazy IPA", abv: 8.0, price: 70, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 9, beerName: "星蚀 A Dark in the Light", brewery: "RADIANT", style: "Black IPA", abv: 7.1, price: 70, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 11, beerName: "烈日下的粉碎机 Sunsmasher 2026", brewery: "Holy Goat", style: "Wild Ale", abv: 5.8, price: 90, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 12, beerName: "尤尔朗姆 Yule Aged in Rum Barrels", brewery: "To Øl", style: "Imperial Stout", abv: 11.5, price: 110, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 13, beerName: "红酸荔枝 Love Lychee", brewery: "CORAL", style: "Fruited Sour Ale", abv: 2.5, price: 65, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 14, beerName: "幽灵草莓大爆炸 Ghost Berry Blast", brewery: "Long Live", style: "Fruited Sour Ale", abv: 6.0, price: 70, serving: "300ml", currency: "CNY", servingMode: "draught" },
  { menuIndex: 15, beerName: "带我飞 See Me Fly", brewery: "Drop Lab", style: "Pastry Sour Ale", abv: 5.8, price: 90, serving: "300ml", currency: "CNY", servingMode: "draught" },
];

process.chdir(ROOT);
const { runLocalMenuKnowledge } = await import(pathToFileURL(path.join(ROOT, "lib/beer-agent/provider.ts")).href);
const { recommendFromCandidates } = await import(pathToFileURL(path.join(ROOT, "lib/beer-agent/recommendation/decision.ts")).href);
const { extractConstraints } = await import(pathToFileURL(path.join(ROOT, "lib/beer-agent/recommendation/constraints.ts")).href);

const local = await runLocalMenuKnowledge(items, { queueKnowledgeGaps: false });
const coverageRows = local.candidates.map(c => ({
  menuIndex: c.menuIndex,
  displayName: c.displayName,
  brewery: c.brewery,
  identity: c.dossier?.identity?.identityStatus ?? null,
  rating: c.dossier?.rating?.value ?? null,
  hops: c.dossier?.hops?.value ?? null,
  untappdScore: c.untappdScore ?? null,
}));
const coverage = {
  evidenceLayer: "field transcription of the 2026-12-05 El Nido image; current production runLocalMenuKnowledge; zero model/network; queue writes disabled",
  rawImageStored: false,
  note: "Image contains a Wi-Fi password card; it was not stored or sent externally.",
  beerRows: coverageRows.length,
  confirmed: coverageRows.filter(r => r.identity === "confirmed").length,
  knownUnresolved: coverageRows.filter(r => r.menuIndex === 7).length,
  noRecord: coverageRows.filter(r => r.menuIndex !== 7 && r.identity !== "confirmed").length,
  dbHits: coverageRows.filter(r => r.untappdScore != null).length,
  nonAlcoholCards: ["山楂气泡水", "无醇西打", "热红酒"],
  packageOffer: "IPA 品鉴套餐（任选 4 款 IPA，200ml x4）",
  rows: coverageRows,
};
await writeFile(path.join(DIR, "coverage.json"), JSON.stringify(coverage, null, 2) + "\n");

const question = "这里最高性价比的是什么？";
const answer = recommendFromCandidates(local.candidates, null, extractConstraints(question), false, question);
await writeFile(path.join(DIR, "answer-highest-value.json"), JSON.stringify({
  evidenceLayer: "same production decision path; field-replayed menu; no model/network",
  question,
  constraints: extractConstraints(question),
  picks: answer.picks,
  reply: answer.reply,
}, null, 2) + "\n");

console.log(JSON.stringify({
  coverage: { beerRows: coverage.beerRows, confirmed: coverage.confirmed, knownUnresolved: coverage.knownUnresolved, noRecord: coverage.noRecord, dbHits: coverage.dbHits },
  question,
  picks: answer.picks,
  reply: answer.reply,
}, null, 2));
