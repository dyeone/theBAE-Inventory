import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shopifyBadge } from './pools.js';

const up = { productId: 'p', status: 'ACTIVE', qty: 1, price: '40.00', photoUrls: ['a'], publishedTo: ['x'] };
const plant = (over = {}) => ({ salePool: 'shopify', status: 'available', listingPrice: 40, photoUrls: ['a'], shopify: null, ...over });
const badge = (i, paused = []) => { const b = shopifyBadge(i, new Set(paused), true); return [b.label, !!b.confirm]; };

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
