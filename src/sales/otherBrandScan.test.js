import assert from 'node:assert/strict';
import { test } from 'node:test';
import { otherBrandScan } from './otherBrandScan.js';
import { canGoLive, LIVE_STATUSES } from './liveStatus.js';

const ginPlant = { id: 'p1', sku: 'G-ANT-120', name: 'Anthurium', brandId: 'bae-gin', status: 'available', type: 'plant', saleId: null };
const plantsOnly = (it) => (canGoLive(it.status)
  ? (it.type === 'plant' ? { ok: true } : { ok: false, reason: `${it.sku} is not a plant; this sale is plants only` })
  : { ok: false, reason: `${it.sku} is ${it.status}, not available` });

test("an admin's scan of a bae-gin plant moves it here", () => {
  const r = otherBrandScan({ item: ginPlant, brandName: 'bae-gin', transferable: true }, { canMove: true, check: plantsOnly });
  assert.deepEqual(r, { kind: 'move', item: ginPlant, from: 'bae-gin' });
});

test('a plant staged in a bae-gin lineup still moves — it is judged un-staged', () => {
  const staged = { ...ginPlant, saleId: 'gin-sale' };
  const check = (it) => (it.saleId ? { ok: false, reason: 'already on another sale' } : { ok: true });
  assert.equal(otherBrandScan({ item: staged, brandName: 'bae-gin', transferable: true }, { canMove: true, check }).kind, 'move');
});

test("a plant this lineup wouldn't take is not moved", () => {
  const tc = { ...ginPlant, type: 'tc' };
  assert.deepEqual(
    otherBrandScan({ item: tc, brandName: 'bae-gin', transferable: true }, { canMove: true, check: plantsOnly }),
    { kind: 'blocked', message: 'G-ANT-120 is not a plant; this sale is plants only — left in bae-gin' },
  );
});

test('plants in acclimation can go on a live (and so move for one); sold ones cannot', () => {
  assert.deepEqual(LIVE_STATUSES, ['available', 'listed', 'acclimated']);
  for (const st of ['available', 'listed', 'acclimated']) assert.equal(canGoLive(st), true, st);
  for (const st of ['sold', 'shipped', 'delivered', 'consigned', 'converted', undefined]) assert.equal(canGoLive(st), false, String(st));
  const acclimated = { ...ginPlant, status: 'acclimated' };
  assert.equal(otherBrandScan({ item: acclimated, brandName: 'bae-gin', transferable: true }, { canMove: true, check: plantsOnly }).kind, 'move');
});

test("a plant that can't move says why; a non-admin is told who can", () => {
  assert.deepEqual(
    otherBrandScan({ item: { ...ginPlant, status: 'sold' }, brandName: 'bae-gin', transferable: false }, { canMove: true }),
    { kind: 'blocked', message: "G-ANT-120 (Anthurium) is bae-gin's plant and can't move — it is sold" },
  );
  assert.match(otherBrandScan({ item: { ...ginPlant, shipmentBoxId: 'B-1' }, brandName: 'bae-gin', transferable: false }, { canMove: true }).message, /in a box there/);
  assert.deepEqual(
    otherBrandScan({ item: ginPlant, brandName: 'bae-gin', transferable: true }, { canMove: false }),
    { kind: 'blocked', message: "G-ANT-120 (Anthurium) is bae-gin's plant — only an admin can move it to this brand" },
  );
});

test("our own plant the page hasn't loaded yet is staged; nothing anywhere is 'none'", () => {
  const ours = { id: 'b9', sku: 'B-ANT-9', brandId: 'bae', status: 'available' };
  assert.deepEqual(otherBrandScan({ ours, item: ginPlant }, { canMove: true }), { kind: 'ours', item: ours });
  assert.deepEqual(otherBrandScan({ ours: null, item: null }), { kind: 'none' });
  assert.deepEqual(otherBrandScan(null), { kind: 'none' });
});
