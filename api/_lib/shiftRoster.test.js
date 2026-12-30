import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';

// The shift roster: the admin schedules streamers AND packers; both send
// their availability each week, admins may; everyone sees the published week with
// each person's role (api/settings.js handleShifts).
let db;
class Query {
  constructor(table) { this.table = table; this.filters = []; this.single = false; this.action = 'select'; this.payload = null; }
  select() { return this; }
  eq(k, v) { this.filters.push((r) => r[k] === v); return this; }
  like(k, pat) { const pre = pat.replace(/%$/, ''); this.filters.push((r) => String(r[k]).startsWith(pre)); return this; }
  order() { return this; }
  maybeSingle() { this.single = true; return this; }
  upsert(row) { this.action = 'upsert'; this.payload = row; return this; }
  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  run() {
    const rows = db[this.table] ||= [];
    if (this.action === 'upsert') {
      const i = rows.findIndex((x) => x.id === this.payload.id);
      if (i >= 0) rows[i] = { ...rows[i], ...this.payload }; else rows.push({ ...this.payload });
      return { data: null, error: null };
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r))).map((r) => structuredClone(r));
    return { data: this.single ? (hit[0] || null) : hit, error: null };
  }
}
const ROLE_ORDER = ['admin', 'ceo', 'packer', 'streamer', 'consultant'];
const supabaseMock = mock.module(new URL('./supabase.js', import.meta.url), {
  namedExports: {
    supabase: { from: (t) => new Query(t) },
    requireAdmin: async () => ({}), requireBrand: async () => ({}), brandIdFromReq: () => 'bae', newId: () => 'x',
    rolesOf: (u) => ROLE_ORDER.filter((r) => (u.roles || [u.role]).includes(r)),
  },
});
const respondMock = mock.module(new URL('./respond.js', import.meta.url), {
  namedExports: { wrap: (h) => h, methodNotAllowed: (res) => res.status(405).json({ error: 'Method not allowed' }) },
});
const { handleShifts, shiftRole } = await import('../settings.js');
after(() => { supabaseMock.restore(); respondMock.restore(); });

const WEEK = '2026-12-21';
const people = {
  admin: { id: 'a', role: 'admin', roles: ['admin'] },
  streamer: { id: 's', role: 'streamer', roles: ['streamer'] },
  packer: { id: 'p', role: 'packer', roles: ['packer'] },
  consultant: { id: 'c', role: 'consultant', roles: ['consultant'] },
};
const call = async (action, user, { method = 'GET', body = {}, query = {} } = {}) => {
  const res = { statusCode: 200, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handleShifts(action, { method, body: { action, ...body }, query: { action, ...query } }, res, user);
  return res;
};

beforeEach(() => {
  db = {
    users: [
      { id: 'a', displayName: 'Ann', active: true, role: 'admin', roles: ['admin'] },
      { id: 's', displayName: 'Sky', active: true, role: 'streamer', roles: ['streamer'] },
      { id: 'p', displayName: 'Pat', active: true, role: 'packer', roles: ['packer'] },
      { id: 'b', displayName: 'Bo', active: true, role: 'packer', roles: ['packer', 'streamer'] },
      { id: 'c', displayName: 'Cy', active: true, role: 'consultant', roles: ['consultant'] },
      { id: 'n', displayName: 'Nigel', active: true, role: 'ceo', roles: ['ceo'] },
      { id: 'x', displayName: 'Gone', active: false, role: 'packer', roles: ['packer'] },
    ],
    app_settings: [],
  };
});

test('shiftRole', () => {
  assert.equal(shiftRole(['admin', 'streamer']), 'admin');
  assert.equal(shiftRole(['packer', 'streamer']), 'both');
  assert.equal(shiftRole(['streamer']), 'streamer');
  assert.equal(shiftRole(['packer']), 'packer');
});

test('the roster has admins, streamers and packers — with their role for everyone', async () => {
  const r = await call('shift-week', people.admin, { query: { week: WEEK } });
  assert.deepEqual(r.body.users.map((u) => `${u.displayName}:${u.role}`), ['Ann:admin', 'Sky:streamer', 'Pat:packer', 'Bo:both']);
  const team = await call('shift-week', people.packer, { query: { week: WEEK } });
  assert.deepEqual(team.body.users.map((u) => Object.keys(u).sort().join(',')), ['displayName,id,role', 'displayName,id,role', 'displayName,id,role', 'displayName,id,role']);
});

test('the admin can plan a packer\'s shift, and the team sees it once published', async () => {
  const shifts = [{ id: 'sh1', userId: 'p', date: '2026-12-22', from: '09:00', to: '15:00', label: 'Packing' }];
  const saved = await call('shift-schedule-save', people.admin, { method: 'POST', body: { week: WEEK, shifts, published: false } });
  assert.equal(saved.statusCode, 200);
  const draft = await call('shift-week', people.packer, { query: { week: WEEK } });
  assert.deepEqual(draft.body.schedule.shifts, []);
  assert.equal(draft.body.schedule.hidden, true);
  await call('shift-schedule-save', people.admin, { method: 'POST', body: { week: WEEK, shifts, published: true } });
  for (const who of ['packer', 'streamer', 'consultant']) {
    const r = await call('shift-week', people[who], { query: { week: WEEK } });
    assert.equal(r.body.schedule.published, true, who);
    assert.equal(r.body.schedule.shifts[0].userId, 'p', who);
  }
});

test('streamers and packers send availability, the admin reads it; consultants don\'t', async () => {
  const body = { week: WEEK, days: { '2026-12-22': { hours: [9, 10, 11] } } };
  await assert.rejects(call('shift-availability-save', people.consultant, { method: 'POST', body }), (e) => e.status === 403);
  for (const who of ['streamer', 'packer']) {
    const ok = await call('shift-availability-save', people[who], { method: 'POST', body });
    assert.equal(ok.statusCode, 200, who);
    const own = await call('shift-week', people[who], { query: { week: WEEK } });
    assert.deepEqual(own.body.mine.days['2026-12-22'].hours, [9, 10, 11], who);
    assert.deepEqual(own.body.availability, {}, who);   // never a colleague's
  }
  const all = await call('shift-week', people.admin, { query: { week: WEEK } });
  assert.deepEqual(Object.keys(all.body.availability).sort(), ['p', 's']);
});
