/**
 * Refresh only the dated FX snapshot used by origin-price estimates.
 * Usage: npm run origin:fx -- --dry-run
 *        npm run origin:fx
 *
 * It never changes country/taproom price assumptions; those require a new
 * sourced taproom entry and must be reviewed separately.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const FILE = path.join(process.cwd(), "data", "prices", "origin-taproom-estimates.json");
const DRY_RUN = process.argv.includes("--dry-run");
const CURRENCIES = ["USD", "CAD", "DKK", "AUD", "GBP"];

const data = JSON.parse(await readFile(FILE, "utf8"));
const rates: Record<string, number> = { CNY: 1 };
let date = "";

for (const currency of CURRENCIES) {
  const response = await fetch(`https://api.frankfurter.app/latest?from=${currency}&to=CNY`);
  if (!response.ok) throw new Error(`Frankfurter ${currency}/CNY HTTP ${response.status}`);
  const payload = await response.json() as { date?: string; rates?: Record<string, number> };
  const rate = payload.rates?.CNY;
  if (typeof rate !== "number" || rate <= 0) throw new Error(`No ${currency}/CNY rate`);
  rates[currency] = rate;
  if (!date && payload.date) date = payload.date;
}

if (!date) throw new Error("Frankfurter returned no date");
const next = {
  ...data,
  fx: { date, source: "Frankfurter/ECB", rates },
};

console.log(JSON.stringify({ dryRun: DRY_RUN, file: FILE, fx: next.fx }, null, 2));
if (!DRY_RUN) await writeFile(FILE, JSON.stringify(next, null, 2) + "\n");
