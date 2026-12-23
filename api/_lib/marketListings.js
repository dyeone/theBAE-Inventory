// Check a market catalog sent by a browser before it is saved
// (settings.js action market-save). The shape is fixed by
// src/market/pwbMarket.js compactProduct:
//   [title, handle, lowPrice, highPrice, available(0|1)]
// Bad rows are dropped, not trusted; an empty or oversized list is refused.

export const MARKET_MAX_LISTINGS = 20000;

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const cents = (v) => Math.round(v * 100) / 100;

export function cleanMarketListings(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    const e = new Error('listings (non-empty array) required'); e.status = 400; throw e;
  }
  if (raw.length > MARKET_MAX_LISTINGS) {
    const e = new Error(`Too many listings (${raw.length})`); e.status = 400; throw e;
  }
  const out = [];
  for (const l of raw) {
    if (!Array.isArray(l) || l.length !== 5) continue;
    const title = text(l[0], 200);
    const handle = text(l[1], 200);
    const lo = Number(l[2]);
    const hi = Number(l[3]);
    if (!title || !/^[a-z0-9][a-z0-9-]*$/i.test(handle)) continue;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || hi < lo || hi > 100000) continue;
    out.push([title, handle, cents(lo), cents(hi), l[4] ? 1 : 0]);
  }
  if (!out.length) { const e = new Error('No usable listings'); e.status = 400; throw e; }
  return out;
}
