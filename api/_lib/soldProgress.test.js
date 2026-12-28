import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tallySold } from './soldProgress.js';

const row = (po, lineId, status, more = {}) => ({ lineId, line: { purchaseOrderId: po }, item: { status, brandId: 'bae', deletedAt: null, ...more } });

test('every received plant is counted once, on its order and on its line', () => {
  const { progress, lines } = tallySold([
    row('po1', 'a', 'sold'), row('po1', 'a', 'shipped'), row('po1', 'a', 'delivered'),
    row('po1', 'a', 'available'), row('po1', 'b', 'acclimated'), row('po1', 'b', 'listed'),
    row('po1', 'b', 'available', { brandId: 'bae-gin' }), row('po1', 'b', 'shipped', { brandId: 'bae-gin' }),
    row('po1', 'b', 'available', { deletedAt: '2026-12-01' }), row('po1', 'b', 'converted'),
    row('po2', 'c', 'available'),
  ], 'bae');
  assert.deepEqual(progress, {
    po1: { received: 8, sold: 3, left: 3, moved: 2, removed: 2 },
    po2: { received: 1, sold: 0, left: 1, moved: 0, removed: 0 },
  });
  assert.deepEqual(lines.a, { received: 4, sold: 3, left: 1, moved: 0, removed: 0 });
  assert.deepEqual(lines.b, { received: 4, sold: 0, left: 2, moved: 2, removed: 2 });
});

test('nothing received, or a row whose plant is gone: no counts, no crash', () => {
  assert.deepEqual(tallySold([], 'bae'), { progress: {}, lines: {} });
  assert.deepEqual(tallySold([{ lineId: 'a', item: null, line: { purchaseOrderId: 'p' } }], 'bae').progress, {});
});
