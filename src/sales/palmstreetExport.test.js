import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { exportSelectedToPalmstreet } from './palmstreetExport.js';

// The browser's download, caught.
let file;
beforeEach(() => {
  file = null;
  let text = '';
  globalThis.Blob = class { constructor(parts) { text = parts.join(''); } };
  globalThis.URL.createObjectURL = () => 'blob:x';
  globalThis.URL.revokeObjectURL = () => {};
  globalThis.document = { createElement: () => ({ click() { file = { name: this.download, text }; } }) };
});
const lines = () => file.text.replace(/^\uFEFF/, '').split('\n').slice(1).map((l) => l.split(','));
const titles = () => lines().map((c) => c[0]);

const plant = (n, over = {}) => ({
  id: `p${n}`, sku: `B-ANT-T${n}`, brandId: 'bae', name: 'Red Queen F3', variety: '', listingPrice: 100, quantity: 1,
  saleCode: `B${n}`, salePool: 'palmstreet', poolAddedAt: '2026-12-18T10:00:00Z', saleId: 'e1', stagedAt: '2026-12-18T12:00:00Z',
  lotNumber: null, lotKind: 'sale', listingDetails: {}, photoUrls: ['https://x.test/a.jpg'], ...over,
});
const open = new Set(['e1']);

test('plants in an upcoming event export, by code, under the event\'s name', () => {
  const r = exportSelectedToPalmstreet([plant(10), plant(2), plant(1)], { openSaleIds: open, event: { name: 'purge_Friday', date: '2026-12-18' } });
  assert.deepEqual(r, { ok: true, count: 3, unpriced: 0, giveaways: 0 });
  assert.equal(file.name, 'palmstreet-purge-friday-2026-12-18.csv');
  assert.deepEqual(titles(), ['B1 Red Queen F3', 'B2 Red Queen F3', 'B10 Red Queen F3']);
  assert.deepEqual(lines()[0].slice(2, 5), ['https://x.test/a.jpg', '100', '1']);
  assert.equal(lines()[0][11], 'B-ANT-T1');
});

test('the confirmed listing name is the one that goes out; no price goes out at $0', () => {
  const r = exportSelectedToPalmstreet([plant(1, { listingDetails: { title: 'Red Queen F4' }, listingPrice: null })]);
  assert.equal(r.unpriced, 1);
  assert.deepEqual([titles()[0], lines()[0][3]], ['B1 Red Queen F4', '0']);
  assert.match(file.name, /^palmstreet-selected-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('numbered in an event that is still on: its lineup number, in lineup order, first', () => {
  exportSelectedToPalmstreet([plant(3), plant(1, { lotNumber: '12' }), plant(2, { lotNumber: '7' })], { openSaleIds: open });
  assert.deepEqual(titles(), ['007 Red Queen F3', '012 Red Queen F3', 'B3 Red Queen F3']);
  exportSelectedToPalmstreet([plant(1, { lotNumber: '12', saleId: 'over' })], { openSaleIds: open });
  assert.deepEqual(titles(), ['B1 Red Queen F3']);
});

test('giveaways are left out', () => {
  assert.equal(exportSelectedToPalmstreet([plant(1), plant(2, { lotKind: 'giveaway' })]).giveaways, 1);
  assert.equal(lines().length, 1);
  file = null;
  assert.equal(exportSelectedToPalmstreet([plant(2, { lotKind: 'giveaway' })]).ok, false);
  assert.equal(file, null);
});
