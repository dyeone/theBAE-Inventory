// The price a plant shows in Build Lineup, and is saved with (bae-gin).
// Operator, 2026-12-29: "Gino's price, or Careme's price, then
// plantswithoutborders's price".
//
//  1. The consultants' price: the species' List price. Gino and Careme type it
//     in the same field and the species doesn't say who did, so it's one price.
//  2. A price somebody already gave the plant itself. Market prices are
//     wholesale tissue culture; they must not replace a grown plant's $200.
//  3. Plants Without Borders: the middle of its range in whole dollars — the
//     closest of low / middle / high to what the consultants set themselves.
//
//  4. Nobody has one: $0.60 (operator, 2026-12-29: "if no price then put
//     0.6"). Shown and exported, never saved on the plant — a real price
//     that comes later must not look like it was already set.
//
// A plant already in this lineup keeps the price it has: it was changed after
// it joined.
const money = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };

const NO_PRICE = { 'bae-gin': 0.6 };
export const noPrice = (brandId) => NO_PRICE[brandId] || 0;

export const marketPrice = (m) => (m ? Math.max(1, Math.round((m.lo + m.hi) / 2)) : 0);

// Gives { price, from: 'recommended' | 'own' | 'market' | null }; from null =
// nobody has a price for it. recommended: the species' List price. market: lookupMarket's answer.
export function lineupPrice(item, { recommended, market, inLineup = false } = {}) {
  const own = money(item?.listingPrice);
  const rec = money(recommended);
  if (rec && (!own || own === rec || !inLineup)) return { price: rec, from: 'recommended' };
  if (own) return { price: own, from: 'own' };
  const pwb = marketPrice(market);
  return pwb ? { price: pwb, from: 'market' } : { price: noPrice(item?.brandId), from: null };
}

// Save Lineup's changes laid over the plants. Every field goes in — the join
// time too (stagedAt): without it a new plant lands in the middle of the
// lineup instead of at the end (lineupOrder.js).
export function applyLineup(items, updates) {
  const byId = new Map(updates.map((u) => [u.id, u]));
  return items.map((i) => (byId.has(i.id) ? { ...i, ...byId.get(i.id) } : i));
}
