// A listing with several in stock, on the client side: Validate Sales, the
// packer's scan, the quantity boxes, what the card says.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planValidation, summarizePlan } from './validatePlan.js';
import { scannedSku } from '../packing/unitScan.js';
import { listingText } from '../packing/listingNumber.js';
import { findDupeLots } from '../packing/dupeLots.js';
import { bulkChanges, draftOf } from '../forsale/bulkEdit.js';
import { readStock, savedRow } from '../forsale/stock.js';
import { shopifyBadge, facebookPost } from '../forsale/pools.js';
import { isUp, seenOf } from '../forsale/publish.js';

const listing = (over = {}) => ({
  id: 'L', sku: 'B-ANT-B692', saleCode: 'C154', name: 'Mind Flayer set', status: 'available', quantity: 3,
  listingPrice: 190, createdAt: '2026-12-01T00:00:00Z', shipmentBoxId: null, ...over,
});
const unit = (n, over = {}) => ({
  id: `U${n}`, sku: `B-ANT-B692-${n}`, name: 'Mind Flayer set', status: 'sold', quantity: 1, createdAt: '2026-12-01T00:00:00Z',
  shipmentBoxId: 'up1|a', packedAt: null, orderId: null, listingDetails: { unitOf: { id: 'L', sku: 'B-ANT-B692', code: 'C154' } }, ...over,
});
const line = (n, over = {}) => ({ rowKey: `r${n}`, orderNumber: `90${n}`, orderDate: '2026-12-30T00:00:00Z', sku: 'B-ANT-B692', title: 'Mind Flayer set', quantity: 1, price: 190, ...over });
const box = (n, items) => ({ id: `up${n}|b${n}`, recipientName: `Buyer ${n}`, username: `buyer${n}`, street1: `${n} Test St`, city: 'Test', state: 'CA', zip: '90000', items });
const kinds = (resolved) => resolved.flatMap((b) => b.items.map((i) => i.plan.kind));

test('each buyer of one listing gets one, and only past the stock is it a double sale', () => {
  const plan = planValidation([1, 2, 3, 4].map((n) => box(n, [line(n)])), [listing()]);
  assert.deepEqual(kinds(plan), ['fresh', 'fresh', 'fresh', 'double_sale']);
  // A single plant is as before.
  assert.deepEqual(kinds(planValidation([1, 2].map((n) => box(n, [line(n)])), [listing({ quantity: 1 })])), ['fresh', 'double_sale']);
});

test('Quantity 2+ takes real ones first, then a placeholder for the rest', () => {
  const [b] = planValidation([box(1, [line(1, { quantity: 5 })])], [listing()]);
  assert.equal(b.items[0].plan.more, 2);
  assert.equal(b.items[0].plan.extra.units, 2);
  const [c] = planValidation([box(1, [line(1, { quantity: 2 })])], [listing()]);
  assert.equal(c.items[0].plan.more, 1);
  assert.equal(c.items[0].plan.extra, undefined);
});

test('reading the same file again adds nothing', () => {
  const sold = [unit(1, { orderId: '901' }), unit(2, { orderId: '901' }), unit(3, { orderId: '902', shipmentBoxId: 'up2|b' })];
  const plan = planValidation([box(1, [line(1, { quantity: 2 })]), box(2, [line(2)])], [listing({ quantity: 4 }), ...sold]);
  assert.deepEqual(kinds(plan), ['topup', 'topup']);
  assert.equal(summarizePlan(plan).extraLines, 0);
  assert.equal(plan[0].items[0].plan.more, undefined);
});

test('the listing\'s label or code finds the sold one still to pack', () => {
  const items = [listing(), unit(1, { packedAt: 'x' }), unit(2), unit(3, { shipmentBoxId: 'up2|b' })];
  assert.equal(scannedSku(items, 'b_ant_b692'), 'B-ANT-B692-2');
  assert.equal(scannedSku(items, 'c154'), 'B-ANT-B692-2');
  assert.equal(scannedSku(items, 'C154', (i) => (i.shipmentBoxId === 'up2|b' ? 4 : 0)), 'B-ANT-B692-3');
  assert.equal(scannedSku(items, 'B-ANT-B692-3'), 'B-ANT-B692-3');
  // None sold: the plant itself; other scans pass through untouched.
  assert.equal(scannedSku([listing()], 'C154'), 'B-ANT-B692');
  assert.equal(scannedSku(items, 'B-7K2M9P'), 'B-7K2M9P');
  // The last one sells as the listing's own row, next to the others.
  const last = listing({ status: 'sold', quantity: 1, shipmentBoxId: 'up9|c' });
  assert.equal(scannedSku([last, unit(1, { packedAt: 'x' })], 'C154'), 'B-ANT-B692');
});

test('at the bench they go by the listing\'s code, and their shared number is no mix-up', () => {
  assert.equal(listingText(unit(1)), 'C154');
  const sold = (n) => unit(n, { lotNumber: '12', listingDetails: { unitOf: { id: 'L', sku: 'S', code: null } } });
  assert.equal(findDupeLots([{ items: [sold(1), sold(2)] }]).size, 0);
  assert.equal(findDupeLots([{ items: [sold(1), { ...listing(), id: 'X', saleCode: null, status: 'sold', lotNumber: '12' }] }]).size, 1);
});

test('the quantity box', () => {
  assert.deepEqual([readStock('5'), readStock(' 12 '), readStock('999')], [5, 12, 999]);
  for (const bad of ['', '0', '-1', '1.5', 'x', '1000']) assert.ok(Number.isNaN(readStock(bad)), bad);
  const p = listing();
  const save = (quantity) => bulkChanges([p], new Map([['L', { ...draftOf(p), quantity }]]));
  assert.deepEqual(save('3'), { rows: [], errors: [] });
  assert.deepEqual(save('8').rows, [{ id: 'L', quantity: 8, quantityFrom: 3 }]);
  assert.equal(save('0').errors[0].field, 'quantity');
  assert.deepEqual(savedRow(save('8').rows[0]), { id: 'L', quantity: 8 });
});

test('the website card: live with several, and more in stock waits to be confirmed', () => {
  const up = (qty, quantity) => listing({
    quantity, salePool: 'shopify', photoUrls: ['p'], shopify: { productId: 'x', status: 'ACTIVE', publishedTo: ['c'], qty, price: '190.00', photoUrls: ['p'] },
  });
  const badge = (i) => shopifyBadge(i, new Set(), true);
  assert.equal(badge(up(3, 3)).label, 'Live');
  assert.match(badge(up(3, 3)).detail, /3 in stock/);
  assert.equal(badge(up(1, 3)).label, 'Changes not live');
  assert.equal(badge(up(1, 1)).detail, 'Listed on the website');
  assert.equal(badge(up(0, 1)).label, 'Not live');
  assert.ok(isUp(up(3, 3)) && !isUp(up(0, 1)));
  assert.equal(seenOf(up(1, 3)).quantity, 3);
});

test('a Facebook post says how many, and drops "one of a kind"', () => {
  const text = facebookPost({ name: 'Sale' }, [listing()]);
  assert.match(text, /C154 · Mind Flayer set — \$190 \(3 available\)/);
  assert.doesNotMatch(text, /one of a kind/);
  assert.match(facebookPost({ name: 'Sale' }, [listing({ quantity: 1 })]), /one of a kind/);
});
