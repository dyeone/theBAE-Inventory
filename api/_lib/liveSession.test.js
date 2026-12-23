import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanScan, mergeScans, isOpenSession, cleanSessionStart, sessionMinutes,
  LIVE_SESSION_IDLE_MS, LIVE_SESSION_MAX_SCANS,
} from './liveSession.js';

const scan = (id, at, extra = {}) => ({ id, at, sku: 'G-ALO-1', itemId: 'i1', name: 'Alocasia', mode: 'auction', price: 5, state: 'queued', ...extra });

test('cleanScan keeps the known fields and drops junk', () => {
  const s = cleanScan({ ...scan('a', '2026-12-23T19:00:00Z'), price: '12.345', mode: 'raffle', state: 'weird', jobId: 'x', grossCost: 3 });
  assert.equal(s.id, 'a');
  assert.equal(s.price, 12.35);
  assert.equal(s.mode, null);
  assert.equal(s.state, 'queued');
  assert.equal('jobId' in s, false);
  assert.equal('grossCost' in s, false);
  assert.equal(cleanScan({ id: 'b', at: 'not a date', sku: 'X' }), null);
  assert.equal(cleanScan({ id: '', at: '2026-12-23T19:00:00Z', sku: 'X' }), null);
  assert.equal(cleanScan(null), null);
});

test('mergeScans updates by id, keeps the rest, sorts by time', () => {
  const prev = mergeScans([], [scan('b', '2026-12-23T19:05:00Z'), scan('a', '2026-12-23T19:00:00Z')]);
  assert.deepEqual(prev.map(s => s.id), ['a', 'b']);
  const next = mergeScans(prev, [scan('a', '2026-12-23T19:00:00Z', { state: 'live' }), scan('c', '2026-12-23T19:10:00Z')]);
  assert.deepEqual(next.map(s => `${s.id}:${s.state}`), ['a:live', 'b:queued', 'c:queued']);
});

test('mergeScans never walks a finished listing back to queued', () => {
  const done = mergeScans([], [scan('a', '2026-12-23T19:00:00Z', { state: 'failed', error: 'phone' })]);
  const after = mergeScans(done, [scan('a', '2026-12-23T19:00:00Z', { state: 'queued' })]);
  assert.equal(after[0].state, 'failed');
  assert.equal(after[0].error, 'phone');
});

test('mergeScans caps to the newest scans', () => {
  const many = Array.from({ length: LIVE_SESSION_MAX_SCANS + 5 }, (_, i) => scan(`s${i}`, new Date(Date.UTC(2026, 11, 23, 12) + i * 1000).toISOString()));
  const out = mergeScans([], many);
  assert.equal(out.length, LIVE_SESSION_MAX_SCANS);
  assert.equal(out[0].id, 's5');
});

test('isOpenSession: not ended and recently active', () => {
  const now = Date.parse('2026-12-23T20:00:00Z');
  assert.equal(isOpenSession({ startedAt: '2026-12-23T19:00:00Z', lastActivityAt: '2026-12-23T19:50:00Z' }, now), true);
  assert.equal(isOpenSession({ startedAt: '2026-12-23T19:00:00Z', endedAt: '2026-12-23T19:55:00Z' }, now), false);
  assert.equal(isOpenSession({ startedAt: new Date(now - LIVE_SESSION_IDLE_MS - 1000).toISOString() }, now), false);
  assert.equal(isOpenSession(null, now), false);
});

test('cleanSessionStart trusts a plausible browser date and name', () => {
  const now = new Date('2026-12-24T03:30:00Z');   // evening of the 23rd in the US
  assert.deepEqual(cleanSessionStart({ date: '2026-12-23', name: '  Live  Tue Dec 23, 7:30 PM ', startTime: '2026-12-24T03:30:00Z' }, now), {
    date: '2026-12-23', name: 'Live Tue Dec 23, 7:30 PM', startTime: '2026-12-24T03:30:00.000Z',
  });
  const bad = cleanSessionStart({ date: '2027-05-01', name: '', startTime: '1999-01-01T00:00:00Z' }, now);
  assert.equal(bad.date, '2026-12-24');
  assert.equal(bad.name, 'Live 2026-12-24');
  assert.equal(bad.startTime, now.toISOString());
});

test('sessionMinutes', () => {
  assert.equal(sessionMinutes({ startedAt: '2026-12-23T19:00:00Z' }, '2026-12-23T21:35:20Z'), 155);
  assert.equal(sessionMinutes({ startedAt: '2026-12-23T19:00:00Z' }, '2026-12-23T18:00:00Z'), null);
});
