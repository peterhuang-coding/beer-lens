# Origin taproom benchmark data

`origin-taproom-estimates.json` is an **estimate layer**, not a market-quote
database. The reply must keep the `【原厂 taproom 估算】不是实际报价` label.

## Current coverage

- **Actual exact beer quotes**: 0.
- **Same-brewery actual taproom tier proxy**: 2 rows — RaR Brewing's Plunder
  Buddies and Broken Chaos. The current RaR The Labrartory BeerMenus PDF
  (updated 2026-12-07) has 8oz/16oz draft prices, but neither beer is listed
  on that tap list. The rows therefore use RaR's house/guest draft tier,
  not exact beer quotes.
- **Country/brewery estimates**: all other rows (US non-RaR, CA, UK, DK, AU,
  CN). The reply marks each row `[估算]`.
- **Missing mapping**: 0 for the current 2026-12-08 menu after `On drop → AU`;
  a row without a brewery→country mapping is explicitly listed as missing.
- FX: 2026-12-08, Frankfurter/ECB. The reply reports the FX age and warns
  after 14 days.

## Source checks already performed

- Untappd venue menus: Long Live (verified) lists 12oz/16oz serving forms but
  **no prices**; Holy Goat venue is unverified and has no current menu/prices.
- BeerMenus: RaR current taproom PDF only; Brasserie Du Bas place page is
  stale (2019), not used as a current quote.
- Direct brewery pages: Long Live/others do not publish taproom cup prices;
  Square/Toast pages are retail/preorder and a different form.
- Therefore the country values are labelled estimates, not quotes.

## Updating actual taproom prices

Only replace an estimate when you have:
1. the exact beer name + brewery + version/batch;
2. the same serving form and volume (draft 16oz/400ml/etc.);
3. a public URL, checked date and visible excerpt;
4. currency, tax/tip treatment.

Then add an `actualBreweries` entry (or a future per-beer override) and a
country/tier source, and update the reply fixture. Do not silently reuse a
nearby beer's price.

## FX refresh

```bash
npm run origin:fx -- --dry-run
npm run origin:fx
```

`origin:fx` only updates `fx.date/rates`; it never changes country/taproom
assumptions. Refresh before a user-facing comparison if the FX age exceeds
14 days.

## Local discount assumptions

- `localDefaults.memberDiscount = 0.85`
- `localDefaults.cupDiscount = 0.15`
- Applied only when the request states the bar/member/cup context; the header
  shows the exact multiplier (`0.7225`).
- The menu card says “外卖85折”; if the member discount is takeout-only,
  in-store prices must be recomputed at full price.
