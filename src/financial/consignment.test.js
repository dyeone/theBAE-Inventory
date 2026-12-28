import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consignmentBySeller, consignmentTotals, pctLabel } from './consignment.js';

const ALL = { id: 'all' };
const sellers = [
  { id: 'a', name: 'Ann', code: 'AN', defaultCommissionPct: 25 },
  { id: 'b', name: 'Bo', code: 'BO', defaultCommissionPct: null },
  { id: 'c', name: 'Cy', code: 'CY', defaultCommissionPct: 30 },
];
let n = 0;
const it = (sellerId, status, more = {}) => ({ id: `i${++n}`, sellerId, status, commissionPct: 15, salePrice: 100, soldAt: '2026-12-10T12:00:00Z', lotKind: 'sale', ...more });

test('sold, our commission, their share and stock, per seller', () => {
  const [a, b, c] = consignmentBySeller([
    it('a', 'sold'), it('a', 'shipped', { salePrice: '50' }), it('a', 'available'), it('a', 'listed'), it('a', 'acclimated'),
    it('a', 'shipped', { deletedAt: 'x' }), it(null, 'sold'),
    it('b', 'delivered', { commissionPct: null, salePrice: 80 }),
  ], sellers, ALL);
  assert.deepEqual([a.seller.id, a.sold, a.gross, a.ours, a.theirs, a.left], ['a', 2, 150, 22.5, 127.5, 3]);
  // Never given a commission: we keep nothing, and it's flagged.
  assert.deepEqual([b.seller.id, b.gross, b.ours, b.theirs, b.noPct], ['b', 80, 0, 80, 1]);
  assert.deepEqual([c.seller.id, c.sold, c.left], ['c', 0, 0]);
  assert.deepEqual([a, b, c].map(pctLabel), ['15%', null, '30%']);
  const t = consignmentTotals([a, b, c]);
  assert.deepEqual([t.sold, t.gross, t.ours, t.theirs, t.left], [3, 230, 22.5, 207.5, 3]);
});

test('refunds come off, a missing price is flagged and counts as $0', () => {
  const [a] = consignmentBySeller([
    it('a', 'refunded', { refundedAmount: 100 }),
    it('a', 'shipped', { refundedAmount: 40, commissionPct: null }),   // seller's own 25%
    it('a', 'shipped', { salePrice: null, listingPrice: 95 }),
    it('a', 'shipped', { salePrice: 0, lotKind: 'giveaway' }),
  ], sellers, ALL);
  assert.deepEqual([a.sold, a.refunded, a.noPrice, a.gross, a.ours, a.theirs], [3, 1, 1, 60, 15, 45]);
  assert.equal(pctLabel(a), '15–25%');
});

test('the date range picks sales, not stock; an unknown seller still shows', () => {
  const range = { id: 'custom', custom: true, from: '2026-12-01', to: '2026-12-31' };
  const g = consignmentBySeller([it('a', 'sold', { soldAt: '2026-11-01T12:00:00Z' }), it('a', 'sold'), it('a', 'available'), it('gone', 'sold')], sellers, range);
  const a = g.find((x) => x.seller.id === 'a');
  assert.deepEqual([a.sold, a.left, a.lines.length], [1, 1, 1]);
  assert.equal(g.find((x) => x.seller.id === 'gone').seller.name, '(unknown seller)');
});
