import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { parsePalmstreetOrders } from '../packing/parsePalmstreetOrders.js';
import { namesAgree } from '../packing/nameMatch.js';
import { exportSelectedToPalmstreet, exportPoolToPalmstreet, exportPalmstreetCsv, exportAvailableToPalmstreet, mediaCells, HEADERS } from './palmstreetExport.js';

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
  assert.deepEqual(lines()[0].slice(2, 7), ['https://x.test/a.jpg', '', '', '100', '1']);
  assert.equal(lines()[0][13], 'B-ANT-T1');
});

test('the confirmed listing name is the one that goes out; no price goes out at $0', () => {
  const r = exportSelectedToPalmstreet([plant(1, { listingDetails: { title: 'Red Queen F4' }, listingPrice: null })]);
  assert.equal(r.unpriced, 1);
  assert.deepEqual([titles()[0], lines()[0][5]], ['B1 Red Queen F4', '0']);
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

// Palmstreet's template, copied from its "sample importer" sheet.
const TEMPLATE = [
  'Title (product name, 80 character max)*', 'Item description*',
  'Cover Image or Video URL', 'Image 2 or Video 2 URL ', 'Image 3 or Video 3 URL ',
  'Price*', 'Quantity* ', 'Variation 1 name', 'Variation 1 value ', 'Variation 2 name', 'Variation 2 value',
  'Variation 3 name', 'Variation 3 value', 'SKU', 'Mark "Yes" for Private listing', 'Shipping (Leave empty will follow store setting...)',
];

test('the columns are the template\'s, in every export', () => {
  assert.deepEqual(HEADERS, TEMPLATE);
  const full = plant(1, {
    status: 'available',
    listingDetails: { description: 'dark', variations: [{ name: 'Size', value: '4in' }], private: true, shipping: 'FREE' },
    photoUrls: ['https://x.test/1.jpg', 'https://x.test/2.jpg'], videoUrls: ['https://x.test/v.mp4'],
  });
  const tail = ['dark', 'https://x.test/1.jpg', 'https://x.test/2.jpg', 'https://x.test/v.mp4', '100', '1', 'Size', '4in', '', '', '', '', 'B-ANT-T1', 'Yes', 'FREE'];
  for (const run of [
    () => exportSelectedToPalmstreet([full]),
    () => exportPoolToPalmstreet([full]),
    () => exportPalmstreetCsv({ id: 'e1', name: 'x' }, [full]),
    () => exportAvailableToPalmstreet([{ ...full, saleId: null }]),
  ]) {
    assert.equal(run().ok, true);
    assert.deepEqual(lines()[0].slice(1), tail);
    assert.equal(lines()[0].length, TEMPLATE.length);
  }
});

test('three picture columns: cover first, the video kept', () => {
  const p = (photos, videos, over) => mediaCells({ brandId: 'bae', photoUrls: photos, videoUrls: videos, ...over });
  assert.deepEqual(p(['1', '2', '3', '4'], []), ['1', '2', '3']);
  assert.deepEqual(p(['1', '2', '3', '4'], ['v1.mp4', 'v2.mp4']), ['1', '2', 'v1.mp4']);
  assert.deepEqual(p(['1'], ['v1.mp4', 'v2.mp4', 'v3.mp4']), ['1', 'v1.mp4', 'v2.mp4']);
  assert.deepEqual(p(['1'], []), ['1', '', '']);
  assert.deepEqual(p(['1', '2'], [], { imageUrl: 'pasted' }), ['pasted', '1', '2']);
  assert.match(p([], ['v1.mp4'])[0], /bae-mystery-tile/);
  assert.deepEqual(p([], ['v1.mp4'], { brandId: 'other' }), ['v1.mp4', '', '']);
});

test('a lineup plant nobody priced goes out at $0.60 at bae-gin, $0 elsewhere', () => {
  const price = (over) => {
    assert.equal(exportPalmstreetCsv({ id: 'e1', name: 'x' }, [plant(1, over)]).ok, true);
    return lines()[0][HEADERS.indexOf('Price*')];
  };
  assert.equal(price({ brandId: 'bae-gin', listingPrice: null }), '0.6');
  assert.equal(price({ brandId: 'bae-gin', listingPrice: 0 }), '0.6');
  assert.equal(price({ brandId: 'bae-gin', listingPrice: 15 }), '15');
  assert.equal(price({ brandId: 'bae', listingPrice: null }), '0');
});

test('a bae-gin plant without a photo gets bae-gin\'s own mystery card', () => {
  const p = (over) => mediaCells({ brandId: 'bae-gin', ...over });
  const card = 'https://app.thebae.live/baegin-mystery-tile.png';
  assert.deepEqual(p({}), [card, '', '']);
  assert.deepEqual(p({ videoUrls: ['v1.mp4'] }), [card, 'v1.mp4', '']);
  assert.deepEqual(p({ photoUrls: ['1'] }), ['1', '', '']);
  // The card's file is in public/, under that name.
  for (const f of ['bae', 'baegin']) assert.ok(existsSync(new URL(`../../public/${f}-mystery-tile.png`, import.meta.url)), f);
});

test('picture columns: only .mp4 / .mov videos, so a .webm never takes the video spot', () => {
  const cells = (videos) => mediaCells({ brandId: 'bae', photoUrls: ['1', '2', '3'], videoUrls: videos });
  assert.deepEqual(cells(['a.webm', 'b.m4v']), ['1', '2', '3']);
  assert.deepEqual(cells(['a.webm', 'b.MOV?x=1']), ['1', '2', 'b.MOV?x=1']);
  assert.deepEqual(cells(['c.mp4']), ['1', '2', 'c.mp4']);
});

test('a bae-gin event\'s titles carry the SKU after the lineup number; BAE\'s do not', () => {
  const title = (over) => {
    assert.equal(exportPalmstreetCsv({ id: 'e1', name: 'x' }, [plant(1, { lotNumber: '12', ...over })]).ok, true);
    return titles()[0];
  };
  const gin = { brandId: 'bae-gin', sku: 'G-ANT-A012' };
  assert.equal(title(gin), '012 G-ANT-A012 - Red Queen F3');
  assert.equal(title({ ...gin, lotNumber: null }), 'G-ANT-A012 - Red Queen F3');
  assert.equal(title({ ...gin, listingDetails: { title: '12 Dark Queen' } }), '012 G-ANT-A012 - Dark Queen');
  assert.equal(title({ ...gin, name: 'g-ant-a012 Red Queen' }), '012 g-ant-a012 Red Queen');
  assert.equal(title({ ...gin, name: '' }), '012 G-ANT-A012');
  assert.equal(title({}), '012 Red Queen F3');
  // Long names lose their end: the live monitor reads at most 60 characters.
  const long = title({ ...gin, name: 'x'.repeat(90) });
  assert.equal(long.length, 4 + 60);
  assert.match(long, /^012 G-ANT-A012 - x+$/);
});

test('a sold line with that title reads back as one plant: its SKU and its lineup number', () => {
  exportPalmstreetCsv({ id: 'e1', name: 'x' }, [plant(1, { brandId: 'bae-gin', sku: 'G-ANT-A012', lotNumber: '12' })]);
  const [box] = parsePalmstreetOrders([{ 'Order number': '1', 'Recipient Name': 'Test Buyer', 'Street Line 1': '1 Test St', 'Item Title': titles()[0], 'Item Price': 10 }]);
  assert.deepEqual(box.items.map((i) => [i.sku, i.lineupIndex, i.price]), [['G-ANT-A012', '12', 10]]);
  assert.equal(namesAgree('012 G-MON-A012 - Red Queen', 'Monstera albo'), false);
  assert.equal(namesAgree('012 G-MON-A012 - Red Queen', 'Red Queen F3'), true);
});
