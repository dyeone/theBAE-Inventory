import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareLineup, stampStaged, lotNum } from './lineupOrder.js';

const order = (rows, rank) => [...rows].sort((a, b) => compareLineup(a, b, rank)).map((r) => r.sku);

test('a New plant batch made after some scans lands at the bottom, in the order typed', () => {
  const scans = [
    { id: 's1', sku: 'B-ANT-9945', stagedAt: '2026-12-08T22:05:00.000Z' },
    { id: 's2', sku: 'B-ANT-A936', stagedAt: '2026-12-08T22:06:00.000Z' },
  ];
  const typed = [{ name: 'Dark phoenix' }, { name: 'Dark phoenix' }, { name: 'Girl group' }];
  const stamped = stampStaged(typed, Date.parse('2026-12-08T22:22:10.000Z'));
  const batch = stamped.map((p, i) => ({ ...p, id: `n${i}`, sku: `B-ANT-B${191 + i}` }));
  assert.deepEqual(order([...batch, ...scans]), ['B-ANT-9945', 'B-ANT-A936', 'B-ANT-B191', 'B-ANT-B192', 'B-ANT-B193']);
});

test('unstamped, the same batch jumped above every scan — the 2026-12-08 bug', () => {
  const scans = [{ id: 's1', sku: 'B-ANT-9945', stagedAt: '2026-12-08T22:05:00.000Z' }];
  const batch = [{ id: 'n0', sku: 'B-ANT-B191' }];
  assert.deepEqual(order([...scans, ...batch]), ['B-ANT-B191', 'B-ANT-9945']);
});

test('stamps keep the typed order and never overwrite one already set', () => {
  const now = Date.parse('2026-12-08T22:22:10.000Z');
  const out = stampStaged([{ a: 1 }, { a: 2, stagedAt: '2026-01-01T00:00:00.000Z' }, { a: 3 }], now);
  assert.equal(out[0].stagedAt, '2026-12-08T22:22:10.000Z');
  assert.equal(out[1].stagedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(out[2].stagedAt, '2026-12-08T22:22:10.002Z');
});

test('numbered plants stay first in number order; un-numbered follow', () => {
  const rows = [
    { id: 'a', sku: 'X-3', stagedAt: '2026-12-08T22:00:00.000Z' },
    { id: 'b', sku: 'X-2', lotNumber: '502' },
    { id: 'c', sku: 'X-1', lotNumber: '500' },
  ];
  assert.deepEqual(order(rows), ['X-1', 'X-2', 'X-3']);
  assert.equal(lotNum({ lotNumber: '0' }), null);
  assert.equal(lotNum({ lotNumber: '17' }), 17);
});

test('renumber all: same order, new numbers from the start, only changed rows saved', async () => {
  const { renumberPlan } = await import('./lineupOrder.js');
  const rows = [{ id: 'a', lotNumber: '597' }, { id: 'b', lotNumber: '598' }, { id: 'c', lotNumber: '600' }, { id: 'd', lotNumber: null }];
  const r = renumberPlan(rows, 401);
  assert.deepEqual([r.first, r.last, r.clash], [401, 404, null]);
  assert.deepEqual(r.patches, [{ id: 'a', lotNumber: '401' }, { id: 'b', lotNumber: '402' }, { id: 'c', lotNumber: '403' }, { id: 'd', lotNumber: '404' }]);
  // Closing a gap only touches the rows that move.
  assert.deepEqual(renumberPlan(rows, 597).patches, [{ id: 'c', lotNumber: '599' }, { id: 'd', lotNumber: '600' }]);
});

test('renumber all: refuses a bad start and any number someone else holds', async () => {
  const { renumberPlan } = await import('./lineupOrder.js');
  const rows = [{ id: 'a', lotNumber: '1' }, { id: 'b', lotNumber: '2' }];
  for (const bad of ['', 0, -3, 2.5, 'abc']) assert.ok(renumberPlan(rows, bad).error);
  assert.ok(renumberPlan([], 5).error);
  const taken = new Map([[402, 'in Tuesday live'], [450, 'x']]);
  assert.deepEqual(renumberPlan(rows, 401, taken).clash, { n: 402, why: 'in Tuesday live' });
  assert.equal(renumberPlan(rows, 403, taken).clash, null);
});
