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
