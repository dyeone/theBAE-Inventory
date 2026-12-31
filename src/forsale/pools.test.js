import assert from 'node:assert/strict';
import { test } from 'node:test';
import { facebookPost, listBadge, listOf, listsFor, needsOf, shopifyBadge } from './pools.js';
import { publishAll, pushAllQuestion } from './publish.js';

const up = { productId: 'p', status: 'ACTIVE', qty: 1, price: '40.00', photoUrls: ['a'], publishedTo: ['x'] };
const plant = (over = {}) => ({ salePool: 'shopify', status: 'available', listingPrice: 40, photoUrls: ['a'], shopify: null, ...over });
const badge = (i, paused = []) => { const b = shopifyBadge(i, new Set(paused), true); return [b.label, !!b.confirm]; };

test('a website plant needs a photo and a price, not a video', () => {
  assert.deepEqual(needsOf(plant()), []);
  assert.deepEqual(needsOf(plant({ salePool: 'boygardening' })), []);
  assert.deepEqual(needsOf(plant({ photoUrls: [], listingPrice: null })), ['photo', 'price']);
  assert.deepEqual(needsOf(plant({ salePool: 'palmstreet' })), ['video']);
});

test('a website plant says it is not live until it is confirmed', () => {
  assert.deepEqual(badge(plant()), ['Not live', true]);
  assert.deepEqual(badge(plant({ shopify: { ...up, status: 'DRAFT' } })), ['Not live', true]);
  assert.deepEqual(badge(plant({ shopify: up })), ['Live', false]);
});

test('changes to a live plant ask to be confirmed', () => {
  for (const over of [{ listingPrice: 50 }, { photoUrls: ['a', 'b'] }, { videoUrls: ['v'] }, { shopify: { ...up, pending: true } }]) {
    assert.deepEqual(badge(plant({ shopify: up, ...over })), ['Changes not live', true]);
  }
});

test('one that is not ready, or is in a live, cannot be confirmed', () => {
  assert.deepEqual(badge(plant({ listingPrice: null })), ['Needs price', false]);
  assert.deepEqual(badge(plant({ photoUrls: [] })), ['Needs photo', false]);
  assert.deepEqual(badge(plant({ saleId: 's' }), ['s']), ['Paused', false]);
  assert.deepEqual(badge(plant({ shopify: { ...up, error: 'x' } })), ['Failed', true]);
  assert.deepEqual(badge(plant({ photoUrls: [], shopify: { error: 'x' } })), ['Failed', false]);
  assert.equal(shopifyBadge(plant(), new Set(), false).confirm, undefined);
});

test('"Make all live" says what goes, what does not, and what is not on screen', () => {
  assert.equal(pushAllQuestion([plant()]), 'Make 1 plant live on the website? Buyers see it right away.\n\n1 new');
  const q = pushAllQuestion([plant(), plant({ shopify: up }), plant()], { waiting: 1, elsewhere: 4 });
  assert.match(q, /Make 3 plants live/);
  assert.match(q, /2 new · 1 already live, with changes/);
  assert.match(q, /1 plant not ready/);
  assert.match(q, /4 more are ready on other tabs/);
});

test('progress counts the plants that are live so far', async () => {
  const seen = [];
  const send = async (plants) => ({ live: [plants[0].id], remaining: plants.slice(1).map((p) => p.id) });
  await publishAll(['a', 'b', 'c'].map((id) => plant({ id })), { send, onProgress: (n) => seen.push(n) });
  assert.deepEqual(seen, [1, 2, 3]);
});

test('BAE has two websites and Facebook, other brands one website, and a plant is on exactly one list', () => {
  assert.deepEqual(listsFor(true).map((l) => l.label), ['Palmstreet', 'theBAE Website', 'BoyGardening Website', 'Facebook']);
  assert.deepEqual(listsFor(true).filter((l) => l.site).map((l) => l.id), ['website', 'boygardening']);
  assert.deepEqual(listsFor(false).map((l) => l.label), ['Palmstreet', 'Website']);
  for (const l of listsFor(true)) assert.equal(listOf({ salePool: l.pool }, listsFor(true)), l);
  assert.equal(listOf({ salePool: null }, listsFor(true)), null);
});

test('a BoyGardening plant is never offered to go live, even with a theBAE listing from before', () => {
  const b = listBadge(plant({ salePool: 'boygardening', shopify: up }), new Set(), true);
  assert.deepEqual([b.label, !!b.confirm], ['Not live', false]);
  for (const salePool of ['palmstreet', 'facebook']) assert.equal(listBadge(plant({ salePool, shopify: up }), new Set(), true), null);
  assert.equal(listBadge(plant({ shopify: up }), new Set(), true).label, 'Live');
});

test('the Facebook post: in code order, the listing name, and no dash where there is no price', () => {
  const text = facebookPost({ name: 'Plants for sale' }, [
    { saleCode: 'C10', name: 'Ten', listingPrice: 25 },
    { saleCode: 'C2', name: 'Two', listingPrice: 12.5, listingDetails: { title: 'Red Queen' } },
    { saleCode: 'C3', name: 'Three', listingPrice: null },
  ]);
  assert.deepEqual(text.split('\n').slice(0, 5), ['Plants for sale', '', 'C2 · Red Queen — $12.50', 'C3 · Three', 'C10 · Ten — $25']);
});
