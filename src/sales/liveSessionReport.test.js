import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSessionReport, resultText, sessionReportCsv, liveSaleName, localYmd } from './liveSessionReport.js';

const T0 = '2026-12-23T19:00:00.000Z';
const at = (min) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const scan = (id, min, itemId, extra = {}) => ({ id, at: at(min), sku: `G-ALO-${itemId}`, itemId, name: `Plant ${itemId}`, mode: 'auction', price: 10, state: 'live', ...extra });

const session = {
  startedAt: T0,
  endedAt: at(120),
  scans: [
    scan('a', 5, 'i1'),
    scan('b', 20, 'i2', { mode: 'buy_now', price: 25 }),
    scan('c', 40, 'i3', { state: 'failed', error: 'Phone disconnected' }),
    scan('d', 50, 'i1', { price: 12 }),          // re-listed
    scan('e', 70, 'i4', { mode: 'give_away', price: 8 }),
    scan('f', 90, 'i5', { forced: true }),        // pushed although already sold
  ],
};

test('one row per plant, results from what the plants sold for', () => {
  const items = [
    { id: 'i1', status: 'sold', salePrice: '18', soldAt: '2026-12-23', buyerUsername: 'fern_fan' },
    { id: 'i2', status: 'available' },
    { id: 'i3', status: 'available' },
    { id: 'i4', status: 'sold', salePrice: '0', soldAt: '2026-12-23' },
    { id: 'i5', status: 'shipped', salePrice: '30', soldAt: '2026-12-10' },
  ];
  const r = computeSessionReport(session, items);
  assert.equal(r.plants, 5);
  assert.equal(r.listedPlants, 4);
  assert.equal(r.listings, 6);
  assert.deepEqual(r.byMode, { auction: 4, buy_now: 1, give_away: 1 });
  assert.deepEqual(r.rows.map(x => `${x.itemId}:${x.result}`), ['i1:sold', 'i2:unsold', 'i3:failed', 'i4:sold', 'i5:already_sold']);
  const i1 = r.rows[0];
  assert.equal(i1.listings, 2);
  assert.equal(i1.price, 12);
  assert.equal(i1.salePrice, 18);
  assert.equal(i1.buyer, 'fern_fan');
  assert.equal(r.soldCount, 2);
  assert.equal(r.gross, 18);
  assert.equal(r.avgPrice, 18);             // the $0 giveaway isn't averaged
  assert.equal(r.sellThrough, 2 / 3);       // failed + already-sold plants don't count
  assert.equal(r.failedListings, 1);
  assert.equal(r.durationMs, 120 * 60_000);
  assert.equal(r.listingsPerHour, 3);
  assert.equal(r.salesRecorded, true);
  assert.equal(resultText(r.rows.find(x => x.itemId === 'i4'), true), 'Given away');
  assert.equal(resultText(i1, true), 'Sold');
  assert.equal(r.buckets.length, 8);
  assert.equal(r.buckets.reduce((a, b) => a + b.count, 0), 6);
});

test('a plant sold at a later live is not this live\'s sale', () => {
  const r = computeSessionReport(session, [{ id: 'i2', status: 'sold', salePrice: '40', soldAt: '2026-12-27T20:00:00Z' }]);
  assert.equal(r.rows.find(x => x.itemId === 'i2').result, 'unsold');
});

test('before Validate Sales nothing reads as "not sold"', () => {
  const r = computeSessionReport(session, [{ id: 'i2', status: 'available' }]);
  assert.equal(r.salesRecorded, false);
  assert.equal(resultText(r.rows.find(x => x.itemId === 'i2'), r.salesRecorded), 'No sale recorded yet');
});

test('a live still running ends at its latest activity', () => {
  const running = { startedAt: T0, lastActivityAt: at(30), scans: [scan('a', 10, 'i1', { state: 'queued' })] };
  const r = computeSessionReport(running, []);
  assert.equal(r.ended, false);
  assert.equal(r.durationMs, 30 * 60_000);
  assert.equal(r.rows[0].result, 'pending');
  assert.equal(r.pendingListings, 1);
});

test('empty live', () => {
  const r = computeSessionReport({ startedAt: T0, endedAt: at(3), scans: [] }, []);
  assert.equal(r.plants, 0);
  assert.equal(r.sellThrough, null);
  assert.equal(r.buckets.length, 1);
});

test('CSV has a row per plant and hides buyers when asked', () => {
  const r = computeSessionReport(session, [{ id: 'i1', status: 'sold', salePrice: '18', soldAt: '2026-12-23', buyerUsername: 'fern_fan' }]);
  const withBuyers = sessionReportCsv(r).trim().split('\n');
  assert.equal(withBuyers.length, 6);
  assert.match(withBuyers[0], /,Buyer$/);
  assert.match(withBuyers[1], /G-ALO-i1,Plant i1,,Auction,12,2,Sold,18,@fern_fan$/);
  const noBuyers = sessionReportCsv(r, { showBuyers: false });
  assert.doesNotMatch(noBuyers, /fern_fan|Buyer/);
});

test('sale name and local date', () => {
  const d = new Date(2026, 11, 23, 14, 5);
  assert.equal(liveSaleName(d), 'Live Wed Dec 23, 2:05 PM');
  assert.equal(localYmd(d), '2026-12-23');
});
