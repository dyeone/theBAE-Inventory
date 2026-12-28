// Each consignment seller's sales for the Financial tab: what their plants
// sold for, the commission we keep, their share, and what's still in stock.
// Same commission rule as the per-event settlement (sellerSettlement.js), and
// the same money rule as the rest of this tab: sale price minus refunds. There
// is no record of payouts, so "their share" says nothing about what's been paid.
import { SOLD_STATUSES, effectiveRevenue, inRange } from './financialHelpers.js';
import { effectivePct } from '../sales/sellerSettlement.js';

const IN_STOCK = new Set(['available', 'listed', 'acclimated']);
const hasPct = (v) => Number.isFinite(parseFloat(v));

// One group per seller, best-selling first; sellers with nothing sold in the
// range are kept. `left` is stock right now, whatever the range.
//   lines   — the plants sold (or refunded) in the range, newest first
//   noPrice — sold plants with no sale price recorded: in `sold`, $0 in the money
//   noPct   — sold plants whose commission was never set: we keep 0% of those
export function consignmentBySeller(items, sellers, range) {
  const groups = new Map();
  const group = (id, seller) => {
    if (!groups.has(id)) {
      groups.set(id, {
        seller: seller || { id, name: '(unknown seller)', code: '' },
        sold: 0, gross: 0, ours: 0, theirs: 0, left: 0, refunded: 0, noPrice: 0, noPct: 0, pcts: [], lines: [],
      });
    }
    return groups.get(id);
  };
  const byId = new Map((sellers || []).map((s) => [s.id, s]));
  for (const s of byId.values()) group(s.id, s);

  for (const it of items || []) {
    if (!it.sellerId || it.deletedAt) continue;
    const g = group(it.sellerId, byId.get(it.sellerId));
    if (IN_STOCK.has(it.status)) { g.left += 1; continue; }
    const refunded = it.status === 'refunded';
    if ((!refunded && !SOLD_STATUSES.has(it.status)) || !inRange(it, range)) continue;
    const pct = effectivePct(it, g.seller);
    const pctSet = hasPct(it.commissionPct) || hasPct(g.seller.defaultCommissionPct);
    const giveaway = it.lotKind === 'giveaway';
    const price = refunded || giveaway ? 0 : effectiveRevenue(it);
    const noPrice = !refunded && !giveaway && !(parseFloat(it.salePrice) > 0);
    const ours = price * pct / 100;
    if (refunded) g.refunded += 1;
    else {
      g.sold += 1;
      if (noPrice) g.noPrice += 1;
      if (!pctSet) g.noPct += 1;
      if (!g.pcts.includes(pct)) g.pcts.push(pct);
    }
    g.gross += price;
    g.ours += ours;
    g.theirs += price - ours;
    g.lines.push({ item: it, pct, pctSet, price, ours, theirs: price - ours, noPrice, refunded, giveaway });
  }
  const at = (l) => (l.item.soldAt ? new Date(l.item.soldAt).getTime() : 0);
  const out = [...groups.values()];
  for (const g of out) { g.lines.sort((a, b) => at(b) - at(a)); g.pcts.sort((a, b) => a - b); }
  return out.sort((a, b) => b.gross - a.gross || b.sold - a.sold || String(a.seller.name).localeCompare(String(b.seller.name)));
}

export function consignmentTotals(groups) {
  const t = { sold: 0, gross: 0, ours: 0, theirs: 0, left: 0, refunded: 0, noPrice: 0, noPct: 0 };
  for (const g of groups) for (const k of Object.keys(t)) t[k] += g[k];
  return t;
}

// "15%", "15–30%" when plants were taken in at different rates, null = never set.
export function pctLabel({ pcts, seller, sold, noPct }) {
  if (sold ? noPct === sold : !hasPct(seller.defaultCommissionPct)) return null;
  const list = pcts.length ? pcts : [parseFloat(seller.defaultCommissionPct)];
  return list.length > 1 ? `${list[0]}–${list[list.length - 1]}%` : `${list[0]}%`;
}
