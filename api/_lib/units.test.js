// Selling from a listing with several in stock, through the real save
// (POST /api/items) on an in-memory database.
import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';

const copy = (v) => structuredClone(v);
let rows;
let failInsert;
let onUpdate;

class Query {
  constructor(table) { this.table = table; this.filters = []; this.action = 'select'; }
  select() { return this; }
  order() { return this; }
  limit() { return this; }
  eq(k, v) { this.filters.push((r) => this.val(r, k) === v); return this; }
  is(k, v) { this.filters.push((r) => (this.val(r, k) ?? null) === v); return this; }
  in(k, vs) { this.filters.push((r) => vs.includes(this.val(r, k))); return this; }
  not(k, _op, v) { this.filters.push((r) => (this.val(r, k) ?? null) !== v); return this; }
  like(k, p) { this.filters.push((r) => String(r[k]).startsWith(p.replace(/%$/, ''))); return this; }
  update(v) { this.action = 'update'; this.payload = v; return this; }
  insert(v) { this.action = 'insert'; this.payload = v; return this; }
  maybeSingle() { this.single = true; return this; }
  val(r, k) { return k.split('->>').reduce((v, part) => v?.[part.replaceAll('"', '')], r); }
  then(ok, no) { return Promise.resolve().then(() => this.run()).then(ok, no); }
  run() {
    if (this.table !== 'inventory_items') return { data: this.single ? null : [], error: null };
    if (this.action === 'update') onUpdate?.(this.payload);
    const hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.action === 'update') hit.forEach((r) => Object.assign(r, copy(this.payload)));
    if (this.action === 'insert') {
      if (failInsert) return { data: null, error: { message: 'insert failed' } };
      for (const r of [this.payload].flat()) {
        if (rows.some((x) => x.sku === r.sku)) return { data: null, error: { code: '23505', message: 'sku' } };
        rows.push(copy(r));
      }
    }
    return { data: copy(this.single ? hit[0] || null : hit), error: null };
  }
}

let seq = 0;
const user = { id: 'x', displayName: 'Tester', roles: ['packer'], role: 'packer', brandIds: ['bae'] };
const mocks = [
  mock.module(new URL('./supabase.js', import.meta.url), { namedExports: {
    supabase: { from: (t) => new Query(t), storage: { from: () => ({ getPublicUrl: (p) => ({ data: { publicUrl: `https://files.test/${p}` } }) }) } },
    newId: () => `new-${++seq}`, requireBrand: async () => ({ user, brandId: 'bae' }), brandIdFromReq: () => 'bae',
    seesCosts: () => false, runsForSale: () => true, hasRole: () => false,
  } }),
  mock.module(new URL('./respond.js', import.meta.url), { namedExports: { wrap: (h) => h, methodNotAllowed: () => {} } }),
];
const { default: handler } = await import('../items.js');
after(() => mocks.forEach((m) => m.restore()));

const post = async (body) => {
  let out;
  await handler({ method: 'POST', query: {}, body }, { status() { return this; }, json(v) { out = v; return this; } });
  return out;
};
const save = (...items) => post({ items });
const row = (id) => rows.find((r) => r.id === id);
const units = () => rows.filter((r) => r.listingDetails?.unitOf);
const sale = (n, over = {}) => ({ id: 'L', status: 'sold', buyer: `Buyer ${n}`, shipmentBoxId: `box-${n}`, orderId: `90${n}`, salePrice: 190, ...over });

beforeEach(() => {
  failInsert = false;
  onUpdate = null;
  rows = [{
    id: 'L', brandId: 'bae', sku: 'B-ANT-B692', saleCode: 'C154', salePool: 'shopify', name: 'Mind Flayer set', status: 'available', quantity: 3,
    grossCost: 40, listingPrice: 190, deletedAt: null, shipmentBoxId: null, createdAt: '2026-12-01', photoUrls: ['p'], imageUrl: 'p',
    listingDetails: { title: 'Set', websiteTab: 'boygardening' }, shopify: { productId: 'P', qty: 3 },
  }];
});

test('one sold: a row of its own in the box, the listing stays up with one less', async () => {
  const out = await save(sale(1));
  assert.deepEqual([row('L').status, row('L').quantity, row('L').shipmentBoxId, row('L').saleCode], ['available', 2, null, 'C154']);
  const [u] = units();
  assert.deepEqual([u.sku, u.status, u.quantity, u.buyer, u.shipmentBoxId, u.salePrice, u.grossCost, u.createdAt], ['B-ANT-B692-1', 'sold', 1, 'Buyer 1', 'box-1', 190, 40, '2026-12-01']);
  // The listing's own things stay with it: its code is unique, its product is live.
  for (const k of ['saleCode', 'salePool', 'shopify', 'photoUrls']) assert.equal(u[k], undefined, k);
  assert.deepEqual(u.listingDetails.unitOf, { id: 'L', sku: 'B-ANT-B692', code: 'C154' });
  assert.deepEqual(out.changed.map((r) => r.id).sort(), ['L', u.id].sort());
  assert.ok(out.changed.every((r) => !('grossCost' in r)), 'costs stay hidden from a packer');
  assert.deepEqual(row('L').shopify, { productId: 'P', qty: 3 }, 'the store still has 3: it has to come down by itself');
});

test('a whole file at once: every buyer gets one, the last is the listing itself', async () => {
  await save(sale(1), sale(2), sale(3));
  assert.deepEqual(units().map((u) => [u.sku, u.buyer]), [['B-ANT-B692-1', 'Buyer 1'], ['B-ANT-B692-2', 'Buyer 2']]);
  assert.deepEqual([row('L').status, row('L').quantity, row('L').buyer], ['sold', 1, 'Buyer 3']);
});

test('a single plant sells exactly as before', async () => {
  row('L').quantity = 1;
  const out = await save(sale(1));
  assert.equal(rows.length, 1);
  assert.equal(row('L').status, 'sold');
  assert.equal(out.changed, undefined);
});

test('taken out of its box, it goes back on the listing', async () => {
  await save(sale(1));
  const [u] = units();
  await save({ id: u.id, status: 'listed', shipmentBoxId: null, buyer: null, orderId: null });
  assert.equal(row('L').quantity, 3);
  assert.ok(row(u.id).deletedAt);
  assert.equal(row(u.id).orderId, '901', 'still names its order, so reading it again sells nothing');
  // Its SKU isn't used twice.
  await save(sale(2));
  assert.equal(units().at(-1).sku, 'B-ANT-B692-2');
});

test('taken out after the listing sold out, it is a plant of its own', async () => {
  await save(sale(1), sale(2), sale(3));
  const [u] = units();
  await save({ id: u.id, status: 'listed', shipmentBoxId: null });
  assert.deepEqual([row(u.id).status, row(u.id).deletedAt], ['listed', null]);
  assert.equal(row('L').quantity, 1);
});

test('a stale screen can\'t put sold ones back', async () => {
  await save(sale(1));
  // A whole-row save from a copy loaded before the sale: the name goes in, the count doesn't.
  await save({ id: 'L', name: 'New name', quantity: 3 });
  assert.deepEqual([row('L').name, row('L').quantity], ['New name', 2]);
  await assert.rejects(save({ id: 'L', quantity: 10, quantityFrom: 3 }), (e) => e.status === 409 && /C154 has 2 in stock now/.test(e.message));
  assert.equal(row('L').quantity, 2);
  await save({ id: 'L', quantity: 10, quantityFrom: 2 });
  assert.equal(row('L').quantity, 10);
  assert.ok(!('quantityFrom' in row('L')));
  for (const bad of [0, -1, 1.5, 1000, 'x']) await assert.rejects(save({ id: 'L', quantity: bad, quantityFrom: 10 }), (e) => e.status === 400);
});

test('two screens selling at once each get their own', async () => {
  let once = true;
  onUpdate = (p) => { if (once && p.quantity === 2) { once = false; row('L').quantity = 2; } };   // someone else just took one
  await save(sale(1));
  assert.equal(row('L').quantity, 1);
  assert.equal(units().length, 1);
});

test('if its row can\'t be made, the count goes back', async () => {
  failInsert = true;
  await assert.rejects(save(sale(1)), /insert failed/);
  assert.deepEqual([row('L').quantity, row('L').status, rows.length], [3, 'available', 1]);
});

test('the packer puts one of several on a placeholder line', async () => {
  rows.push({ id: 'ph', brandId: 'bae', sku: 'UNMATCHED-P1-1', lotKind: 'unmatched', status: 'sold', quantity: 1, shipmentBoxId: 'up1|a', packedAt: null, deletedAt: null, salePrice: 50, buyer: 'Buyer 9', name: 'set' });
  const out = await post({ action: 'link-to-line', plantId: 'L', lineId: 'ph' });
  const [u] = units();
  assert.deepEqual([out.plantId, out.sku], [u.id, 'B-ANT-B692-1']);
  assert.deepEqual([u.buyer, u.shipmentBoxId, u.salePrice], ['Buyer 9', 'up1|a', 50]);
  assert.equal(row('L').quantity, 2);
  assert.ok(row('ph').deletedAt);
});
