import type { Pref, Turn } from "./contract.ts";

/** A patch distinguishes an omitted condition from a deliberate reset. */
export function nextPref(prior: Pref, change: Turn): Pref {
  const next = { ...prior };
  if (change.budget === null) delete next.budget;
  else if (change.budget !== undefined) next.budget = change.budget;
  for (const k of ["ipa", "soft", "crisp"] as const) {
    if (change[k]) next[k] = true;
    else if (change[k] === false) delete next[k];
  }
  return next;
}

// Only claim the numbered, pipe-delimited Chinese price format. Never build a
// new menu out of search terms, style words or partial rows from a question.
export function parseBoard(message: string) {
  const lines = message
    .trim()
    .split(/\r?\n/)
    .filter((s) => s.trim());
  if (!lines.length || lines.length > 200) return null;
  const result = [];
  const seen = new Set<number>();
  for (const rawText of lines) {
    const match = rawText
      .trim()
      .match(
        /^#?(\d{1,4})[.、)]\s*([^|]+)\|([^|]*)\|([^|]+?)\s+(?:(\d+(?:\.\d+)?)%\s+)?(\d+)\s*ml\s*[￥¥](\d+(?:\.\d+)?)$/i,
      );
    if (!match) return null;
    const [, id, name, brewery, style, abv, ml, price] = match;
    const menuIndex = Number(id);
    if (
      !name.trim() ||
      !style.trim() ||
      !menuIndex ||
      seen.has(menuIndex) ||
      !(+ml > 0 && +ml <= 100000 && +price > 0 && +price <= 100000) ||
      Number(abv || 0) > 100
    )
      return null;
    seen.add(menuIndex);
    result.push({
      menuIndex,
      beerName: name.trim(),
      brewery: brewery.trim(),
      style: style.trim(),
      abv: Number(abv || 0),
      ibu: null,
      price: +price,
      volumeMl: +ml,
      serving: ml + "ml",
      rawText,
      confidence: 1,
    });
  }
  return result;
}
