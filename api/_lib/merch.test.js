// Merch on theBAE's website: what's saved, what goes up and when, how sales
// come back into the stock, and how an order's merch line lands in a box.
import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';

const copy = (v) => structuredClone(v);
let db;     // { app_settings: [], inventory_items: [], … }
let shop;   // the pretend store
let seq = 0;
let clock = 0;

class Query {
  constructor(table) { this.table = table; this.filters = []; this.action = 'select'; }
  select() { return this; }
  range() { return this; }
  limit() { return this; }
  order() { return this; }
  or() { return this; }
  value(row, key) { return key.split('->>').reduce((v, part) => v?.[part.replaceAll('"', '')], row); }
  eq(k, v) { this.filters.push((r) => this.value(r, k) === v); return this; }
  is(k, v) { this.filters.push((r) => (this.value(r, k) ?? null) === v); return this; }
  in(k, vs) { this.filters.push((r) => vs.includes(this.value(r, k))); return this; }
  not(k, _op, v) { this.filters.push((r) => (this.value(r, k) ?? null) !== v); return this; }
  like(k, p) { this.filters.push((r) => String(this.value(r, k) || '').startsWith(p.replace(/%$/, ''))); return this; }
  ilike() { this.filters.push(() => false); return this; }
  insert(v) { this.action = 'insert'; this.payload = v; return this; }
  upsert(v) { this.action = 'upsert'; this.payload = v; return this; }
  update(v) { this.action = 'update'; this.payload = v; return this; }
  delete() { this.action = 'delete'; return this; }
  maybeSingle() { this.single = true; return this; }
  then(ok, no) { return Promise.resolve().then(() => this.run()).then(ok, no); }
  run() {
    const rows = db[this.table] ||= [];
    let hit = rows.filter((r) => this.filters.every((f) => f(r)));
    const had = rows.find((r) => r.id === this.payload?.id);
    if (this.action === 'insert') {
      if (had) return { data: null, error: { code: '23505', message: 'duplicate' } };
      rows.push(copy(this.payload)); hit = [rows.at(-1)];
    } else if (this.action === 'upsert') {
      if (had) Object.assign(had, copy(this.payload)); else rows.push(copy(this.payload));
    } else if (this.action === 'update') hit.forEach((r) => Object.assign(r, copy(this.payload), this.payload.updatedAt ? { updatedAt: `t${++clock}` } : {}));
    else if (this.action === 'delete') db[this.table] = rows.filter((r) => !hit.includes(r));
    return { data: copy(this.single ? hit[0] || null : hit), error: null };
  }
}

const roles = (u) => u.roles;
const mocks = [
  mock.module(new URL('./supabase.js', import.meta.url), { namedExports: {
    supabase: { from: (t) => new Query(t), storage: { from: () => ({ upload: async () => ({ error: null }) }) } },
    newId: () => `id-${++seq}`,
    hasRole: (u, r) => roles(u).includes(r),
    runsForSale: (u) => roles(u).some((r) => r === 'admin' || r === 'ceo'),
  } }),
  mock.module(new URL('./itemPhotos.js', import.meta.url), { namedExports: { PHOTO_BUCKET: 'photos', photoPublicUrl: (p) => `https://files.test/${p}` } }),
  mock.module(new URL('./fetchAll.js', import.meta.url), { namedExports: { fetchAllById: async (build) => (await build()).data } }),
];
const keys = ['SHOPIFY_SHOP_BAE', 'SHOPIFY_ADMIN_TOKEN_BAE', 'SHOPIFY_CLIENT_ID_BAE', 'SHOPIFY_CLIENT_SECRET_BAE'];
const old = keys.map((k) => process.env[k]);
[process.env.SHOPIFY_SHOP_BAE, process.env.SHOPIFY_ADMIN_TOKEN_BAE] = ['unit-test-shop', 'unit-test-token'];
delete process.env.SHOPIFY_CLIENT_ID_BAE; delete process.env.SHOPIFY_CLIENT_SECRET_BAE;

const { handleMerch } = await import('./merch.js');
const { pullShopifyOrders } = await import('./shopify.js');

// A small store: productSet, stock with "changing from", status, channels.
const answer = (op, v) => {
  const byId = (id) => shop.products.find((p) => p.id === id);
  if (op === 'MerchSet') {
    let p = v.identifier ? byId(v.identifier.id) : null;
    if (!p) shop.products.push(p = { id: `P${++seq}`, variants: [], media: [] });
    if (v.input.status) p.status = v.input.status;
    p.title = v.input.title;
    p.variants = v.input.variants.map((n) => {
      const was = p.variants.find((x) => x.id === n.id);
      return { id: was?.id || `V${++seq}`, item: was?.item || `I${++seq}`, qty: was?.qty ?? 0, sku: n.sku, price: n.price, option: n.optionValues[0] };
    });
    if (v.input.files) p.media = v.input.files.map((f) => f.id || `M${++seq}`);
    return { productSet: { userErrors: [], product: { id: p.id, status: p.status, variants: { nodes: p.variants.map((x) => ({ id: x.id, sku: x.sku, inventoryItem: { id: x.item } })) }, media: { nodes: p.media.map((id) => ({ id })) } } } };
  }
  if (op === 'Qty') {
    const q = v.input.quantities[0];
    const at = shop.products.flatMap((p) => p.variants).find((x) => x.item === q.inventoryItemId);
    if (shop.beforeQty) { shop.beforeQty(at); shop.beforeQty = null; }
    if (q.changeFromQuantity != null && q.changeFromQuantity !== at.qty) return { inventorySetQuantities: { userErrors: [{ code: 'CHANGE_FROM_QUANTITY_STALE', message: 'stale' }] } };
    at.qty = q.quantity;
    return { inventorySetQuantities: { userErrors: [] } };
  }
  if (op === 'St') { byId(v.product.id).status = v.product.status; return { productUpdate: { product: v.product, userErrors: [] } }; }
  if (op === 'MerchStock') return { nodes: v.ids.map((id) => { const p = byId(id); return p ? { id, status: p.status, variants: { nodes: p.variants.map((x) => ({ id: x.id, inventoryItem: { inventoryLevel: { quantities: [{ quantity: x.qty }] } } })) } } : null; }) };
  if (op === 'Labels') { byId(v.id).tags = v.tags; return { tagsRemove: { userErrors: [] }, tagsAdd: { userErrors: [] } }; }
  if (op === 'Pub') { byId(v.id).on = v.input.length; return { publishablePublish: { userErrors: shop.refuse ? [{ message: 'no' }] : [] } }; }
  if (op === 'Orders') return { orders: { nodes: copy(shop.orders), pageInfo: { hasNextPage: false } } };
  return null;
};
const fetchMock = mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const { query, variables } = JSON.parse(body);
  const op = query.match(/(?:query|mutation)\s+(\w+)/)?.[1] || '';
  shop.ops.push(op);
  const data = answer(op, variables);
  if (!data) assert.fail(`Unexpected request to the store: ${op || query}`);
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
});
after(() => { fetchMock.mock.restore(); mocks.forEach((m) => m.restore()); keys.forEach((k, i) => { if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i]; }); });

const now = () => new Date().toISOString();
beforeEach(() => {
  db = { app_settings: [{ id: 'shopify:bae', data: {
    locationId: 'L1', channels: [{ id: 'C1', title: 'Online Store' }, { id: 'C2', title: 'Shop' }], channelsAt: now(), labelFields: {}, labelFieldsAt: now(),
  } }] };
  shop = { products: [], ops: [], orders: [] };
});

const admin = { displayName: 'Ada', roles: ['admin'] };
const ceo = { displayName: 'Cee', roles: ['ceo'] };
async function call(action, body = {}, user = admin, { method = 'POST', query = {}, brand = 'bae' } = {}) {
  let out;
  const res = { status: () => ({ json: (d) => { out = d; } }) };
  await handleMerch(action, { method, body, query }, res, user, brand);
  return out;
}
const list = async (stock) => (await call('merch-list', {}, admin, { method: 'GET', query: stock ? { stock: '1' } : {} })).products;
const photo = 'https://files.test/merch/bae/a.jpg';
const shirt = (over = {}) => ({ name: 'Shirt', price: 35, brand: 'theBAE', description: 'Soft', photos: [photo], sizes: [{ label: 'S', stock: 4 }, { label: 'M', stock: 6 }], ...over });
const saveNew = async (over) => (await call('merch-save', { product: shirt(over) })).product;
const goLive = async (over) => { const p = await saveNew(over); return (await call('merch-publish', { no: p.no, rev: p.rev })).product; };
const denied = (status, what) => (e) => e.status === status && what.test(e.message);

test('saving never touches the store; making it live puts up exactly what was saved', async () => {
  const p = await saveNew();
  assert.deepEqual([p.no, p.state, p.sizes.map((s) => s.sku)], [1, 'new', ['MERCH-1-S', 'MERCH-1-M']]);
  assert.equal(shop.ops.length, 0);
  const live = (await call('merch-publish', { no: 1, rev: p.rev })).product;
  assert.equal(live.state, 'live');
  assert.equal(shop.products.length, 1);
  const up = shop.products[0];
  assert.deepEqual([up.status, up.title, up.on, up.tags], ['ACTIVE', 'Shirt', 2, ['Merch', 'theBAE']]);
  assert.deepEqual(up.variants.map((v) => [v.sku, v.price, v.qty, v.option.optionName, v.option.name]), [['MERCH-1-S', '35.00', 4, 'Size', 'S'], ['MERCH-1-M', '35.00', 6, 'Size', 'M']]);
});

test('without sizes it is one plain product', async () => {
  await goLive({ sizes: [{ label: '', stock: 9 }] });
  assert.deepEqual(shop.products[0].variants.map((v) => [v.sku, v.qty, v.option.name]), [['MERCH-1', 9, 'Default Title']]);
});

test('an edit to a live product waits for an admin, and updates the same product', async () => {
  const p = await goLive();
  const sizes = p.sizes.map((s) => ({ id: s.id, label: s.label, stock: s.stock, seen: s.stock }));
  shop.ops = [];
  const edited = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ name: 'Better shirt', sizes }) }, ceo)).product;
  assert.equal(edited.state, 'changed');
  assert.deepEqual([shop.ops.length, shop.products[0].title], [0, 'Shirt']);
  await assert.rejects(call('merch-publish', { no: 1, rev: p.rev }), denied(409, /another screen/));
  assert.equal((await call('merch-publish', { no: 1, rev: edited.rev })).product.state, 'live');
  assert.deepEqual([shop.products.length, shop.products[0].title], [1, 'Better shirt']);
});

test('the CEO edits only; other roles and the other brand see nothing', async () => {
  const p = await saveNew();
  for (const a of ['merch-publish', 'merch-off', 'merch-delete']) await assert.rejects(call(a, { no: 1, rev: p.rev }, ceo), denied(403, /Only an admin/));
  await assert.rejects(call('merch-save', { product: shirt() }, ceo), denied(403, /Only an admin/));
  await assert.rejects(call('merch-list', {}, { roles: ['packer'] }, { method: 'GET' }), denied(403, /admins and the CEO/));
  await assert.rejects(call('merch-list', {}, admin, { method: 'GET', brand: 'bae-gin' }), denied(400, /theBAE/));
  assert.equal(shop.ops.length, 0);
});

test('it needs a price and a photo to go live', async () => {
  const p = await saveNew({ price: null, photos: [] });
  await assert.rejects(call('merch-publish', { no: 1, rev: p.rev }), denied(409, /a price and a photo/));
  assert.equal(shop.products.length, 0);
});

test('sales on the store come off the stock, also while someone is editing it', async () => {
  const p = await goLive();
  shop.products[0].variants[0].qty = 3;   // one S sold
  const [seen] = await list(true);
  assert.deepEqual([seen.sizes.map((s) => s.stock), seen.state], [[3, 6], 'live']);
  // A form opened before the sale: 10 more S came in (4 → 14).
  const [s, m] = p.sizes;
  const saved = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ sizes: [{ id: s.id, label: 'S', stock: 14, seen: 4 }, { id: m.id, label: 'M', stock: 6, seen: 6 }] }) })).product;
  assert.equal(saved.sizes[0].stock, 13);
  await call('merch-publish', { no: 1, rev: saved.rev });
  assert.equal(shop.products[0].variants[0].qty, 13);
});

test('one that sells in the middle of an update is not oversold', async () => {
  const p = await goLive();
  const [s, m] = p.sizes;
  const saved = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ sizes: [{ id: s.id, label: 'S', stock: 10, seen: 4 }, { id: m.id, label: 'M', stock: 6, seen: 6 }] }) })).product;
  shop.beforeQty = (v) => { v.qty -= 1; };
  await assert.rejects(call('merch-publish', { no: 1, rev: saved.rev }), denied(409, /sold on the website just now/));
  assert.equal(shop.products[0].variants[0].qty, 3);
  assert.equal((await list())[0].sizes[0].stock, 9);
  assert.equal((await call('merch-publish', { no: 1, rev: saved.rev })).product.state, 'live');
  assert.equal(shop.products[0].variants[0].qty, 9);
});

test('looking at the list while one is going up does not count our own change as sales', async () => {
  const p = await goLive();
  const [s, m] = p.sizes;
  const saved = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ sizes: [{ id: s.id, label: 'S', stock: 10, seen: 4 }, { id: m.id, label: 'M', stock: 6, seen: 6 }] }) })).product;
  let peek;
  shop.beforeQty = (v) => { v.qty = 4; peek = list(true); };
  await call('merch-publish', { no: 1, rev: saved.rev });
  await peek;
  assert.deepEqual((await list(true))[0].sizes.map((x) => x.stock), [10, 6]);
});

test('a publish that breaks halfway says so and the next try uses the same product', async () => {
  const p = await saveNew();
  shop.refuse = true;
  await assert.rejects(call('merch-publish', { no: 1, rev: p.rev }), /didn't put it on/);
  const [half] = await list();
  assert.notEqual(half.state, 'live');
  assert.match(half.error, /didn't put it on/);
  shop.refuse = false;
  const done = (await call('merch-publish', { no: 1, rev: p.rev })).product;
  assert.deepEqual([done.state, done.error, shop.products.length], ['live', null, 1]);
});

test('taking off, deleting, and one deleted in Shopify', async () => {
  await goLive();
  assert.equal((await call('merch-off', { no: 1 })).product.state, 'off');
  assert.equal(shop.products[0].status, 'DRAFT');
  await call('merch-delete', { no: 1 });
  assert.equal(shop.products[0].status, 'ARCHIVED');
  assert.deepEqual(await list(), []);
  assert.equal((await goLive()).no, 2);   // a number is never used twice
  shop.products = [];
  assert.equal((await list(true))[0].state, 'new');
});

test('size mistakes are refused', async () => {
  await assert.rejects(saveNew({ sizes: [{ label: 'S', stock: 1 }, { label: 's', stock: 1 }] }), denied(400, /same name/));
  await assert.rejects(saveNew({ sizes: [{ label: 'S', stock: 1 }, { label: '', stock: 1 }] }), denied(400, /needs a name/));
  assert.deepEqual((await saveNew({ photos: ['https://elsewhere.test/x.jpg'] })).photos, []);
});

test('a merch line in an order goes in the box as merch, not as a missing plant', async () => {
  const line = (id, sku, name, n) => ({ id, sku, name, quantity: n, currentQuantity: n, discountedTotalSet: { shopMoney: { amount: '70' } } });
  shop.orders = [{
    id: 'O1', name: '#1001', number: 1001, createdAt: now(), processedAt: now(), updatedAt: now(), displayFinancialStatus: 'PAID', cancelledAt: null, test: false,
    email: 'buyer@example.test', shippingAddress: { name: 'Test Buyer', address1: '1 Test St', city: 'Test City', provinceCode: 'CA', zip: '90000', countryCodeV2: 'US' },
    totalShippingPriceSet: { shopMoney: { amount: '0' } }, shippingLines: { nodes: [] }, lineItems: { nodes: [line('LI1', 'MERCH-1-S', 'Shirt - S', 2)] },
  }];
  db.inventory_items = [];
  const r = await pullShopifyOrders('bae', { force: true, user: admin });
  const [row] = db.inventory_items;
  assert.deepEqual([row.name, row.quantity, row.shopify.merch, row.lotKind, !!row.shipmentBoxId], ['Shirt - S', 2, 'MERCH-1-S', 'unmatched', true]);
  assert.deepEqual(r.placeholderIds || [], []);
  assert.deepEqual(db.app_settings.find((s) => s.id === 'shopify:bae').data.problems || [], []);
  await pullShopifyOrders('bae', { force: true, user: admin });
  assert.equal(db.inventory_items.length, 1);
  const { isOpenPlantLine } = await import('../../src/packing/placeholderLink.js');
  const { needsTag } = await import('../../src/packing/tagList.js');
  assert.equal(isOpenPlantLine(row), false);
  assert.equal(needsTag({ ...row, salePrice: 150 }), false);
});
