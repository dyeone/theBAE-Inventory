import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLineup, lineupPrice, marketPrice, noPrice } from './lineupPrice.js';

const pwb = { lo: 10.25, hi: 14.45 };

test('the consultants\' price first, then Plants Without Borders', () => {
  assert.deepEqual(lineupPrice({ listingPrice: null }, { recommended: 15, market: pwb }), { price: 15, from: 'recommended' });
  assert.deepEqual(lineupPrice({ listingPrice: 80 }, { recommended: '70', market: pwb }), { price: 70, from: 'recommended' });
  for (const recommended of [null, undefined, 0, '']) assert.deepEqual(lineupPrice({ listingPrice: 0 }, { recommended, market: pwb }), { price: 12, from: 'market' });
  assert.deepEqual(lineupPrice({}, { recommended: null, market: null }), { price: 0, from: null });
  assert.deepEqual(lineupPrice(undefined), { price: 0, from: null });
});

test('a market price never replaces one somebody gave the plant', () => {
  assert.deepEqual(lineupPrice({ listingPrice: 200 }, { market: { lo: 3.65, hi: 9.6 } }), { price: 200, from: 'own' });
});

test('a plant already in the lineup keeps the price it has', () => {
  assert.deepEqual(lineupPrice({ listingPrice: 80 }, { recommended: 70, inLineup: true }), { price: 80, from: 'own' });
  assert.deepEqual(lineupPrice({ listingPrice: 70 }, { recommended: 70, inLineup: true }), { price: 70, from: 'recommended' });
  assert.deepEqual(lineupPrice({}, { recommended: 70, inLineup: true }), { price: 70, from: 'recommended' });
  assert.deepEqual(lineupPrice({}, { market: pwb, inLineup: true }), { price: 12, from: 'market' });
});

test('no price from anyone: $0.60 at bae-gin, and any real price beats it', () => {
  assert.equal(noPrice('bae-gin'), 0.6);
  assert.equal(noPrice('bae'), 0);
  assert.deepEqual(lineupPrice({ brandId: 'bae-gin' }), { price: 0.6, from: null });
  assert.deepEqual(lineupPrice({ brandId: 'bae-gin' }, { market: pwb }), { price: 12, from: 'market' });
});

test('the market price is the middle of the range in whole dollars, never $0', () => {
  assert.equal(marketPrice({ lo: 13.75, hi: 13.75 }), 14);
  assert.equal(marketPrice({ lo: 0.2, hi: 0.4 }), 1);
  assert.equal(marketPrice(null), 0);
});

test('saving keeps the join time and the price, and leaves the rest alone', () => {
  const items = [{ id: 'a', name: 'A', listingPrice: null }, { id: 'b', name: 'B', saleId: 's', listingPrice: 5 }, { id: 'c', name: 'C' }];
  const out = applyLineup(items, [
    { id: 'a', saleId: 's', lotNumber: '3', lotKind: 'sale', stagedAt: 'now', listingPrice: 12 },
    { id: 'b', saleId: null, lotNumber: null, lotKind: 'sale' },
  ]);
  assert.deepEqual(out[0], { id: 'a', name: 'A', saleId: 's', lotNumber: '3', lotKind: 'sale', stagedAt: 'now', listingPrice: 12 });
  assert.deepEqual(out[1], { id: 'b', name: 'B', saleId: null, lotNumber: null, lotKind: 'sale', listingPrice: 5 });
  assert.equal(out[2], items[2]);
});
