import { execFile } from 'node:child_process';
import path from 'node:path';
import type { ExtractedItem } from './multi-stage-pipeline.ts';

// A narrow fast path for bilingual draft boards. Do not infer a tap number
// from its position or classify arbitrary photos as menus.
type Line = { x: number; y: number; text: string };
type Card = Line[][];
type Row = Pick<ExtractedItem,'menuIndex'|'beerName'|'brewery'|'style'|'abv'|'price'|'currency'|'serving'|'rawText'|'confidence'>;

function agreed(values: number[], minimum = 2) {
  const usable = values.filter(Number.isFinite);
  const winners = [...new Set(usable)].filter(v => usable.filter(n => n === v).length >= minimum);
  return winners.length === 1 ? winners[0] : undefined;
}

function parseCard(card: Card): Row | null {
  const reads = card.map(lines => lines.map(l => ({ ...l, text: l.text.normalize('NFKC').trim() })));
  const headers = reads.map(lines => lines.filter(l => l.y < .3).sort((a,b) => a.x-b.x));
  const indices = headers.map(lines => lines.filter(l => l.x < .15 && /^\d{1,3}$/.test(l.text)).map(l => l.text).join(''));
  const menuIndex = agreed(indices.filter(Boolean).map(Number));
  if (!menuIndex || menuIndex > 999) return null;
  const metadata = headers.map(lines => lines.map(l => l.text).join(' '));
  const field = (regex: RegExp) => agreed(metadata.map(v => Number(v.match(regex)?.[1])));
  const ml = field(/(\d{2,4})\s*ml\b/i);
  const abv = field(/ABV[:.\s]*([\d.]+)\s*%/i);
  // Require an actual yuan mark, plus a second matching amount in the
  // price position. Never promote a stray digit, or a mixed currency.
  const amounts = metadata.map(v => Number(v.match(/(?:ml\s*|\s+)[¥·*×]\s*(\d+(?:\.\d+)?)$/i)?.[1]));
  const price = agreed(amounts);
  if (!ml || ml > 3000 || !abv || abv > 30 || !price || price > 9999 ||
      metadata.some(v => /[$€£]|USD|JPY|HKD/i.test(v)) ||
      !metadata.some(v => Number(v.match(/¥\s*(\d+(?:\.\d+)?)$/)?.[1]) === price)) return null;

  const [english] = reads;
  if (!english) return null;
  const labels = english.filter(l => l.x < .28 && l.y > .59 && /[a-zÀ-ž]{2}/i.test(l.text)).sort((a,b) => b.y-a.y);
  const style = labels[0]?.text;
  const beerName = labels[1]?.text;
  if (!beerName || !style || !/ale|ipa|lager|saison|kölsch|kolsch|bier|stout|porter|sour|gose|pils|lambic|wit|weisse/i.test(style)) return null;
  const brewery = reads.map(lines => lines.find(l => l.x > .42 && l.y > .72 && /[|/]\s*[a-z]{2,3}$/i.test(l.text))?.text)
    .find(Boolean)?.replace(/\s*[|/]\s*[a-z]{2,3}$/i,'').trim() ?? '';
  const serving = ml + 'ml';
  return { menuIndex, beerName, brewery, style, abv, serving, price, currency:'CNY',
    rawText: '#' + menuIndex + ' ' + beerName + ' ' + style + ' ' + brewery + ' ' + abv + '% ' + serving + ' ¥' + price,
    confidence: .8 };
}

export function parseTapBoard(cards: Card[]) {
  const occupied = cards.filter(card => card.some(lines => lines.some(l => /abv|\d+\s*ml/i.test(l.text))));
  const rows = occupied.map(parseCard).filter((v): v is Row => v !== null);
  if (rows.length < 3 || rows.length < occupied.length * .8 ||
      new Set(rows.map(r => r.menuIndex)).size !== rows.length) return [];
  return rows.sort((a,b) => a.menuIndex-b.menuIndex);
}

export async function readLocalTapBoard(dataUrl: string, signal?: AbortSignal): Promise<Row[]> {
  if (process.platform !== 'darwin' || signal?.aborted || dataUrl.length > 8*1024*1024 ||
      !/^data:image\/(jpeg|png|webp);base64,/i.test(dataUrl)) return [];
  const image = Buffer.from(dataUrl.slice(dataUrl.indexOf(',')+1), 'base64');
  // Optional helper, built explicitly on the host. No shell, temporary
  // photos, API keys or third-party services involved.
  return new Promise(resolve => {
    const child = execFile(path.join(process.cwd(), '.beer-data/bin/menu-vision'), [], {
      env: { PATH: '/usr/bin:/bin', NODE_ENV: process.env.NODE_ENV }, encoding:'utf8', signal, timeout: 12_000,
      maxBuffer: 512*1024, killSignal: 'SIGKILL',
    }, (error, output) => {
      if (error || signal?.aborted) return resolve([]);
      try { resolve(parseTapBoard(JSON.parse(output))); } catch { resolve([]); }
    });
    child.stdin?.on('error', () => {}).end(image);
  });
}
