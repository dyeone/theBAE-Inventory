import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';

// The live-show-session-* actions of api/settings.js against an in-memory
// PostgREST stand-in (select / eq / in / like / order / limit / maybeSingle /
// insert / upsert / update over plain tables).
let db;
let idSeq = 0;
class Query {
  constructor(table) { this.table = table; this.filters = []; this.action = 'select'; this.max = Infinity; this.payload = null; this.single = false; this.sort = null; }
  select(cols) { this.cols = cols && cols !== '*' ? cols.split(',').map((c) => c.trim().replace(/"/g, '')) : null; return this; }
  eq(k, v) { this.filters.push((r) => r[k] === v); return this; }
  in(k, vs) { this.filters.push((r) => vs.includes(r[k])); return this; }
  like(k, pat) { const pre = pat.replace(/%$/, ''); this.filters.push((r) => String(r[k]).startsWith(pre)); return this; }
  order(k, { ascending = true } = {}) { this.sort = { k, ascending }; return this; }
  limit(n) { this.max = n; return this; }
  maybeSingle() { this.single = true; return this; }
  insert(row) { this.action = 'insert'; this.payload = row; return this; }
  upsert(row) { this.action = 'upsert'; this.payload = row; return this; }
  update(patch) { this.action = 'update'; this.payload = patch; return this; }
  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  run() {
    const rows = db[this.table] ||= [];
    if (this.action === 'insert') { for (const r of [].concat(this.payload)) rows.push({ ...r }); return { data: null, error: null }; }
    if (this.action === 'upsert') {
      for (const r of [].concat(this.payload)) {
        const i = rows.findIndex((x) => x.id === r.id);
        if (i >= 0) rows[i] = { ...rows[i], ...r }; else rows.push({ ...r });
      }
      return { data: null, error: null };
    }
    let hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.action === 'update') { for (const r of hit) Object.assign(r, this.payload); return { data: null, error: null }; }
    if (this.sort) {
      const { k, ascending } = this.sort;
      hit = [...hit].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (ascending ? 1 : -1));
    }
    hit = hit.slice(0, this.max).map((r) => structuredClone(this.cols ? Object.fromEntries(this.cols.filter((c) => c in r).map((c) => [c, r[c]])) : r));
    return { data: this.single ? (hit[0] || null) : hit, error: null };
  }
}
const supabaseMock = mock.module(new URL('./supabase.js', import.meta.url), {
  namedExports: {
    supabase: { from: (t) => new Query(t) },
    requireAdmin: async () => ({}),
    requireBrand: async () => ({}),
    brandIdFromReq: () => 'bae-gin',
    newId: () => `id${++idSeq}`,
    rolesOf: () => [],
  },
});
const respondMock = mock.module(new URL('./respond.js', import.meta.url), {
  namedExports: {
    wrap: (h) => h,
    methodNotAllowed: (res) => res.status(405).json({ error: 'Method not allowed' }),
  },
});
const { handleLiveShow, sweepLiveShows } = await import('../settings.js');
after(() => { supabaseMock.restore(); respondMock.restore(); });

const user = { id: 'u1', displayName: 'Sam' };
const call = async (action, { method = 'POST', body = {}, query = {}, brand = 'bae-gin' } = {}) => {
  const res = { statusCode: 200, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handleLiveShow(action, { method, body: { action, ...body }, query: { action, ...query } }, res, user, brand);
  return res;
};
const setting = (id) => db.app_settings.find((r) => r.id === id)?.data;
const sale = (id) => db.sales.find((s) => s.id === id);
// A scan keeps the moment it was scanned when it's saved again (LiveScanModal's
// scannedAt): here a second apart, in the order of their ids.
const SCANNED = Date.now() - 200_000;
const scan = (id, extra = {}) => ({ id, at: new Date(SCANNED + id.charCodeAt(0) * 1000).toISOString(), sku: `G-ALO-${id}`, itemId: `item-${id}`, name: `Plant ${id}`, mode: 'auction', price: 9, state: 'queued', ...extra });

beforeEach(() => { db = { sales: [], app_settings: [], inventory_items: [] }; idSeq = 0; });

test('Start Live Mode creates the sale event and an empty live record', async () => {
  const r = await call('live-show-session-start', { body: { mode: 'auto', name: 'Live Wed Dec 23, 2:05 PM', date: new Date().toISOString().slice(0, 10), startTime: new Date().toISOString() } });
  assert.equal(r.body.created, true);
  const s = sale(r.body.sale.id);
  assert.equal(s.brandId, 'bae-gin');
  assert.equal(s.status, 'ongoing');
  assert.equal(s.platform, 'Palmstreet');
  assert.equal(s.name, 'Live Wed Dec 23, 2:05 PM');
  const rec = setting(`live_session:${s.id}`);
  assert.equal(rec.brandId, 'bae-gin');
  assert.deepEqual(rec.scans, []);
  assert.equal(rec.endedAt, null);
});

test('BAE keeps the plain scan window', async () => {
  await assert.rejects(call('live-show-session-start', { brand: 'bae' }), (e) => e.status === 400);
  assert.equal(db.sales.length, 0);
});

test('scans are merged into the live, then an unfinished live is offered back', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  await call('live-show-session-save', { body: { saleId: s.id, scans: [scan('a'), scan('b')] } });
  await call('live-show-session-save', { body: { saleId: s.id, scans: [scan('a', { state: 'live' })] } });
  assert.deepEqual(setting(`live_session:${s.id}`).scans.map((x) => `${x.id}:${x.state}`), ['a:live', 'b:queued']);

  const again = await call('live-show-session-start', { body: { mode: 'auto' } });
  assert.equal(again.body.needsChoice, true);
  assert.equal(again.body.open.sale.id, s.id);
  assert.equal(again.body.open.scans, 2);
  assert.equal(again.body.open.plants, 2);
  assert.equal(db.sales.length, 1);

  const cont = await call('live-show-session-start', { body: { mode: 'continue', saleId: s.id } });
  assert.equal(cont.body.continued, true);
  assert.equal(cont.body.session.scans.length, 2);
});

test('"start a new live" ends the open one where it stopped', async () => {
  const { body: { sale: first } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  await call('live-show-session-save', { body: { saleId: first.id, scans: [scan('a')] } });
  const r = await call('live-show-session-start', { body: { mode: 'new' } });
  assert.equal(r.body.created, true);
  assert.notEqual(r.body.sale.id, first.id);
  assert.equal(sale(first.id).status, 'closed');
  const old = setting(`live_session:${first.id}`);
  assert.equal(old.closedBy, 'replaced');
  assert.ok(old.endedAt);
  assert.equal(sale(r.body.sale.id).status, 'ongoing');
});

test('End live stamps the end, closes the event, and is safe to repeat', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  const rec = setting(`live_session:${s.id}`);
  rec.startedAt = new Date(Date.now() - 95 * 60_000).toISOString();   // a 95-minute live
  const r = await call('live-show-session-end', { body: { saleId: s.id, scans: [scan('z', { state: 'failed', error: 'Phone disconnected' })] } });
  assert.equal(r.body.session.closedBy, 'user');
  assert.equal(r.body.session.endedBy, 'Sam');
  assert.equal(r.body.session.scans[0].error, 'Phone disconnected');
  assert.equal(sale(s.id).status, 'closed');
  assert.equal(sale(s.id).durationMinutes, 95);
  const endedAt = r.body.session.endedAt;
  const again = await call('live-show-session-end', { body: { saleId: s.id, scans: [scan('z', { state: 'failed' })] } });
  assert.equal(again.body.session.endedAt, endedAt);
  // A late listing result still lands, and the live stays ended.
  await call('live-show-session-save', { body: { saleId: s.id, scans: [scan('y', { state: 'live' })] } });
  assert.equal(setting(`live_session:${s.id}`).endedAt, endedAt);
  assert.equal(setting(`live_session:${s.id}`).scans.length, 2);
});

test('a hand-closed or packing event keeps its status when the live ends', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  sale(s.id).status = 'packing';
  await call('live-show-session-end', { body: { saleId: s.id, scans: [] } });
  assert.equal(sale(s.id).status, 'packing');
});

test('another brand cannot write into the live', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  await assert.rejects(call('live-show-session-save', { brand: 'bae', body: { saleId: s.id, scans: [scan('a')] } }), (e) => e.status === 404);
  await assert.rejects(call('live-show-session-save', { body: { saleId: 'nope', scans: [] } }), (e) => e.status === 404);
});

test('the report carries the live and what its plants sold for — no costs', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  await call('live-show-session-save', { body: { saleId: s.id, scans: [scan('a'), scan('b')] } });
  db.inventory_items.push(
    { id: 'item-a', brandId: 'bae-gin', sku: 'G-ALO-a', status: 'sold', salePrice: 22, soldAt: '2026-12-23', buyerUsername: 'leafy', grossCost: 3 },
    { id: 'item-b', brandId: 'bae', sku: 'G-ALO-b', status: 'available', grossCost: 2 },
  );
  const r = await call('live-show-report', { method: 'GET', query: { saleId: s.id } });
  assert.equal(r.body.session.scans.length, 2);
  assert.equal(r.body.items.length, 1);   // the other brand's row isn't read
  assert.equal(r.body.items[0].salePrice, 22);
  assert.equal('grossCost' in r.body.items[0], false);
  const other = await call('live-show-report', { method: 'GET', brand: 'bae', query: { saleId: s.id } });
  assert.equal(other.body.session, null);
});

test('the Sale tab lists events with a recorded live, per brand', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  db.sales.push({ id: 'bae-sale', brandId: 'bae', status: 'closed' });
  db.app_settings.push({ id: 'live_show_sale:bae-sale', data: {} });
  const gin = await call('live-show-archived', { method: 'GET' });
  assert.deepEqual(gin.body.saleIds, [s.id]);
});

test('the widget already recording a live: Start Live Mode records into its event', async () => {
  db.sales.push({ id: 'w1', brandId: 'bae-gin', status: 'ongoing', platform: 'Palmstreet', createdAt: new Date().toISOString() });
  db.app_settings.push({ id: 'live_show_sale:w1', data: { autoCreated: true, lastSeenAt: new Date().toISOString() } });
  const r = await call('live-show-session-start', { body: { mode: 'auto' } });
  assert.equal(r.body.attached, true);
  assert.equal(r.body.sale.id, 'w1');
  assert.equal(db.sales.length, 1);
  assert.ok(setting('live_session:w1'));
});

test('the sweep ends a live with no scan for 3 hours, at its last activity', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  const last = new Date(Date.now() - 4 * 3600_000).toISOString();
  Object.assign(setting(`live_session:${s.id}`), { startedAt: new Date(Date.now() - 5 * 3600_000).toISOString(), lastActivityAt: last });
  const out = await sweepLiveShows('bae-gin', { force: true });
  assert.deepEqual(out.closed, [s.id]);
  assert.equal(sale(s.id).status, 'closed');
  assert.equal(setting(`live_session:${s.id}`).closedBy, 'auto');
  assert.equal(setting(`live_session:${s.id}`).endedAt, last);
  assert.equal(sale(s.id).durationMinutes, 60);
});

test('the widget sweep leaves an event alone while the scan screen is still listing into it', async () => {
  const { body: { sale: s } } = await call('live-show-session-start', { body: { mode: 'auto' } });
  db.sales.find((x) => x.id === s.id).createdAt = new Date().toISOString();
  db.app_settings.push({ id: `live_show_sale:${s.id}`, data: { autoCreated: true, lastSeenAt: new Date(Date.now() - 45 * 60_000).toISOString() } });
  const out = await sweepLiveShows('bae-gin', { force: true });
  assert.deepEqual(out.closed, []);
  assert.equal(sale(s.id).status, 'ongoing');
});
