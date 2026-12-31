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
const answer = (op, v, query) => {
  const byId = (id) => shop.products.find((p) => p.id === id);
  if (op === 'MerchSet') {
    let p = v.identifier ? byId(v.identifier.id) : null;
    if (!p) shop.products.push(p = { id: `P${++seq}`, variants: [], media: [] });
    if (v.input.status) p.status = v.input.status;
    p.title = v.input.title;
    p.vendor = v.input.vendor ?? p.vendor ?? 'theBAE';
    p.options = v.input.productOptions.map((o) => [o.name, ...o.values.map((x) => x.name)]);
    const combos = v.input.variants.map((n) => JSON.stringify(n.optionValues));
    assert.equal(new Set(combos).size, combos.length);
    v.input.variants.forEach((n) => assert.deepEqual(n.optionValues.map((o) => o.optionName), v.input.productOptions.map((o) => o.name)));
    p.variants = v.input.variants.map((n) => {
      const was = p.variants.find((x) => x.id === n.id);
      return { id: was?.id || `V${++seq}`, item: was?.item || `I${++seq}`, qty: was?.qty ?? 0, sku: n.sku, price: n.price, option: n.optionValues[0], options: n.optionValues.map((o) => o.name).join(' / ') };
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
  if (op === 'MerchStock') return { nodes: v.ids.map((id) => { const p = byId(id); return p ? { id, status: p.status, variants: { nodes: p.variants.slice(0, Number(query.match(/variants\(first: (\d+)/)[1])).map((x) => ({ id: x.id, inventoryItem: { inventoryLevel: { quantities: [{ quantity: x.qty }] } } })) } } : null; }) };
  if (op === 'Labels') {
    byId(v.id).tags = v.tags;
    // Like the real store: a field can have a rule, and one no means none are set.
    const bad = v.fields.flatMap((f, i) => (shop.rules?.[f.key] && !shop.rules[f.key].includes(f.value) ? [{ field: ['metafields', String(i), 'value'], message: 'Value is not the correct format.' }] : []));
    if (!bad.length) byId(v.id).fields = v.fields.map((f) => [f.key, f.value]);
    return { tagsRemove: { userErrors: [] }, tagsAdd: { userErrors: [] }, ...(v.hasFields ? { metafieldsSet: { userErrors: bad } } : {}) };
  }
  if (op === 'Colls') return { collections: { nodes: copy(shop.collections) } };
  if (op === 'Join') {
    if (shop.refuseJoin) return { productUpdate: { product: null, userErrors: [{ message: 'not allowed' }] } };
    byId(v.product.id).collections = v.product.collectionsToJoin;
    return { productUpdate: { product: { id: v.product.id }, userErrors: [] } };
  }
  if (op === 'Pub') { byId(v.id).on = v.input.length; return { publishablePublish: { userErrors: shop.refuse ? [{ message: 'no' }] : [] } }; }
  if (op === 'Orders') return { orders: { nodes: copy(shop.orders), pageInfo: { hasNextPage: false } } };
  return null;
};
const fetchMock = mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const { query, variables } = JSON.parse(body);
  const op = query.match(/(?:query|mutation)\s+(\w+)/)?.[1] || '';
  shop.ops.push(op);
  const data = answer(op, variables, query);
  if (!data) assert.fail(`Unexpected request to the store: ${op || query}`);
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
});
after(() => { fetchMock.mock.restore(); mocks.forEach((m) => m.restore()); keys.forEach((k, i) => { if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i]; }); });

const now = () => new Date().toISOString();
beforeEach(() => {
  db = { app_settings: [{ id: 'shopify:bae', data: {
    locationId: 'L1', channels: [{ id: 'C1', title: 'Online Store' }, { id: 'C2', title: 'Shop' }], channelsAt: now(), labelFields: {}, labelFieldsAt: now(),
  } }] };
  shop = { products: [], ops: [], orders: [], collections: [{ id: 'COL-P', title: 'Plants', handle: 'frontpage' }, { id: 'COL-M', title: 'Merch', handle: 'merch' }] };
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

test('the brand is the vendor and a tag on the store, also when it is changed later', async () => {
  const p = await goLive();
  const of = () => [shop.products[0].vendor, shop.products[0].tags];
  assert.deepEqual(of(), ['theBAE', ['Merch', 'theBAE']]);
  const sizes = p.sizes.map((s) => ({ ...s, seen: s.stock }));
  const saved = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ brand: 'BoyGardening', sizes }) })).product;
  assert.deepEqual([saved.brand, saved.state], ['BoyGardening', 'changed']);
  await call('merch-publish', { no: 1, rev: saved.rev });
  assert.deepEqual(of(), ['BoyGardening', ['Merch', 'BoyGardening']]);
});

test('the CEO edits and makes live, but doesn\'t add, take off or delete; other roles and the other brand see nothing', async () => {
  const p = await saveNew();
  for (const a of ['merch-off', 'merch-delete']) await assert.rejects(call(a, { no: 1, rev: p.rev }, ceo), denied(403, /Only an admin/));
  await assert.rejects(call('merch-save', { product: shirt() }, ceo), denied(403, /Only an admin/));
  await assert.rejects(call('merch-list', {}, { roles: ['packer'] }, { method: 'GET' }), denied(403, /admins and the CEO/));
  await assert.rejects(call('merch-list', {}, admin, { method: 'GET', brand: 'bae-gin' }), denied(400, /theBAE/));
  await assert.rejects(call('merch-publish', { no: 1, rev: p.rev }, { roles: ['packer'] }), denied(403, /admins and the CEO/));
  assert.equal(shop.ops.length, 0);
  assert.equal((await call('merch-publish', { no: 1, rev: p.rev }, ceo)).product.state, 'live');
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

test('merch is not a species, and a brand the store\'s field refuses doesn\'t hold it back', async () => {
  const field = (key) => ({ name: key, namespace: 'custom', key, type: 'single_line_text_field', choices: null });
  db.app_settings[0].data.labelFields = { species: field('species'), brand: field('brand') };
  shop.rules = { species: ['Anthurium'], brand: ['theBAE'] };
  const ours = await goLive();
  assert.deepEqual([ours.state, ours.error, shop.products[0].fields, shop.products[0].tags], ['live', null, [['brand', 'theBAE']], ['Merch', 'theBAE']]);
  const theirs = await goLive({ brand: 'BoyGardening' });
  assert.equal(theirs.state, 'live');
  assert.match(theirs.error, /It's live, but .*brand field didn't take "BoyGardening"/);
  assert.deepEqual([shop.products[1].status, shop.products[1].on, shop.products[1].tags], ['ACTIVE', 2, ['Merch', 'BoyGardening']]);
  shop.rules.brand.push('BoyGardening');   // allowed in Shopify → the next try clears it
  assert.equal((await call('merch-publish', { no: 2, rev: theirs.rev })).product.error, null);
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

const each = (...list) => list.map(([color, label, stock, old]) => ({ color, label, stock, ...(old ? { id: old.id, seen: old.stock } : {}) }));

test('colors and sizes go up as two choices, each pair with its own stock', async () => {
  const p = await goLive({ sizes: each(['White', 'S', 1], ['White', 'M', 2], ['Black', 'S', 3], ['black', 'M', 4]) });
  const [up] = shop.products;
  assert.deepEqual(up.options, [['Color', 'White', 'Black'], ['Size', 'S', 'M']]);
  assert.deepEqual(up.variants.map((v) => [v.sku, v.options, v.qty]), [
    ['MERCH-1-WHITE-S', 'White / S', 1], ['MERCH-1-WHITE-M', 'White / M', 2], ['MERCH-1-BLACK-S', 'Black / S', 3], ['MERCH-1-BLACK-M', 'Black / M', 4],
  ]);
  assert.equal(p.state, 'live');
  up.variants[2].qty = 1;   // two black S sold
  assert.deepEqual((await list(true))[0].sizes.map((s) => s.stock), [1, 2, 1, 4]);
});

test('colors without sizes', async () => {
  await goLive({ sizes: each(['White', '', 5], ['Black', '', 6]) });
  assert.deepEqual(shop.products[0].options, [['Color', 'White', 'Black']]);
  assert.deepEqual(shop.products[0].variants.map((v) => [v.sku, v.qty]), [['MERCH-1-WHITE', 5], ['MERCH-1-BLACK', 6]]);
});

test('a color added to a live shirt keeps what was already there', async () => {
  const p = await goLive();
  const ids = shop.products[0].variants.map((v) => v.id);
  const [s, m] = p.sizes;
  const saved = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ sizes: each(['Black', 'S', 4, s], ['Black', 'M', 6, m], ['White', 'S', 7], ['White', 'M', 8]) }) })).product;
  assert.equal(saved.state, 'changed');
  assert.equal((await call('merch-publish', { no: 1, rev: saved.rev })).product.state, 'live');
  const [up] = shop.products;
  assert.deepEqual(up.variants.slice(0, 2).map((v) => v.id), ids);
  assert.deepEqual(up.variants.map((v) => [v.sku, v.options, v.qty]), [
    ['MERCH-1-S', 'Black / S', 4], ['MERCH-1-M', 'Black / M', 6], ['MERCH-1-WHITE-S', 'White / S', 7], ['MERCH-1-WHITE-M', 'White / M', 8],
  ]);
});

test('before it has been up, a color added later is in every SKU', async () => {
  const p = await saveNew();
  const saved = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ sizes: each(['Black', 'S', 4, p.sizes[0]], ['Black', 'M', 6, p.sizes[1]]) }) })).product;
  assert.deepEqual(saved.sizes.map((s) => [s.id, s.sku]), [[p.sizes[0].id, 'MERCH-1-BLACK-S'], [p.sizes[1].id, 'MERCH-1-BLACK-M']]);
});

test('color mistakes are refused', async () => {
  await assert.rejects(saveNew({ sizes: each(['White', 'S', 1], ['', 'S', 1]) }), denied(400, /Every color needs a name/));
  await assert.rejects(saveNew({ sizes: each(['White', 'S', 1], ['white', 's', 1]) }), denied(400, /same name/));
  await assert.rejects(saveNew({ sizes: Array.from({ length: 51 }, (_, i) => ({ color: `C${i}`, label: '', stock: 1 })) }), denied(400, /most is 50/));
});

test('many colors and sizes are read back in full', async () => {
  await goLive({ sizes: ['A', 'B', 'C', 'D'].flatMap((c) => ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'].map((l) => ({ color: c, label: l, stock: 2 }))) });
  await goLive();
  shop.products[0].variants[27].qty = 1;
  shop.products[1].variants[1].qty = 5;
  const [small, big] = await list(true);
  assert.deepEqual([big.sizes[27].stock, small.sizes[1].stock], [1, 5]);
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

test('merch goes in the Merch collection once; without it, it is live and says why', async () => {
  const p = await goLive();
  assert.deepEqual([shop.products[0].collections, p.error], [['COL-M'], null]);
  const sizes = p.sizes.map((s) => ({ ...s, seen: s.stock }));
  const edited = (await call('merch-save', { no: 1, rev: p.rev, product: shirt({ name: 'New name', sizes }) })).product;
  await call('merch-publish', { no: 1, rev: edited.rev });
  assert.equal(shop.ops.filter((o) => o === 'Join').length, 1);
  shop.refuseJoin = true;
  const second = await goLive({ name: 'Mug' });
  assert.equal(second.state, 'live');
  assert.match(second.error, /It's live, but not in Shopify's Merch collection: .*not allowed/);
  shop.refuseJoin = false;
  assert.equal((await call('merch-publish', { no: 2, rev: second.rev })).product.error, null);
  assert.deepEqual(shop.products[1].collections, ['COL-M']);
});

test('no Merch collection in the store: said on the product, which is live', async () => {
  shop.collections = [];
  const p = await goLive();
  assert.equal(p.state, 'live');
  assert.match(p.error, /It's live, but Shopify has no "Merch" collection/);
});
