import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';

// The Website list's Anthurium tabs on the server: pool-set puts anthuriums in
// one, and no other save can change it (websiteTab.js, pool.js poolSet, POST
// /api/items).
let db;
let hooks;   // { beforeUpdate(row, patch) } — another screen saving in between
let failRead;
const get = (row, key) => key.split('->>').reduce((v, k) => v?.[k.replaceAll('"', '')], row) ?? null;
class Query {
  constructor(table) { this.table = table; this.filters = []; this.action = 'select'; }
  select(cols) { this.cols = cols; return this; }
  order() { return this; }
  limit(n) { this.max = n; return this; }
  range() { return this; }
  gt(k, v) { this.filters.push((r) => get(r, k) > v); return this; }
  eq(k, v) { this.filters.push((r) => get(r, k) === v); return this; }
  neq(k, v) { this.filters.push((r) => get(r, k) !== v); return this; }
  is(k, v) { this.filters.push((r) => get(r, k) === v); return this; }
  in(k, vs) { this.filters.push((r) => vs.includes(get(r, k))); return this; }
  not(k, _op, v) { this.tabRead ||= k.includes('websiteTab'); this.filters.push((r) => get(r, k) !== v); return this; }
  update(p) { this.action = 'update'; this.payload = p; return this; }
  upsert(p) { this.action = 'upsert'; this.payload = p; return this; }
  insert(p) { this.action = 'insert'; this.payload = p; return this; }
  maybeSingle() { this.single = true; return this; }
  then(ok, no) { return Promise.resolve().then(() => this.run()).then(ok, no); }
  run() {
    const rows = db[this.table] ||= [];
    if (this.tabRead && failRead) return { data: null, error: { message: 'timeout' } };
    if (this.action === 'insert' || this.action === 'upsert') {
      for (const p of [this.payload].flat()) {
        const at = rows.findIndex((r) => r.id === p.id);
        if (at >= 0) Object.assign(rows[at], structuredClone(p)); else rows.push(structuredClone(p));
      }
      return { data: null, error: null };
    }
    if (this.action === 'update' && hooks.beforeUpdate) for (const r of rows) hooks.beforeUpdate(r, this.payload);
    let hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.action === 'update') for (const r of hit) Object.assign(r, structuredClone(this.payload));
    if (this.max) hit = hit.slice(0, this.max);
    const out = hit.map((r) => structuredClone(r));
    return { data: this.single ? out[0] || null : out, error: null };
  }
}
const admin = { id: 'a', displayName: 'Ann', role: 'admin' };
const ceo = { id: 'n', displayName: 'Nigel', role: 'ceo' };
let who = admin;
const mocks = [
  mock.module(new URL('./supabase.js', import.meta.url), {
    namedExports: {
      supabase: { from: (t) => new Query(t), storage: { from: () => ({ getPublicUrl: (p) => ({ data: { publicUrl: `https://files/${p}` } }) }) } },
      requireBrand: async () => ({ user: who, brandId: 'bae' }), brandIdFromReq: () => 'bae', newId: () => `n${Math.random()}`,
      seesCosts: () => true, runsForSale: (u) => ['admin', 'ceo'].includes(u.role), hasRole: (u, r) => u.role === r,
      requireAdmin: async () => admin, rolesOf: (u) => [u.role],
    },
  }),
  mock.module(new URL('./respond.js', import.meta.url), { namedExports: { wrap: (h) => h, methodNotAllowed: (res) => res.status(405).json({}) } }),
];
const synced = [];
mocks.push(mock.module(new URL('./shopify.js', import.meta.url), {
  namedExports: {
    shopifyConfig: () => ({ shop: 'test' }), shopifyPublicState: async () => ({}), pullShopifyOrders: async () => ({}),
    dismissShopifyProblems: async () => {}, eventHolds: () => false, retireShopifyListing: async () => {},
    reconcileShopify: async (_b, { itemIds }) => { synced.push(...itemIds); return {}; },
  },
}));
const { default: handler } = await import('../items.js');
const { ANTHURIUM_TABS, LABELS, brandOf, isAnthurium, speciesOf } = await import('./websiteTab.js');
const client = await import('../../src/forsale/websiteTabs.js');
after(() => mocks.forEach((m) => m.restore()));

const call = async (body, user = admin) => {
  who = user;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
  await handler({ method: 'POST', body, query: {}, headers: {} }, res);
  return res.body;
};
const row = (id) => db.inventory_items.find((r) => r.id === id);
const plant = (id, over = {}) => ({
  id, sku: `B-ANT-${id}`, variety: 'Anthurium', name: `Plant ${id}`, brandId: 'bae', status: 'available', deletedAt: null, shipmentBoxId: null,
  salePool: null, saleCode: null, poolAddedAt: null, listingDetails: null, modifiedAt: '2026-12-25T20:00:00.000+00:00', shopify: null, ...over,
});

beforeEach(() => {
  hooks = {}; failRead = false; synced.length = 0;
  db = {
    app_settings: [{ id: 'salecodes:bae', brandId: 'bae', data: { series: 'C', startedAt: '2026-12-01T00:00:00Z' } }],
    inventory_items: [
      plant('1'), plant('2', { modifiedAt: null }),
      plant('3', { salePool: 'palmstreet', saleCode: 'C5', poolAddedAt: 'then', listingDetails: { title: 'Drogon', confirmed: { by: 'Nigel' } } }),
      plant('4', { salePool: 'shopify', saleCode: 'C6', poolAddedAt: 'then', listingDetails: { title: 'Red Queen', websiteTab: 'florain' } }),
      plant('5', { salePool: 'shopify', saleCode: 'C7', poolAddedAt: 'then' }),
    ],
  };
});

test('the app and the server know the same tabs', () => {
  assert.deepEqual(client.ANTHURIUM_TABS.map((t) => t.id), ANTHURIUM_TABS);
  for (const variety of ['Anthurium', ' anthurium', 'Begonia', 'Alocasia', '', null]) assert.equal(isAnthurium({ variety }), client.isAnthurium({ variety }), String(variety));
});

test('the app shows the species and brand the server sends', () => {
  const sellers = new Map([['s', { id: 's', name: 'Sunny spot' }], ['l', { id: 'l', name: 'Linda' }]]);
  for (const variety of ['Anthurium', ' anthurium', 'Begonia', 'Philodendron', 'Monstera', 'Alocasia', 'Hoya', '', null]) {
    for (const source of [null, 'Florain', 'Florian', 'Equator', 'Thai order']) for (const sellerId of [null, 's', 'l', 'gone']) {
      for (const websiteTab of [undefined, ...ANTHURIUM_TABS, 'nope']) {
        const i = { variety, source, sellerId, listingDetails: websiteTab ? { websiteTab } : null };
        assert.deepEqual([speciesOf(i), brandOf(i, sellers)], [client.speciesOf(i), client.brandOf(i, sellers)], JSON.stringify(i));
      }
    }
  }
  assert.deepEqual(LABELS, [...client.PLANT_TABS.filter((t) => t.id !== 'rest').map((t) => t.label), ...client.ANTHURIUM_TABS.map((t) => t.brand)]);
});

test('other types of plant scanned along join the website with no tab stored, codes still in scan order', async () => {
  db.inventory_items.push(plant('8', { variety: 'Begonia', listingDetails: { title: 'Rex' } }));
  const r = await call({ action: 'pool-set', itemIds: ['1', '8', '2'], pool: 'shopify', websiteTab: 'equator' });
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(row('8').listingDetails, { title: 'Rex' });
  assert.equal(row('8').salePool, 'shopify');
  assert.deepEqual([row('1').listingDetails.websiteTab, row('2').listingDetails.websiteTab], ['equator', 'equator']);
  assert.deepEqual([row('1').saleCode, row('8').saleCode, row('2').saleCode], ['C8', 'C9', 'C10']);
});

test('plants scanned into a tab join the website there, coded in scan order', async () => {
  const r = await call({ action: 'pool-set', itemIds: ['2', '1', '3'], pool: 'shopify', websiteTab: 'equator' });
  assert.deepEqual(r.skipped, []);
  for (const id of ['1', '2', '3']) { assert.equal(row(id).salePool, 'shopify'); assert.equal(row(id).listingDetails.websiteTab, 'equator'); }
  assert.deepEqual([row('2').saleCode, row('1').saleCode, row('3').saleCode], ['C8', 'C9', 'C5']);
  // The rest of the listing details stays: the name, the CEO's check.
  assert.deepEqual(row('3').listingDetails, { title: 'Drogon', confirmed: { by: 'Nigel' }, websiteTab: 'equator' });
  assert.deepEqual(synced.sort(), ['1', '2', '3']);
});

test('moving between tabs changes nothing else here, and the store follows (its brand)', async () => {
  await call({ action: 'pool-set', itemIds: ['4', '5'], pool: 'shopify', websiteTab: 'sunnyspot' });
  assert.deepEqual(row('4').listingDetails, { title: 'Red Queen', websiteTab: 'sunnyspot' });
  assert.deepEqual(row('5').listingDetails, { websiteTab: 'sunnyspot' });
  assert.deepEqual([row('4').saleCode, row('4').poolAddedAt, row('4').salePool], ['C6', 'then', 'shopify']);
  assert.deepEqual(synced.sort(), ['4', '5']);
});

test('without a tab nothing is stored: the plant sorts itself', async () => {
  await call({ action: 'pool-set', itemIds: ['1', '3'], pool: 'shopify' });
  assert.equal(row('1').listingDetails, null);
  assert.deepEqual(row('3').listingDetails, { title: 'Drogon', confirmed: { by: 'Nigel' } });
  assert.deepEqual(synced.sort(), ['1', '3']);
});

test('only an admin, only a real tab, only on the website', async () => {
  const before = structuredClone(db.inventory_items);
  await assert.rejects(call({ action: 'pool-set', itemIds: ['4'], pool: 'shopify', websiteTab: 'other' }, ceo), { status: 403 });
  await assert.rejects(call({ action: 'pool-set', itemIds: ['1'], pool: 'shopify', websiteTab: 'nope' }), { status: 400 });
  await assert.rejects(call({ action: 'pool-set', itemIds: ['1'], pool: 'palmstreet', websiteTab: 'equator' }), { status: 400 });
  assert.deepEqual(db.inventory_items, before);
});

test('a name saved on another screen in the same moment is kept', async () => {
  let once = true;
  hooks.beforeUpdate = (r, patch) => {
    if (r.id !== '3' || !once || !patch.listingDetails) return;
    once = false;
    r.listingDetails = { ...r.listingDetails, title: 'Drogon x Hucci' };
    r.modifiedAt = '2026-12-25T21:00:00.000+00:00';
  };
  await call({ action: 'pool-set', itemIds: ['3'], pool: 'shopify', websiteTab: 'equator' });
  assert.deepEqual(row('3').listingDetails, { title: 'Drogon x Hucci', confirmed: { by: 'Nigel' }, websiteTab: 'equator' });
});

test('an ordinary save cannot drop, change or invent a tab', async () => {
  // From a copy made before the plant was put in its tab.
  await call({ items: [{ id: '4', name: 'Renamed', listingDetails: null }] });
  assert.equal(row('4').name, 'Renamed');
  assert.deepEqual(row('4').listingDetails, { websiteTab: 'florain' });
  // From one made when it was in another.
  await call({ items: [{ id: '4', listingDetails: { title: 'New name', websiteTab: 'equator' } }] });
  assert.deepEqual(row('4').listingDetails, { title: 'New name', websiteTab: 'florain' });
  await call({ items: [{ id: '5', listingDetails: { title: 'X', websiteTab: 'equator' } }] });
  assert.deepEqual(row('5').listingDetails, { title: 'X' });
  // One that doesn't touch the details leaves them alone.
  await call({ items: [{ id: '4', listingPrice: 40 }] });
  assert.deepEqual(row('4').listingDetails, { title: 'New name', websiteTab: 'florain' });
  assert.equal(row('4').listingPrice, 40);
});

test('if the stored tabs cannot be read, the save goes through as sent', async () => {
  failRead = true;
  await call({ items: [{ id: '4', listingDetails: { title: 'Y', websiteTab: 'florain' } }] });
  assert.deepEqual(row('4').listingDetails, { title: 'Y', websiteTab: 'florain' });
});
