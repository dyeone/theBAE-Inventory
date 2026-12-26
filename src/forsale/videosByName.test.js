import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codesInName, filesFromDrop, mergeFiles, namedForOthers, planVideos } from './videosByName.js';
import { isForSale } from './pools.js';

const f = (name, size = 1000, type = 'video/mp4') => ({ name, size, type });
const plant = (id, saleCode, over = {}) => ({ id, saleCode, sku: `B-${id}`, status: 'available', salePool: 'shopify', videoUrls: null, ...over });
const forSale = (i) => !!i.salePool && isForSale(i);
const items = [
  plant('1', 'C59'), plant('2', 'C60', { salePool: 'palmstreet', status: 'acclimated' }), plant('3', 'C5'), plant('4', 'C61', { videoUrls: ['https://f/a.mp4'] }),
  plant('5', 'C22', { status: 'sold' }), plant('6', 'A47', { salePool: null }), plant('7', 'C1'), plant('8', 'KM42'),
];
const plan = (names, opts = {}) => {
  const r = planVideos(names.map((n) => (typeof n === 'string' ? f(n) : n)), items, { forSale, ...opts });
  return { to: r.rows.map((x) => [x.file.name, x.item.saleCode]), skipped: r.skipped.map((x) => [x.file.name, x.reason]), rows: r.rows };
};

test('the plant code in the file name decides the plant', () => {
  for (const name of ['C59.mp4', 'c59.MOV', 'C59-1.mp4', 'C59 (2).mp4', 'C59_front.mp4', 'C-59.mp4', 'C 59.mp4', 'C059.mp4', 'C59a.mp4', 'C59-video-1.mp4', 'IMG 0123 C59.mp4', 'Dark Phoenix C59.mp4', '2026-12-26 C59.mp4']) {
    assert.deepEqual(plan([name]).to, [[name, 'C59']], name);
  }
  assert.deepEqual(plan(['KM42.mp4', 'C5.mp4', 'c60.mov']).to.map((x) => x[1]).sort(), ['C5', 'C60', 'KM42']);
});

test('a name that is not clearly one plant is left out, and says why', () => {
  const why = (n) => plan([n]).skipped[0]?.[1];
  assert.match(why('C590.mp4'), /no plant has the code C590/);
  assert.match(why('C0001.MP4'), /no plant code/);   // a Sony camera's own counter, not plant C1
  assert.match(why('C0059.MP4'), /no plant code/);
  assert.match(why('IMG_0059.MOV'), /no plant code/);
  assert.match(why('ABC59.mp4'), /no plant code/);
  assert.match(why('C59 C60.mp4'), /more than one plant \(C59, C60\)/);
  assert.match(why('C22.mp4'), /C22 is sold/);
  assert.match(why('A47.mp4'), /isn't on a For Sale list/);
  assert.match(plan([f('C59.jpg', 10, 'image/jpeg')]).skipped[0][1], /is a photo/);
  assert.match(plan([f('C59.pdf', 10, 'application/pdf')]).skipped[0][1], /isn't a video/);
  assert.match(plan([f('C59.mp4', 51 * 1024 * 1024)]).skipped[0][1], /limit is 50 MB/);
  assert.match(plan([f('C59.avi', 10, 'video/x-msvideo')]).skipped[0][1], /MP4, MOV or WebM/);
});

test('several clips for a plant go in name order, up to what it can hold', () => {
  const r = plan(['C59-10.mp4', 'C59-2.mp4', 'C59-1.mp4', 'C59-3.mp4', 'C59-4.mp4', 'C59-5.mp4']);
  assert.deepEqual(r.to.map((x) => x[0]), ['C59-1.mp4', 'C59-2.mp4', 'C59-3.mp4', 'C59-4.mp4', 'C59-5.mp4']);
  assert.match(r.skipped[0][1], /only have 5/);
  assert.equal(plan(['C61.mp4']).rows[0].had, 1);
  assert.equal(plan(['C61-1.mp4', 'C61-2.mp4', 'C61-3.mp4', 'C61-4.mp4', 'C61-5.mp4']).to.length, 4);
});

test('one already uploading is not sent twice', () => {
  const jobs = [{ itemId: '1', kind: 'video', file: f('C59.mp4') }];
  assert.match(plan(['C59.mp4'], { jobs }).skipped[0][1], /already uploading/);
  assert.equal(plan(['C59-2.mp4'], { jobs }).to.length, 1);
  assert.equal(mergeFiles([f('a.mp4')], [f('a.mp4'), f('b.mp4'), f('b.mp4')]).length, 2);
});

test('a code used again by a plant for sale wins over the old one', () => {
  const twice = [plant('old', 'C9', { status: 'shipped' }), plant('new', 'C9'), plant('gone', 'C9', { deletedAt: 'x' })];
  assert.equal(planVideos([f('C9.mp4')], twice, { forSale }).rows[0].item.id, 'new');
});

test('dropped on an open plant: only names for other plants go by name', () => {
  const at = (names) => namedForOthers(names.map((n) => f(n)), items[0], items, forSale);
  assert.equal(at(['C59.mp4']), false);
  assert.equal(at(['IMG_1.mov']), false);
  assert.equal(at(['C22.mp4']), false);
  assert.equal(at(['C59.mp4', 'C60.mp4']), true);
});

test('codes read from a name', () => {
  assert.deepEqual(codesInName('C59-1.mp4'), { first: 'C59', all: ['C59'] });
  assert.deepEqual(codesInName('holiday.mp4'), { first: '', all: [] });
});

test('a dropped folder is opened, hidden files left out', async () => {
  const file = (name) => ({ isFile: true, name, file: (ok) => ok(f(name)) });
  const dir = (kids) => ({ isDirectory: true, createReader: () => { const parts = [kids.slice(0, 2), kids.slice(2), []]; return { readEntries: (ok) => ok(parts.shift()) }; } });
  const dt = { files: [f('clips', 0, '')], items: [dir([file('C1.mp4'), file('.DS_Store'), dir([file('C2.mp4'), file('._C2.mp4')])]), file('C3.mp4')].map((e) => ({ webkitGetAsEntry: () => e })) };
  assert.deepEqual((await filesFromDrop(dt)).map((x) => x.name), ['C1.mp4', 'C2.mp4', 'C3.mp4']);
  assert.deepEqual((await filesFromDrop({ files: [f('C1.mp4'), f('._C1.mp4')] })).map((x) => x.name), ['C1.mp4']);
});
