// What a scanned label or typed code means at the bench, when its listing had
// several in stock (api/_lib/units.js). Each sold one is a row of its own
// ("B-ANT-B692-2"), but the pot still wears the listing's label
// ("B-ANT-B692" / C154) — so that label means the sold one still to pack.
import { normalizeSku } from '../labels/boxCode.js';
import { findBySaleCode } from '../forsale/saleCode.js';
import { unitOf } from '../forsale/stock.js';

// → the SKU to go on with. rank(item): which of several to take first (higher
// wins) — the open box's, the one being wrapped; one still to pack always goes
// before a packed one.
export function scannedSku(items, raw, rank = () => 0) {
  const named = findBySaleCode(items, raw);
  const code = String(raw || '').trim().toUpperCase();
  const sku = normalizeSku(named?.sku || raw);
  if (!sku) return raw;
  const mine = (items || []).filter((i) => {
    if (i.deletedAt || i.status !== 'sold' || !i.shipmentBoxId) return false;
    const of = unitOf(i);
    return normalizeSku(i.sku) === sku || (!!of && (normalizeSku(of.sku) === sku || of.code === code));
  });
  if (!mine.some(unitOf)) return named?.sku || raw;
  const score = (i) => (i.packedAt ? 0 : 1000) + rank(i);
  return mine.reduce((best, i) => (score(i) > score(best) ? i : best)).sku;
}
