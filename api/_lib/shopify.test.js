import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';

const copy = (value) => structuredClone(value);
let current;

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.action = 'select';
  }
  select() { return this; }
  range() { return this; }
  or() { this.filters.push((row) => row.salePool === 'shopify' || row.shopify != null); return this; }
  eq(key, value) { this.filters.push((row) => this.value(row, key) === value); return this; }
  is(key, value) { this.filters.push((row) => (this.value(row, key) ?? null) === value); return this; }
  in(key, values) { this.filters.push((row) => values.includes(this.value(row, key))); return this; }
  not(key, _operator, value) { this.filters.push((row) => (this.value(row, key) ?? null) !== value); return this; }
  like(key, pattern) { this.filters.push((row) => String(this.value(row, key) || '').startsWith(pattern.replace(/%$/, ''))); return this; }
  insert(value) { this.action = 'insert'; this.payload = value; return this; }
  upsert(value) { this.action = 'upsert'; this.payload = value; return this; }
  update(value) { this.action = 'update'; this.payload = value; return this; }
  delete() { this.action = 'delete'; return this; }
  maybeSingle() { this.single = true; return this; }
  value(row, key) { return key.split('->>').reduce((value, part) => value?.[part.replaceAll('"', '')], row); }
  then(resolve, reject) { return Promise.resolve().then(() => this.execute()).then(resolve, reject); }
  execute() {
    const rows = current.tables[this.table] ||= [];
    let matches = rows.filter((row) => this.filters.every((matches) => matches(row)));
    if (this.action === 'insert') {
      if (rows.some((row) => row.id === this.payload.id)) return { data: null, error: { code: '23505' } };
      rows.push(copy(this.payload));
      matches = [rows.at(-1)];
    } else if (this.action === 'upsert') {
      const row = rows.find((row) => row.id === this.payload.id);
      if (row) Object.assign(row, copy(this.payload));
      else rows.push(copy(this.payload));
      matches = [row || rows.at(-1)];
    } else if (this.action === 'update') {
      for (const row of matches) Object.assign(row, copy(this.payload));
      if (this.table === 'inventory_items') current.inventoryWrites.push(copy(this.payload));
    } else if (this.action === 'delete') {
      current.tables[this.table] = rows.filter((row) => !matches.includes(row));
    }
    return { data: copy(this.single ? matches[0] || null : matches), error: null };
  }
}

const supabaseMock = mock.module(new URL('./supabase.js', import.meta.url), {
  namedExports: { supabase: { from: (table) => new Query(table) }, newId: () => `row-${++current.seq}` },
});
const fetchAllMock = mock.module(new URL('./fetchAll.js', import.meta.url), {
  namedExports: { fetchAllById: async (build) => {
    const { data, error } = await build();
    if (error) throw new Error(error.message);
    return data;
  } },
});
const envKeys = ['SHOPIFY_SHOP_BAE', 'SHOPIFY_ADMIN_TOKEN_BAE', 'SHOPIFY_CLIENT_ID_BAE', 'SHOPIFY_CLIENT_SECRET_BAE', 'SHOPIFY_API_VERSION'];
const oldEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
process.env.SHOPIFY_SHOP_BAE = 'unit-test-shop';
process.env.SHOPIFY_ADMIN_TOKEN_BAE = 'unit-test-token';
process.env.SHOPIFY_API_VERSION = '2026-10';
delete process.env.SHOPIFY_CLIENT_ID_BAE;
delete process.env.SHOPIFY_CLIENT_SECRET_BAE;
const { pullShopifyOrders, reconcileShopify, labelFieldsOf, labelsFor, channelsOf, missingChannels, desiredListing } = await import('./shopify.js');
after(() => {
  for (const [key, value] of Object.entries(oldEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  supabaseMock.restore();
  fetchAllMock.restore();
});

function plant(overrides = {}) {
  return {
    id: 'plant-1', brandId: 'bae', sku: 'B-PLANT-1', status: 'available',
    deletedAt: null, shipmentBoxId: null, packedAt: null, notes: '', shopify: {},
    ...overrides,
  };
}

function order(overrides = {}) {
  return {
    id: 'gid://shopify/Order/1', name: '#1001', number: 1001,
    createdAt: '2026-11-18T12:00:00Z', processedAt: '2026-11-18T12:00:00Z', updatedAt: '2026-11-18T12:00:00Z',
    displayFinancialStatus: 'PAID', cancelledAt: null, test: false, email: 'buyer@example.test',
    shippingAddress: { name: 'Test Buyer', address1: '1 Test St', city: 'Test City', provinceCode: 'CA', zip: '90000', countryCodeV2: 'US' },
    totalShippingPriceSet: { shopMoney: { amount: '10' } }, shippingLines: { nodes: [] },
    lineItems: { nodes: [{ sku: 'B-PLANT-1', name: 'Test plant', quantity: 1, currentQuantity: 1, discountedTotalSet: { shopMoney: { amount: '200' } } }] },
    ...overrides,
  };
}

function soldPlant(overrides = {}) {
  return plant({
    status: 'sold', shipmentBoxId: 'box-1', orderId: '#1001',
    shopify: { orderGid: 'gid://shopify/Order/1', orderName: '#1001' }, ...overrides,
  });
}

function fulfillmentOrder(overrides = {}) {
  return {
    name: '#1001', displayFinancialStatus: 'PAID', cancelledAt: null,
    fulfillmentOrders: {
      pageInfo: { hasNextPage: false },
      nodes: [{ id: 'gid://shopify/FulfillmentOrder/1', status: 'OPEN', lineItems: {
        pageInfo: { hasNextPage: false },
        nodes: [{ id: 'gid://shopify/FulfillmentOrderLineItem/1', remainingQuantity: 1, lineItem: { sku: 'B-PLANT-1' } }],
      } }],
    },
    ...overrides,
  };
}

function scenario({ items = [plant()], orders = [], fo = fulfillmentOrder(), payment = order(), fulfillmentResult, trackingResult } = {}) {
  current = {
    tables: { inventory_items: copy(items), app_settings: [], shipments: [{ id: 'box-1', brandId: 'bae', trackingNumber: 'TEST-TRACKING', carrier: 'usps', voidedAt: null, isTestLabel: false }] },
    inventoryWrites: [], requests: [], orders: copy(orders), fo: copy(fo), payment: copy(payment), fulfillmentResult, trackingResult, seq: 0,
  };
  return current;
}

async function pull(state) {
  current = state;
  const fetchMock = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/unit-test-shop\.myshopify\.com\/admin\/api\//);
    const { query, variables } = JSON.parse(options.body);
    const operation = query.match(/(?:query|mutation)\s+(\w+)/)?.[1];
    state.requests.push({ operation, variables });
    let data;
    if (operation === 'Orders') data = { orders: { nodes: copy(state.orders), pageInfo: { hasNextPage: false } } };
    else if (operation === 'FO') data = { order: copy(state.fo) };
    else if (operation === 'OrderPayment') data = { order: copy(state.payment) };
    else if (operation === 'Ful') data = { fulfillmentCreate: state.fulfillmentResult === undefined
      ? { fulfillment: { id: 'gid://shopify/Fulfillment/1' }, userErrors: [] } : copy(state.fulfillmentResult) };
    else if (operation === 'Trk') data = { fulfillmentTrackingInfoUpdate: state.trackingResult === undefined
      ? { fulfillment: { id: variables.id }, userErrors: [] } : copy(state.trackingResult) };
    else assert.fail(`Unexpected GraphQL operation: ${operation}`);
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  try { return await pullShopifyOrders('bae', { force: true, user: { displayName: 'Test user' } }); }
  finally { fetchMock.mock.restore(); }
}

const requests = (state, operation) => state.requests.filter((request) => request.operation === operation);
const problems = (state) => state.tables.app_settings.find((row) => row.id === 'shopify:bae')?.data?.problems || [];
const assertNotFulfilled = (state) => {
  assert.equal(requests(state, 'Ful').length, 0);
  assert.ok(state.tables.inventory_items.every((item) => !item.shopify.fulfilledAt));
};

test('only uncancelled, non-test PAID orders mark a plant sold', async (t) => {
  for (const status of ['PAID', 'PENDING', 'AUTHORIZED', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'VOIDED', 'EXPIRED', null]) {
    await t.test(String(status), async () => {
      const state = scenario({ orders: [order({ displayFinancialStatus: status })] });
      const result = await pull(state);
      assert.equal(state.tables.inventory_items[0].status, status === 'PAID' ? 'sold' : 'available');
      assert.equal(result.soldIds.length, status === 'PAID' ? 1 : 0);
    });
  }
  for (const overrides of [{ cancelledAt: '2026-11-18T12:01:00Z' }, { test: true }]) {
    const state = scenario({ orders: [order(overrides)] });
    assert.equal((await pull(state)).soldIds.length, 0);
    assert.equal(state.tables.inventory_items[0].status, 'available');
  }
});

test('repeated PAID order pulls claim the plant and assign its shipping box once', async () => {
  const state = scenario({ orders: [order()] });
  assert.deepEqual((await pull(state)).soldIds, ['plant-1']);
  const boxId = state.tables.inventory_items[0].shipmentBoxId;
  assert.deepEqual((await pull(state)).soldIds, []);
  assert.equal(state.tables.inventory_items[0].shipmentBoxId, boxId);
  assert.equal(state.inventoryWrites.filter((patch) => patch.status === 'sold').length, 1);
});

test('fresh payment or cancellation changes block fulfillment after an earlier PAID import', async (t) => {
  for (const change of [
    { displayFinancialStatus: 'PENDING' }, { displayFinancialStatus: 'AUTHORIZED' },
    { displayFinancialStatus: 'PARTIALLY_PAID' }, { displayFinancialStatus: 'PARTIALLY_REFUNDED' },
    { displayFinancialStatus: 'REFUNDED' }, { cancelledAt: '2026-11-18T12:01:00Z' },
  ]) {
    await t.test(JSON.stringify(change), async () => {
      const state = scenario({ orders: [order()], fo: fulfillmentOrder(change) });
      await pull(state);
      const item = state.tables.inventory_items[0];
      assert.equal(item.status, 'sold');
      state.tables.shipments[0].id = item.shipmentBoxId;
      await pull(state);
      assert.equal(requests(state, 'FO').length, 1);
      assertNotFulfilled(state);
      assert.ok(problems(state).some((problem) => /only paid|cancelled/.test(problem.message)));
    });
  }
});

test('missing, truncated, held, or unmatched fulfillment data never partially fulfills a box', async (t) => {
  const empty = fulfillmentOrder({ fulfillmentOrders: { pageInfo: { hasNextPage: false }, nodes: [] } });
  const truncatedOrders = fulfillmentOrder();
  truncatedOrders.fulfillmentOrders.pageInfo.hasNextPage = true;
  const truncatedLines = fulfillmentOrder();
  truncatedLines.fulfillmentOrders.nodes[0].lineItems.pageInfo.hasNextPage = true;
  const held = fulfillmentOrder();
  held.fulfillmentOrders.nodes[0].status = 'ON_HOLD';
  const alreadyClosed = fulfillmentOrder();
  alreadyClosed.fulfillmentOrders.nodes[0].status = 'CLOSED';
  alreadyClosed.fulfillmentOrders.nodes[0].lineItems.nodes[0].remainingQuantity = 0;
  const secondPlant = soldPlant({ id: 'plant-2', sku: 'B-PLANT-2' });
  const mixedZero = fulfillmentOrder();
  mixedZero.fulfillmentOrders.nodes[0].lineItems.nodes.push({
    id: 'gid://shopify/FulfillmentOrderLineItem/2', remainingQuantity: 0, lineItem: { sku: 'B-PLANT-2' },
  });
  const mixedHeld = fulfillmentOrder();
  mixedHeld.fulfillmentOrders.nodes.push({
    id: 'gid://shopify/FulfillmentOrder/2', status: 'ON_HOLD', lineItems: {
      pageInfo: { hasNextPage: false },
      nodes: [{ id: 'gid://shopify/FulfillmentOrderLineItem/2', remainingQuantity: 1, lineItem: { sku: 'B-PLANT-2' } }],
    },
  });
  for (const [name, fo, extraItems] of [
    ['missing order', null], ['no fulfillment orders', empty], ['missing page information', fulfillmentOrder({ fulfillmentOrders: { nodes: [] } })],
    ['truncated orders', truncatedOrders], ['truncated lines', truncatedLines], ['held', held], ['already closed', alreadyClosed],
    ['one SKU absent', fulfillmentOrder(), [secondPlant]],
    ['one SKU has zero remaining', mixedZero, [secondPlant]], ['one SKU on hold', mixedHeld, [secondPlant]],
  ]) {
    await t.test(name, async () => {
      const state = scenario({ items: [soldPlant(), ...(extraItems || [])], fo });
      await pull(state);
      assertNotFulfilled(state);
      assert.ok(problems(state).length > 0);
    });
  }
});

test('a confirmed PAID fulfillment stamps only after Shopify returns its ID', async () => {
  const state = scenario({ items: [soldPlant()] });
  await pull(state);
  assert.equal(requests(state, 'Ful').length, 1);
  assert.equal(requests(state, 'Ful')[0].variables.fulfillment.notifyCustomer, true);
  assert.equal(state.tables.inventory_items[0].shopify.fulfillmentId, 'gid://shopify/Fulfillment/1');
  assert.ok(state.tables.inventory_items[0].shopify.fulfilledAt);
  await pull(state);
  assert.equal(requests(state, 'Ful').length, 1);
});

test('a complete two-plant box fulfills both matching lines in one confirmed operation', async () => {
  const fo = fulfillmentOrder();
  fo.fulfillmentOrders.nodes[0].lineItems.nodes.push({
    id: 'gid://shopify/FulfillmentOrderLineItem/2', remainingQuantity: 1, lineItem: { sku: 'B-PLANT-2' },
  });
  const state = scenario({ items: [soldPlant(), soldPlant({ id: 'plant-2', sku: 'B-PLANT-2' })], fo });
  await pull(state);
  const fulfillmentRequests = requests(state, 'Ful');
  assert.equal(fulfillmentRequests.length, 1);
  assert.equal(fulfillmentRequests[0].variables.fulfillment.lineItemsByFulfillmentOrder[0].fulfillmentOrderLineItems.length, 2);
  assert.ok(state.tables.inventory_items.every((item) => item.shopify.fulfilledAt && item.shopify.fulfillmentId === 'gid://shopify/Fulfillment/1'));
});

test('missing fulfillment confirmation or mutation errors do not stamp local fulfillment state', async (t) => {
  for (const result of [null, { fulfillment: null, userErrors: [] }, { fulfillment: { id: 'gid://shopify/Fulfillment/1' }, userErrors: [{ message: 'Not fulfilled' }] }]) {
    await t.test(JSON.stringify(result), async () => {
      const state = scenario({ items: [soldPlant()], fulfillmentResult: result });
      await pull(state);
      assert.equal(requests(state, 'Ful').length, 1);
      assert.equal(state.tables.inventory_items[0].shopify.fulfilledAt, undefined);
      assert.ok(problems(state).length > 0);
    });
  }
});

test('tracking notifications require a fresh uncancelled PAID order and confirmed mutation', async (t) => {
  const item = () => soldPlant({ shopify: {
    orderGid: 'gid://shopify/Order/1', orderName: '#1001', fulfilledAt: '2026-11-18T12:01:00Z',
    fulfillmentId: 'gid://shopify/Fulfillment/1', trackingNumber: 'OLD-TRACKING',
  } });
  for (const change of [
    { displayFinancialStatus: 'PENDING' }, { displayFinancialStatus: 'AUTHORIZED' },
    { displayFinancialStatus: 'PARTIALLY_PAID' }, { displayFinancialStatus: 'PARTIALLY_REFUNDED' },
    { displayFinancialStatus: 'REFUNDED' }, { cancelledAt: '2026-11-18T12:02:00Z' },
  ]) {
    await t.test(JSON.stringify(change), async () => {
      const state = scenario({ items: [item()], payment: order(change) });
      await pull(state);
      assert.equal(requests(state, 'OrderPayment').length, 1);
      assert.equal(requests(state, 'Trk').length, 0);
      assert.equal(state.tables.inventory_items[0].shopify.trackingNumber, 'OLD-TRACKING');
      assert.ok(problems(state).length > 0);
    });
  }
  const unconfirmed = scenario({ items: [item()], trackingResult: { fulfillment: null, userErrors: [] } });
  await pull(unconfirmed);
  assert.equal(unconfirmed.tables.inventory_items[0].shopify.trackingNumber, 'OLD-TRACKING');
  const confirmed = scenario({ items: [item()] });
  await pull(confirmed);
  assert.equal(requests(confirmed, 'Trk').length, 1);
  assert.equal(confirmed.tables.inventory_items[0].shopify.trackingNumber, 'TEST-TRACKING');
});

test('voided and test labels never trigger fulfillment', async () => {
  for (const label of [{ voidedAt: '2026-11-18T12:02:00Z' }, { isTestLabel: true }]) {
    const state = scenario({ items: [soldPlant()] });
    Object.assign(state.tables.shipments[0], label);
    await pull(state);
    assert.equal(requests(state, 'FO').length, 0);
    assertNotFulfilled(state);
  }
});

// ─── lines without a SKU (products made by hand in Shopify) ─────────────────

const noSkuLine = (id, name, overrides = {}) => ({
  id: `gid://shopify/LineItem/${id}`, sku: null, name, quantity: 1, currentQuantity: 1,
  discountedTotalSet: { shopMoney: { amount: '300' } }, ...overrides,
});
const purgePlant = (overrides = {}) => plant({
  id: 'p154', sku: 'B-ANT-A919', lotNumber: 154, name: 'Dark handsome x dream weaver', saleId: 'fb', ...overrides,
});
const byId = (state, id) => state.tables.inventory_items.find((row) => row.id === id);
const placeholders = (state) => state.tables.inventory_items.filter((row) => row.lotKind === 'unmatched');

test('a line with no SKU finds its plant by lot number + name and is boxed like any sale', async () => {
  const state = scenario({
    items: [purgePlant(), plant({ id: 'old154', sku: 'B-ANT-9825', lotNumber: 154, name: 'Red tiger x Pink lemonade' })],
    orders: [order({ lineItems: { nodes: [noSkuLine(1, '154 Dark handsome x dream weaver')] } })],
  });
  state.tables.sales = [{ id: 'fb', brandId: 'bae', status: 'ongoing' }];
  const result = await pull(state);
  const sold = byId(state, 'p154');
  assert.deepEqual(result.soldIds, ['p154']);
  assert.equal(result.matched, 1);
  assert.equal(sold.status, 'sold');
  assert.equal(sold.orderId, '#1001');
  assert.equal(sold.salePrice, 300);
  assert.equal(sold.shopify.lineItemGid, 'gid://shopify/LineItem/1');
  assert.match(sold.notes, /lot 154/);
  assert.equal(byId(state, 'old154').status, 'available');
  assert.equal(placeholders(state).length, 0);
  // Read again: nothing changes.
  assert.deepEqual((await pull(state)).soldIds, []);
  assert.equal(state.inventoryWrites.filter((patch) => patch.status === 'sold').length, 1);
});

test('a line no plant can be found for still ships: a placeholder in the buyer\'s box, once', async () => {
  const state = scenario({
    items: [purgePlant()],
    orders: [order({ lineItems: { nodes: [
      noSkuLine(1, '154 Dark handsome x dream weaver'),
      noSkuLine(2, '166 Red velvet cake x Michelle'),
    ] } })],
  });
  const result = await pull(state);
  assert.equal(result.placeholders, 1);
  const [ph] = placeholders(state);
  assert.equal(ph.sku, 'UNMATCHED-SHOP-bae-1001-2');
  assert.equal(ph.name, '166 Red velvet cake x Michelle');
  assert.equal(ph.status, 'sold');
  assert.equal(ph.lotNumber, null);
  assert.equal(ph.shipmentBoxId, byId(state, 'p154').shipmentBoxId);
  assert.equal(ph.shopify.lineItemGid, 'gid://shopify/LineItem/2');
  // The order's shipping fee is counted once across the box.
  assert.equal([byId(state, 'p154'), ph].reduce((sum, row) => sum + (row.orderShippingFee || 0), 0), 10);
  assert.ok(problems(state).some((problem) => problem.kind === 'unmatched' && /placeholder/.test(problem.message)));
  // Read again → no second placeholder; the packer linked a plant to it (placeholder trashed) → still none.
  await pull(state);
  assert.equal(placeholders(state).length, 1);
  ph.deletedAt = '2026-11-21T23:00:00Z';
  await pull(state);
  assert.equal(placeholders(state).length, 1);
});

test('two plants that fit equally well are not guessed between', async () => {
  const state = scenario({
    items: [purgePlant({ saleId: null }), purgePlant({ id: 'twin', sku: 'B-ANT-A777', saleId: null })],
    orders: [order({ lineItems: { nodes: [noSkuLine(1, '154 Dark handsome x dream weaver')] } })],
  });
  await pull(state);
  assert.ok(['p154', 'twin'].every((id) => byId(state, id).status === 'available'));
  assert.equal(placeholders(state).length, 1);
  assert.ok(problems(state).some((problem) => /could be B-ANT-A919, B-ANT-A777/.test(problem.message)));
});

test('an order fulfilled in Shopify before the app saw it opens no box', async () => {
  const state = scenario({
    items: [purgePlant()],
    orders: [order({ displayFulfillmentStatus: 'FULFILLED', lineItems: { nodes: [noSkuLine(1, '154 Dark handsome x dream weaver')] } })],
  });
  await pull(state);
  assert.equal(byId(state, 'p154').status, 'available');
  assert.equal(placeholders(state).length, 0);
  assert.ok(problems(state).some((problem) => problem.kind === 'fulfilled'));
});

test('a cancelled order flags plants found by title and placeholders still in a box', async () => {
  const state = scenario({
    items: [purgePlant()],
    orders: [order({ lineItems: { nodes: [noSkuLine(1, '154 Dark handsome x dream weaver'), noSkuLine(2, '999 Nothing like it')] } })],
  });
  await pull(state);
  state.orders[0].cancelledAt = '2026-11-21T12:00:00Z';
  await pull(state);
  const flagged = problems(state).filter((problem) => problem.kind === 'cancelled').map((problem) => problem.message);
  assert.equal(flagged.length, 2);
  assert.ok(flagged.some((message) => /B-ANT-A919/.test(message)));
  assert.ok(flagged.some((message) => /"999 Nothing like it"/.test(message)));
});

test('the box\'s tracking fulfils lines found by title and placeholder lines by their line id', async () => {
  const state = scenario({
    items: [purgePlant()],
    orders: [order({ lineItems: { nodes: [noSkuLine(1, '154 Dark handsome x dream weaver'), noSkuLine(2, '999 Nothing like it')] } })],
    fo: fulfillmentOrder({ fulfillmentOrders: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'gid://shopify/FulfillmentOrder/1', status: 'OPEN', lineItems: {
      pageInfo: { hasNextPage: false },
      nodes: [
        { id: 'gid://shopify/FulfillmentOrderLineItem/1', remainingQuantity: 1, lineItem: { id: 'gid://shopify/LineItem/1', sku: null } },
        { id: 'gid://shopify/FulfillmentOrderLineItem/2', remainingQuantity: 1, lineItem: { id: 'gid://shopify/LineItem/2', sku: null } },
      ],
    } }] } }),
  });
  await pull(state);
  state.tables.shipments[0].id = byId(state, 'p154').shipmentBoxId;
  await pull(state);
  const ful = requests(state, 'Ful');
  assert.equal(ful.length, 1);
  assert.deepEqual(ful[0].variables.fulfillment.lineItemsByFulfillmentOrder[0].fulfillmentOrderLineItems.map((li) => li.id),
    ['gid://shopify/FulfillmentOrderLineItem/1', 'gid://shopify/FulfillmentOrderLineItem/2']);
  assert.ok([byId(state, 'p154'), ...placeholders(state)].every((row) => row.shopify.fulfilledAt));
});

test('Sync now (and the first pull with title matching) reads the last week again and clears old "no SKU" notes', async () => {
  const state = scenario({
    items: [purgePlant()],
    orders: [order({ lineItems: { nodes: [noSkuLine(1, '154 Dark handsome x dream weaver')] } })],
  });
  const cursor = new Date(Date.now() - 60 * 1000).toISOString();
  state.tables.app_settings.push({ id: 'shopify:bae', data: {
    connectedAt: '2020-01-01T00:00:00Z', orderCursor: cursor,
    problems: [{ key: 'gid://shopify/Order/1|no-sku|', kind: 'no-sku', order: '#1001', message: 'has no SKU' },
      { key: 'gid://shopify/Order/9|no-sku|', kind: 'no-sku', order: '#1009', message: 'has no SKU' }],
  } });
  await pull(state);
  const since = Date.parse(/updated_at:>'([^']+)'/.exec(requests(state, 'Orders')[0].variables.q)[1]);
  assert.ok(Date.now() - since > 6 * 86400000, 'looked back a week');
  assert.deepEqual(problems(state).map((problem) => problem.order), ['#1009']);
  assert.ok(state.tables.app_settings.find((row) => row.id === 'shopify:bae').data.lineMatchAt);
});

test('a Shopify plant combined into a Palmstreet box is fulfilled with that box\'s label, UPS when the number says so', async () => {
  // Combine orders moved it into the buyer's Palmstreet box; the Palmstreet
  // label's row is always stored as 'usps' (record-tracking).
  const state = scenario({ items: [soldPlant({ shipmentBoxId: 'up777|andie.shell' })] });
  state.tables.shipments = [{ id: 'up777|andie.shell', brandId: 'bae', trackingNumber: '1Z999AA10123456784', carrier: 'usps', carrierCode: 'palmstreet', voidedAt: null, isTestLabel: false }];
  await pull(state);
  const ful = requests(state, 'Ful');
  assert.equal(ful.length, 1);
  assert.deepEqual(ful[0].variables.fulfillment.trackingInfo, { company: 'UPS', number: '1Z999AA10123456784' });
  assert.ok(state.tables.inventory_items[0].shopify.fulfilledAt);
});

// ─── Sales channels: every listing goes on all of them ───────────────────────
const PUB = (n) => `gid://shopify/Publication/${n}`;
const PUBLICATIONS = [
  { id: PUB(1), catalog: { __typename: 'AppCatalog', title: 'Online Store' } },
  { id: PUB(2), catalog: { __typename: 'AppCatalog', title: 'Shop' } },
  { id: PUB(3), catalog: { __typename: 'AppCatalog', title: 'Point of Sale' } },
  { id: PUB(4), catalog: { __typename: 'AppCatalog', title: 'theBAE' } },
  { id: PUB(9), catalog: { __typename: 'MarketCatalog', title: 'United States' } },
];

function listedPlant(shopify) {
  return plant({
    salePool: 'shopify', listingPrice: 120, photoUrls: ['https://example.test/p.jpg'],
    shopify: {
      productId: 'gid://shopify/Product/1', variantId: 'gid://shopify/ProductVariant/1', inventoryItemId: 'gid://shopify/InventoryItem/1',
      status: 'ACTIVE', qty: 1, price: '120.00', sku: 'B-PLANT-1', photoUrls: ['https://example.test/p.jpg'], ...shopify,
    },
  });
}

// The store's side of species + brand: its product fields (state.fields), and
// the tags and field values each product ends up with (state.store).
function labelAnswer(state, operation, variables) {
  if (operation === 'Exist') {
    if (state.existDown) return { errors: [{ message: 'Unavailable' }] };
    return { data: { nodes: variables.ids.map((id) => ((state.deleted || []).includes(id) ? null : { id })) } };
  }
  if (operation === 'Fields') {
    if (state.fieldsDown) return { errors: [{ message: 'Fields unavailable' }] };
    return { data: { metafieldDefinitions: { nodes: copy(state.fields || []) } } };
  }
  if (operation === 'Colls') return { data: { collections: { nodes: copy(state.collections || []) } } };
  if (operation === 'Join') {
    if (!state.refuseJoin) (state.joined ||= []).push([variables.product.id, ...variables.product.collectionsToJoin]);
    return { data: { productUpdate: { product: { id: variables.product.id }, userErrors: state.refuseJoin ? [{ message: 'not allowed' }] : [] } } };
  }
  if (operation !== 'Labels') return null;
  if (state.refuseLabels) return { data: { tagsRemove: { userErrors: [] }, tagsAdd: { userErrors: [{ message: 'Tags refused' }] } } };
  const p = (state.store ||= {})[variables.id] ||= { tags: [], fields: {} };
  p.tags = [...new Set([...p.tags.filter((t) => !variables.drop.includes(t)), ...variables.tags])];
  assert.equal(variables.hasFields, variables.fields.length > 0);
  for (const f of variables.fields) { assert.equal(f.ownerId, variables.id); p.fields[`${f.namespace}.${f.key}`] = f.value; }
  return { data: { tagsRemove: { userErrors: [] }, tagsAdd: { userErrors: [] }, ...(variables.hasFields ? { metafieldsSet: { userErrors: [] } } : {}) } };
}

// publish: a person confirmed the plant (the default here); false = any of the
// automatic syncs.
async function reconcile(state, refuse = [], { publish = true } = {}) {
  current = state;
  const fetchMock = mock.method(globalThis, 'fetch', async (url, options) => {
    const { query, variables } = JSON.parse(options.body);
    const operation = query.match(/(?:query|mutation)\s+(\w+)/)?.[1];
    state.requests.push({ operation, variables });
    const label = labelAnswer(state, operation, variables);
    if (label) return new Response(JSON.stringify(label), { status: 200, headers: { 'Content-Type': 'application/json' } });
    let data;
    if (operation === 'Pubs') data = { publications: { nodes: copy(PUBLICATIONS) } };
    else if (operation === 'Pub') {
      const bad = variables.input.filter((i) => refuse.includes(i.publicationId));
      data = { publishablePublish: { userErrors: bad.map(() => ({ field: ['input'], message: 'Channel not available' })) } };
    } else assert.fail(`Unexpected GraphQL operation: ${operation}`);
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  try { return await reconcileShopify('bae', { itemIds: ['plant-1'], publish, user: { displayName: 'Test user' } }); }
  finally { fetchMock.mock.restore(); }
}

function channelScenario(shopify) {
  const state = scenario({ items: [listedPlant(shopify)] });
  state.tables.app_settings.push({ id: 'shopify:bae', data: { publicationId: PUB(1), locationId: 'gid://shopify/Location/1' } });
  state.tables.sales = [];
  return state;
}

test('sales channels are the app channels, never market or B2B catalogs', () => {
  assert.deepEqual(channelsOf(PUBLICATIONS).map((c) => c.title), ['Online Store', 'Shop', 'Point of Sale', 'theBAE']);
  const channels = channelsOf(PUBLICATIONS);
  // A listing from before: on the Online Store only.
  assert.deepEqual(missingChannels({ published: true }, channels, { publicationId: PUB(1) }).map((c) => c.title), ['Shop', 'Point of Sale', 'theBAE']);
  assert.equal(missingChannels({ publishedTo: [PUB(1), PUB(2), PUB(3), PUB(4)] }, channels, {}).length, 0);
});

test('a listing on the Online Store only is put on every other sales channel', async () => {
  const state = channelScenario({ published: true });
  const result = await reconcile(state);
  assert.deepEqual(result.errors, []);
  const pubs = requests(state, 'Pub');
  assert.equal(pubs.length, 1);
  assert.deepEqual(pubs[0].variables.input.map((i) => i.publicationId), [PUB(2), PUB(3), PUB(4)]);
  const sh = state.tables.inventory_items[0].shopify;
  assert.deepEqual([...sh.publishedTo].sort(), [PUB(1), PUB(2), PUB(3), PUB(4)]);
  assert.equal(sh.published, undefined);
  // The channel list is kept for the next hour: a second sync asks nothing.
  const saved = state.tables.app_settings.find((r) => r.id === 'shopify:bae').data;
  assert.deepEqual(saved.channels.map((c) => c.title), ['Online Store', 'Shop', 'Point of Sale', 'theBAE']);
  state.requests = [];
  await reconcile(state);
  assert.equal(requests(state, 'Pubs').length, 0);
  assert.equal(requests(state, 'Pub').length, 0);
});

test('a channel that refuses is named, the others are kept, and only it is tried again', async () => {
  const state = channelScenario({ published: true });
  const result = await reconcile(state, [PUB(4)]);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].error, /theBAE \(Channel not available\)/);
  const sh = state.tables.inventory_items[0].shopify;
  assert.deepEqual([...sh.publishedTo].sort(), [PUB(1), PUB(2), PUB(3)]);
  state.requests = [];
  const again = await reconcile(state);
  assert.deepEqual(again.errors, []);
  assert.deepEqual(requests(state, 'Pub').map((r) => r.variables.input.map((i) => i.publicationId)), [[PUB(4)]]);
  assert.equal(state.tables.inventory_items[0].shopify.error, null);
});


function retentionPlant(overrides = {}) {
  return listedPlant({ publishedTo: [PUB(1), PUB(2), PUB(3), PUB(4)], ...overrides });
}

async function stockPass(state, { stockOnly = true, remoteStatus = 'ACTIVE', failOperation, flipOn, publish = false } = {}) {
  current = state;
  state.tables.sales ||= [];
  if (!state.tables.app_settings.some((r) => r.id === 'shopify:bae')) {
    state.tables.app_settings.push({ id: 'shopify:bae', data: { locationId: 'gid://shopify/Location/1' } });
  }
  const fetchMock = mock.method(globalThis, 'fetch', async (_url, options) => {
    const { query, variables } = JSON.parse(options.body);
    const operation = query.match(/(?:query|mutation)\s+(\w+)/)?.[1];
    state.requests.push({ operation, variables });
    if (flipOn?.(operation, variables)) state.tables.inventory_items[0].status = 'sold';
    const userErrors = operation === failOperation ? [{ message: 'Test failure', code: 'INVALID' }] : [];
    const label = labelAnswer(state, operation, variables);
    if (label) return new Response(JSON.stringify(label), { status: 200, headers: { 'Content-Type': 'application/json' } });
    let data;
    if (operation === 'Pubs') data = { publications: { nodes: copy(PUBLICATIONS) } };
    else if (operation === 'SoldOutProduct') {
      const status = typeof remoteStatus === 'function' ? remoteStatus(requests(state, operation).length) : remoteStatus;
      data = { product: status ? { id: variables.id, status } : null };
    }
    else if (operation === 'SoldOutVariant' || operation === 'Var') data = { productVariantsBulkUpdate: { productVariants: [{ id: variables.variants[0].id }], userErrors } };
    else if (operation === 'Qty') {
      if (!userErrors.length) state.liveQuantity = variables.input.quantities[0].quantity;
      data = { inventorySetQuantities: { userErrors } };
    } else if (operation === 'St') data = { productUpdate: { product: variables.product, userErrors } };
    else if (operation === 'PM') data = { product: { id: variables.id, media: { nodes: [{ id: 'old-photo', mediaContentType: 'IMAGE' }] } } };
    else if (operation === 'Media') data = { productUpdate: { product: { id: variables.product.id, media: { nodes: [{ id: 'new-photo', mediaContentType: 'IMAGE' }] } }, userErrors } };
    else if (operation === 'Del') data = { fileDelete: { deletedFileIds: variables.ids, userErrors } };
    else if (operation === 'Create') {
      data = { productCreate: { product: { id: 'gid://shopify/Product/new', handle: 'new', variants: { nodes: [{ id: 'new-variant', inventoryItem: { id: 'new-stock' } }] }, media: { nodes: [] } }, userErrors } };
    } else if (operation === 'Pub') data = { publishablePublish: { userErrors } };
    else assert.fail(`Unexpected operation ${operation}`);
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  try { return await reconcileShopify('bae', publish ? { itemIds: ['plant-1'], publish } : { stockOnly }); }
  finally { fetchMock.mock.restore(); }
}

test('sold-out retention recognizes current channel metadata and excludes private/history products', () => {
  const item = retentionPlant(); item.status = 'sold';
  assert.equal(desiredListing(item, new Set()).want, 'sold-out');
  for (const patch of [
    { brandId: 'bae-gin' }, { deletedAt: '2026-11-29' }, { shopify: null },
    { shopify: { ...item.shopify, publishedTo: [], published: true } },
    { shopify: { ...item.shopify, status: 'DRAFT' } },
    { shopify: { ...item.shopify, status: 'ARCHIVED', reason: 'listing is being retired' } },
  ]) assert.equal(desiredListing({ ...item, ...patch }, new Set()).want, 'gone');
  assert.equal(desiredListing({ ...item, shopify: { ...item.shopify, publishedTo: undefined, published: true } }, new Set()).want, 'sold-out');
});

test('scheduled stock pass restores a legacy automatic sale archive only after tracked DENY and zero, preserving media', async () => {
  const item = retentionPlant({ status: 'ARCHIVED', qty: 1, reason: 'plant is sold' });
  item.status = 'sold'; item.videoUrl = 'https://example.test/removed.mp4';
  const state = scenario({ items: [item] });
  assert.deepEqual((await stockPass(state, { remoteStatus: 'ARCHIVED' })).errors, []);
  assert.deepEqual(state.requests.map((r) => r.operation), ['SoldOutProduct', 'SoldOutVariant', 'Qty', 'SoldOutProduct', 'St']);
  assert.deepEqual(requests(state, 'SoldOutVariant')[0].variables.variants[0], {
    id: item.shopify.variantId, inventoryPolicy: 'DENY', inventoryItem: { tracked: true },
  });
  assert.equal(state.liveQuantity, 0);
  assert.equal(state.tables.inventory_items[0].shopify.status, 'ACTIVE');
  state.liveQuantity = 1;
  await stockPass(state);
  assert.equal(state.liveQuantity, 0, 'external cancellation restocks are corrected on subsequent passes');
});

test('stock cron never creates historical products or changes available listings', async () => {
  const historical = soldPlant({ id: 'A68-history', salePool: 'palmstreet', shopify: null });
  const state = scenario({ items: [historical, retentionPlant()] });
  assert.equal((await stockPass(state)).processed, 0);
  assert.deepEqual(state.requests, []);
});

test('manual Shopify drafts/archives and missing products are never republished by retention', async () => {
  for (const remoteStatus of ['DRAFT', 'ARCHIVED', null]) {
    const item = retentionPlant(); item.status = 'sold';
    const state = scenario({ items: [item] });
    await stockPass(state, { remoteStatus });
    assert.ok(requests(state, 'St').every((r) => r.variables.product.status !== 'ACTIVE'));
    assert.equal(requests(state, 'SoldOutVariant').length, 0);
  }
});

test('a busy immediate sync is recovered from durable inventory state by the next stock pass', async () => {
  const item = retentionPlant(); item.status = 'sold';
  const state = scenario({ items: [item] });
  state.tables.app_settings.push({ id: 'shopify-lock:bae', data: { owner: 'other-run', until: new Date(Date.now() + 60000).toISOString() } });
  assert.equal((await stockPass(state)).busy, true);
  assert.equal(state.requests.length, 0);
  state.tables.app_settings = state.tables.app_settings.filter((r) => r.id !== 'shopify-lock:bae');
  await stockPass(state);
  assert.equal(state.liveQuantity, 0);
});

test('retention failures remain retryable and cannot activate a nonzero legacy archive', async () => {
  for (const failOperation of ['SoldOutVariant', 'Qty']) {
    const item = retentionPlant({ status: 'ARCHIVED', reason: 'plant is sold' }); item.status = 'sold';
    const state = scenario({ items: [item] });
    assert.equal((await stockPass(state, { failOperation, remoteStatus: 'ARCHIVED' })).errors.length, 1);
    assert.equal(requests(state, 'St').length, 0);
    await stockPass(state, { remoteStatus: 'ARCHIVED' });
    assert.equal(state.liveQuantity, 0);
    assert.equal(state.tables.inventory_items[0].shopify.status, 'ACTIVE');
  }
});

test('a sale during media upload blocks the stale stock increase and ends sold out', async () => {
  const item = retentionPlant({ qty: 0 }); item.photoUrls = ['https://example.test/new.jpg'];
  const state = scenario({ items: [item] });
  const result = await stockPass(state, { publish: true, flipOn: (op) => op === 'Media' });
  assert.deepEqual(result.errors, []);
  assert.ok(requests(state, 'Qty').every((r) => r.variables.input.quantities[0].quantity === 0));
  assert.equal(state.tables.inventory_items[0].shopify.qty, 0);
});

test('a sale during the Shopify stock request is compensated before releasing the brand lock', async () => {
  const state = scenario({ items: [retentionPlant({ qty: 0 })] });
  const result = await stockPass(state, { publish: true, flipOn: (op, v) => op === 'Qty' && v.input.quantities[0].quantity === 1 });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(requests(state, 'Qty').map((r) => r.variables.input.quantities[0].quantity), [1, 0]);
  assert.equal(state.liveQuantity, 0);
  assert.equal(state.tables.inventory_items[0].shopify.qty, 0);
});

test('a queued retirement remains archived even when its plant has sold history', async () => {
  const item = retentionPlant(); item.status = 'sold';
  const state = scenario({ items: [item] });
  state.tables.app_settings.push({ id: 'shopify:bae', data: { locationId: 'gid://shopify/Location/1', retire: [copy(item.shopify)] } });
  assert.deepEqual((await stockPass(state)).errors, []);
  assert.equal(requests(state, 'SoldOutVariant').length, 0);
  assert.ok(requests(state, 'St').every((r) => r.variables.product.status === 'ARCHIVED'));
  assert.equal(state.tables.inventory_items[0].shopify.reason, 'listing is being retired');
  state.requests = [];
  await stockPass(state);
  assert.equal(requests(state, 'SoldOutVariant').length, 0, 'retirement remains private after its retry queue clears');
});

test('fresh sold transitions run before periodic sold maintenance', async () => {
  const old = retentionPlant({ qty: 0, reason: 'plant is sold', syncedAt: '2026-11-20T00:00:00Z' });
  old.status = 'sold'; old.id = 'old';
  const fresh = retentionPlant(); fresh.status = 'sold'; fresh.id = 'fresh';
  fresh.shopify.productId = 'gid://shopify/Product/2';
  const state = scenario({ items: [old, fresh] });
  assert.deepEqual((await stockPass(state)).errors, []);
  assert.deepEqual(requests(state, 'SoldOutProduct').map((r) => r.variables.id), [fresh.shopify.productId, old.shopify.productId]);
});

test('a sale during refused publication still compensates the earlier stock increase', async () => {
  const state = scenario({ items: [retentionPlant({ qty: 0, publishedTo: [PUB(1)] })] });
  const result = await stockPass(state, { publish: true, failOperation: 'Pub', flipOn: (op) => op === 'Pub' });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(requests(state, 'Qty').map((r) => r.variables.input.quantities[0].quantity), [1, 0]);
  assert.equal(state.liveQuantity, 0);
});

test('a legacy sale archive is not restored if its plant is trashed while zeroing', async () => {
  const item = retentionPlant({ status: 'ARCHIVED', reason: 'plant is sold' }); item.status = 'sold';
  const state = scenario({ items: [item] });
  const result = await stockPass(state, { remoteStatus: 'ARCHIVED', flipOn: (op) => {
    if (op === 'Qty') state.tables.inventory_items[0].deletedAt = '2026-11-29';
    return false;
  } });
  assert.deepEqual(result.errors, []);
  assert.ok(requests(state, 'St').every((r) => r.variables.product.status === 'ARCHIVED'));
});

test('a legacy sale archive respects a manual Shopify draft during zeroing', async () => {
  const item = retentionPlant({ status: 'ARCHIVED', reason: 'plant is sold' }); item.status = 'sold';
  const state = scenario({ items: [item] });
  await stockPass(state, { remoteStatus: (read) => read === 1 ? 'ARCHIVED' : 'DRAFT' });
  assert.equal(requests(state, 'St').length, 0);
  assert.equal(state.tables.inventory_items[0].shopify.status, 'DRAFT');
});

// ─── Species + brand on every BAE listing ────────────────────────────────────
const FIELD = (name, over = {}) => ({ name, namespace: 'custom', key: name.toLowerCase(), type: { name: 'single_line_text_field' }, validations: [], ...over });
const COLLECTIONS = [{ id: 'COL-M', title: 'Merch', handle: 'merch' }, { id: 'COL-P', title: 'Plants', handle: 'frontpage' }];
const ONLINE = { publishedTo: [PUB(1), PUB(2), PUB(3), PUB(4)], collection: 'COL-P' };
const P1 = 'gid://shopify/Product/1';
function labelScenario(over = {}, fields = [FIELD('Species'), FIELD('Brand')]) {
  const state = channelScenario(ONLINE);
  Object.assign(state.tables.inventory_items[0], { variety: 'Anthurium', ...over });
  state.tables.sellers = [{ id: 's1', brandId: 'bae', name: 'Sunny spot' }];
  state.fields = fields;
  state.collections = COLLECTIONS;
  state.store = { [P1]: { tags: ['plant-inventory', 'C58', 'Rare'], fields: {} } };
  return state;
}
const shopState = (state) => state.tables.app_settings.find((r) => r.id === 'shopify:bae').data;
const refetchFields = (state) => { shopState(state).labelFieldsAt = '2026-01-01T00:00:00Z'; };

test('a listing already up gets its species and brand, once; Others is theBAE', async () => {
  const state = labelScenario();
  assert.deepEqual((await reconcile(state)).errors, []);
  assert.deepEqual(state.store[P1], { tags: ['plant-inventory', 'C58', 'Rare', 'Anthurium', 'theBAE'], fields: { 'custom.species': 'Anthurium', 'custom.brand': 'theBAE' } });
  assert.equal(shopState(state).lastError, null);
  // Nothing else about the listing is touched, and a second sync asks nothing.
  assert.deepEqual(state.requests.map((r) => r.operation).filter((o) => !['Pubs', 'Fields', 'Colls', 'Exist'].includes(o)), ['Labels']);
  state.requests = [];
  await reconcile(state);
  assert.deepEqual(quiet(state), []);
});

test('each group is its brand, and a plant moved to another swaps it', async () => {
  const state = labelScenario({ sellerId: 's1' });
  state.store[P1].tags.push('Florain', 'Queen BAE');   // put on by hand in Shopify
  await reconcile(state);
  assert.deepEqual(state.store[P1].tags, ['plant-inventory', 'C58', 'Rare', 'Queen BAE', 'Anthurium', 'Sunnyspot']);
  state.tables.inventory_items[0].listingDetails = { websiteTab: 'equator' };
  await reconcile(state);
  assert.deepEqual(state.store[P1].tags, ['plant-inventory', 'C58', 'Rare', 'Queen BAE', 'Anthurium', 'Equator']);
  assert.equal(state.store[P1].fields['custom.brand'], 'Equator');
});

test('without the fields the tags still go; added later, they are filled in', async () => {
  const state = labelScenario({ variety: 'Begonia' }, []);
  await reconcile(state);
  assert.deepEqual(state.store[P1], { tags: ['plant-inventory', 'C58', 'Rare', 'Begonia', 'theBAE'], fields: {} });
  state.fields = [FIELD('Species'), FIELD('Brand')];
  refetchFields(state);
  await reconcile(state);
  assert.deepEqual(state.store[P1].fields, { 'custom.species': 'Begonia', 'custom.brand': 'theBAE' });
});

test('if the fields cannot be looked up the tags still go, and it says so', async () => {
  const state = labelScenario();
  state.fieldsDown = true;
  assert.deepEqual((await reconcile(state)).errors, []);
  assert.deepEqual(state.store[P1].tags.slice(-2), ['Anthurium', 'theBAE']);
  assert.match(shopState(state).lastError, /Species and Brand fields/);
});

test('a field with choices takes them as spelled there; a missing one is named until it is added', async () => {
  const choices = (list) => ({ validations: [{ name: 'choices', value: JSON.stringify(list) }] });
  const state = labelScenario({ sellerId: 's1' }, [FIELD('Species', { type: { name: 'list.single_line_text_field' } }), FIELD('Brand', choices(['Florain', 'Sunny Spot']))]);
  await reconcile(state);
  assert.deepEqual(state.store[P1].fields, { 'custom.species': '["Anthurium"]', 'custom.brand': 'Sunny Spot' });
  state.tables.inventory_items[0].sellerId = null;
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await reconcile(state)).errors, []);
    assert.match(shopState(state).lastError, /Brand field has no choice "theBAE"/);
  }
  state.fields[1] = FIELD('Brand', choices(['Florain', 'theBAE®']));
  refetchFields(state);
  await reconcile(state);
  assert.equal(state.store[P1].fields['custom.brand'], 'theBAE®');
  assert.equal(shopState(state).lastError, null);
});

test('the fields are found by name or key; other apps\' and Shopify\'s own do not win', () => {
  const found = labelFieldsOf([
    FIELD('Brand', { namespace: 'app--12--x' }), FIELD('Plant species', { namespace: 'shopify', type: { name: 'list.metaobject_reference' } }),
    FIELD('Species', { key: 'species_1' }), FIELD('Label', { key: 'brand' }), FIELD('Brand story'),
  ]);
  assert.deepEqual([found.species.key, found.brand.name], ['species_1', 'Label']);
  assert.deepEqual(labelFieldsOf([FIELD('Colour')]), {});
  const l = labelsFor({ variety: 'Hoya' }, new Map(), labelFieldsOf([FIELD('Brand', { type: { name: 'metaobject_reference' } })]));
  assert.deepEqual([l.tags, l.fields, l.notes.length], [['Hoya', 'theBAE'], [], 1]);
});

test('a listing whose labels are refused stays up, is marked, and is tried again', async () => {
  const state = labelScenario();
  state.refuseLabels = true;
  assert.match((await reconcile(state)).errors[0].error, /species and brand: Tags refused/);
  const sh = () => state.tables.inventory_items[0].shopify;
  assert.deepEqual([sh().status, sh().qty, sh().labels], ['ACTIVE', 1, undefined]);
  state.refuseLabels = false;
  assert.deepEqual((await reconcile(state)).errors, []);
  assert.equal(sh().error, null);
  assert.ok(sh().labels.key);
});

// ─── Nothing goes on the website, or changes there, by itself ────────────────
const quiet = (state) => state.requests.map((r) => r.operation).filter((o) => !['Pubs', 'Fields', 'Colls', 'Exist'].includes(o));

test('no automatic sync puts a plant up, whatever state its listing is in', async () => {
  for (const shopify of [
    null,                                                                  // never listed
    { ...listedPlant().shopify, ...ONLINE, status: 'DRAFT' },              // back from a live
    { ...listedPlant().shopify, ...ONLINE, status: 'ARCHIVED', qty: 0 },
    { ...listedPlant().shopify, ...ONLINE, qty: 0 },                       // sold, then the order was cancelled
    { ...listedPlant().shopify, ...ONLINE, status: 'DRAFT', error: 'Failed before', errorAt: '2026-12-01T00:00:00Z' },
  ]) for (const how of ['ids', 'full', 'stock']) {
    const state = labelScenario({ shopify });
    if (how === 'ids') await reconcile(state, [], { publish: false });
    else await stockPass(state, { stockOnly: how === 'stock' });
    assert.deepEqual(quiet(state), [], `${how} ${JSON.stringify(shopify)}`);
    assert.deepEqual(state.tables.inventory_items[0].shopify, shopify);
  }
});

test('changes to a plant that is up wait for a confirmation; the listing is left as it was', async () => {
  for (const change of [
    { listingPrice: 150 }, { name: 'New name' }, { listingDetails: { title: 'New title' } }, { photoUrls: ['https://example.test/new.jpg'] },
    { videoUrls: ['https://example.test/v.mp4'] }, { listingDetails: { websiteTab: 'equator' } }, { saleCode: 'D1' },
  ]) {
    const state = labelScenario();
    await reconcile(state);
    const item = state.tables.inventory_items[0];
    assert.equal(item.shopify.pending, undefined);
    const before = copy(item);
    state.requests = [];
    await reconcile(state, [], { publish: false });
    assert.equal(item.shopify.pending, undefined, 'nothing changed, nothing to confirm');
    Object.assign(item, copy(change));
    for (const how of ['ids', 'full']) {
      if (how === 'ids') await reconcile(state, [], { publish: false }); else await stockPass(state, { stockOnly: false });
      assert.deepEqual(quiet(state), [], JSON.stringify(change));
      assert.deepEqual(item.shopify, { ...before.shopify, pending: true });
    }
    // Changed back: nothing to confirm any more.
    for (const k of Object.keys(change)) item[k] = before[k];
    await reconcile(state, [], { publish: false });
    assert.deepEqual(quiet(state), []);
    assert.equal(item.shopify.pending, undefined);
  }
});

test('confirming puts the changes up and clears the mark', async () => {
  const state = labelScenario();
  await reconcile(state);
  const item = state.tables.inventory_items[0];
  item.listingDetails = { websiteTab: 'equator' };
  await reconcile(state, [], { publish: false });
  assert.equal(item.shopify.pending, true);
  assert.deepEqual((await reconcile(state)).publishedIds, ['plant-1']);
  assert.equal(item.shopify.pending, undefined);
  assert.equal(state.store[P1].fields['custom.brand'], 'Equator');
  // Confirming one that's already as it should be counts as live, asks nothing.
  state.requests = [];
  assert.deepEqual((await reconcile(state)).publishedIds, ['plant-1']);
  assert.deepEqual(quiet(state), []);
});

test('coming down stays automatic, and going back up needs confirming again', async () => {
  const state = labelScenario();
  await reconcile(state);
  const item = state.tables.inventory_items[0];
  item.shopify.pending = true;
  state.tables.sales = [{ id: 'live', brandId: 'bae', status: 'ongoing', date: null, platform: 'Palmstreet' }];
  item.saleId = 'live';
  state.requests = [];
  await stockPass(state, { stockOnly: false });
  assert.deepEqual(quiet(state), ['St']);
  assert.deepEqual([item.shopify.status, item.shopify.pending], ['DRAFT', undefined]);
  item.saleId = null;
  state.requests = [];
  await stockPass(state, { stockOnly: false });
  assert.deepEqual(quiet(state), []);
  assert.equal(item.shopify.status, 'DRAFT');
});

test('a sold-out listing changes its stock and nothing else', async () => {
  const item = retentionPlant(); item.status = 'sold'; item.variety = 'Anthurium';
  const state = scenario({ items: [item] });
  state.fields = [FIELD('Species'), FIELD('Brand')];
  await stockPass(state, { stockOnly: false });
  assert.deepEqual(quiet(state), ['SoldOutProduct', 'SoldOutVariant', 'Qty']);
  assert.deepEqual([state.tables.inventory_items[0].shopify.status, state.tables.inventory_items[0].shopify.qty], ['ACTIVE', 0]);
});

test('publishing takes named plants only', async () => {
  scenario();
  await assert.rejects(reconcileShopify('bae', { publish: true }), { status: 400 });
  await assert.rejects(reconcileShopify('bae', { publish: true, itemIds: [] }), { status: 400 });
});

test('a plant moved to BoyGardening\'s list leaves theBAE\'s store, by hand or by the next pass, and cannot be published there', async () => {
  for (const how of [{ stockOnly: false }, { stockOnly: true }, { stockOnly: false, publish: true }]) {
    const state = labelScenario();
    await reconcile(state);
    const item = state.tables.inventory_items[0];
    assert.equal(item.shopify.status, 'ACTIVE');
    item.salePool = 'boygardening';
    state.requests = [];
    await stockPass(state, how);
    assert.deepEqual([quiet(state), item.shopify.status], [['St'], 'DRAFT'], JSON.stringify(how));
  }
});

test('a listing deleted in Shopify is forgotten by a check, and confirming makes a new one', async () => {
  for (const status of ['ACTIVE', 'DRAFT']) for (const checkedFirst of [true, false]) {
    const state = labelScenario({ shopify: { ...listedPlant().shopify, ...ONLINE, status, error: 'Shopify price: Product does not exist', orderName: '#9' } });
    state.deleted = [P1];
    const item = state.tables.inventory_items[0];
    if (checkedFirst) {
      const r = await stockPass(state, { stockOnly: false });
      assert.deepEqual([quiet(state), r.changedIds, item.shopify], [[], ['plant-1'], { orderName: '#9' }]);
    }
    const r = await stockPass(state, { publish: true });
    assert.deepEqual([r.errors, r.publishedIds], [[], ['plant-1']]);
    assert.equal(requests(state, 'Create').length, 1);
    const { productId, status: now, qty, orderName, error } = item.shopify;
    assert.deepEqual([productId, now, qty, orderName, error], ['gid://shopify/Product/new', 'ACTIVE', 1, '#9', null]);
    assert.equal(item.shopify.publishedTo.length, 4);
    // The new one is there, so confirming again makes no second one.
    await stockPass(state, { publish: true });
    assert.equal(requests(state, 'Create').length, 1);
  }
});

test('a listing is never forgotten unless Shopify says it is gone', async () => {
  const state = labelScenario();
  await reconcile(state);
  const before = copy(state.tables.inventory_items[0].shopify);
  state.existDown = true;
  state.deleted = [P1];
  await stockPass(state, { stockOnly: false });
  await stockPass(state, { publish: true });
  assert.deepEqual(state.tables.inventory_items[0].shopify, before);
  assert.equal(requests(state, 'Create').length, 0);
});

test('a plant whose listing was deleted leaves the website list without an error', async () => {
  const state = labelScenario();
  await reconcile(state);
  const item = state.tables.inventory_items[0];
  state.deleted = [P1];
  item.salePool = 'palmstreet';
  state.requests = [];
  const r = await stockPass(state, { stockOnly: false });
  assert.deepEqual([quiet(state), r.errors, item.shopify], [[], [], {}]);
});

// ─── several in stock (units.js) ────────────────────────────────────────────

const several = (quantity, shopify = {}) => ({ ...listedPlant({ publishedTo: [PUB(1), PUB(2), PUB(3), PUB(4)], qty: quantity, ...shopify }), quantity, saleCode: 'C154' });
const lineOf = (n) => ({ nodes: [{ id: 'gid://shopify/LineItem/1', sku: 'B-PLANT-1', name: 'Set', quantity: n, currentQuantity: n, discountedTotalSet: { shopMoney: { amount: String(n * 100) } } }] });
const soldRows = (state) => state.tables.inventory_items.filter((r) => r.status === 'sold');

test('an order for 2 of 5: two rows in the box, 3 left, and nothing to confirm', async () => {
  const state = scenario({ items: [several(5)], orders: [order({ lineItems: lineOf(2) })] });
  const result = await pull(state);
  assert.equal(result.soldIds.length, 2);
  const [listing] = state.tables.inventory_items;
  assert.deepEqual([listing.status, listing.quantity, listing.shopify.qty, listing.shopify.orderGid], ['available', 3, 3, undefined]);
  const sold = soldRows(state);
  assert.deepEqual(sold.map((r) => r.sku), ['B-PLANT-1-1', 'B-PLANT-1-2']);
  assert.deepEqual(sold.map((r) => [r.salePrice, r.orderShippingFee, r.shopify.productId]), [[100, 10, undefined], [100, 0, undefined]]);
  assert.equal(sold[0].shipmentBoxId, sold[1].shipmentBoxId);
  // Read again: nothing more sells.
  assert.deepEqual((await pull(state)).soldIds, []);
  assert.equal(state.tables.inventory_items[0].quantity, 3);
  assert.deepEqual(problems(state), []);
});

test('both go out as one shipped line', async () => {
  const fo = fulfillmentOrder();
  fo.fulfillmentOrders.nodes[0].lineItems.nodes[0] = { id: 'gid://shopify/FulfillmentOrderLineItem/1', remainingQuantity: 2, lineItem: { id: 'gid://shopify/LineItem/1', sku: 'B-PLANT-1' } };
  const state = scenario({ items: [several(5)], orders: [order({ lineItems: lineOf(2) })], fo });
  await pull(state);
  state.tables.shipments[0].id = soldRows(state)[0].shipmentBoxId;
  await pull(state);
  assert.deepEqual(requests(state, 'Ful')[0].variables.fulfillment.lineItemsByFulfillmentOrder[0].fulfillmentOrderLineItems, [{ id: 'gid://shopify/FulfillmentOrderLineItem/1', quantity: 2 }]);
  assert.ok(soldRows(state).every((r) => r.shopify.fulfilledAt));
});

test('the last ones: the listing itself sells, and one too many is said', async () => {
  const state = scenario({ items: [several(2)], orders: [order({ lineItems: lineOf(3) })] });
  assert.equal((await pull(state)).soldIds.length, 2);
  assert.deepEqual(state.tables.inventory_items.map((r) => [r.status, r.quantity]), [['sold', 1], ['sold', 1]]);
  assert.match(problems(state)[0].message, /bought 3 of C154, but only 2 were left/);
});

test('reading an order that stopped half way sells just the rest', async () => {
  const state = scenario({ items: [several(5)], orders: [order({ lineItems: lineOf(3) })] });
  await pull(state);
  const gone = soldRows(state).at(-1);
  state.tables.inventory_items = state.tables.inventory_items.filter((r) => r !== gone);
  assert.equal((await pull(state)).soldIds.length, 1);
  assert.equal(soldRows(state).length, 3);
});

test('one of two refunded is said once', async () => {
  const state = scenario({ items: [several(5)], orders: [order({ lineItems: lineOf(2) })] });
  await pull(state);
  state.orders[0].lineItems.nodes[0].currentQuantity = 1;
  await pull(state);
  await pull(state);
  assert.equal(problems(state).length, 1);
  assert.match(problems(state)[0].message, /1 of 2 "Set" was refunded/);
});

// A store that really counts: compares, refuses a stale one, and can sell.
async function storePass(state, { publish = false, stock }) {
  current = state;
  state.stock = stock;
  state.tables.sales ||= [];
  if (!state.tables.app_settings.length) state.tables.app_settings.push({ id: 'shopify:bae', data: { locationId: 'gid://shopify/Location/1' } });
  const fetchMock = mock.method(globalThis, 'fetch', async (_url, options) => {
    const { query, variables } = JSON.parse(options.body);
    const operation = query.match(/(?:query|mutation)\s+(\w+)/)?.[1];
    state.requests.push({ operation, variables });
    let data = labelAnswer(state, operation, variables)?.data;
    if (data) { /* species, brand, deleted products */ }
    else if (operation === 'Pubs') data = { publications: { nodes: copy(PUBLICATIONS) } };
    else if (operation === 'Stock') data = { inventoryItem: { inventoryLevel: { quantities: [{ quantity: state.stock }] } } };
    else if (operation === 'Qty') {
      const { quantity, changeFromQuantity: from } = variables.input.quantities[0];
      const stale = from != null && from !== state.stock;
      if (!stale) state.stock = quantity;
      data = { inventorySetQuantities: { userErrors: stale ? [{ code: 'CHANGE_FROM_QUANTITY_STALE', message: 'stale' }] : [] } };
    } else if (operation === 'Upd') data = { productUpdate: { product: {}, userErrors: [] } };
    else assert.fail(`Unexpected operation ${operation}`);
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  try { return await reconcileShopify('bae', { itemIds: ['plant-1'], publish }); } finally { fetchMock.mock.restore(); }
}

test('more in stock waits for a person; fewer goes to the store at once', async () => {
  const up = scenario({ items: [{ ...several(1, { fp: 'old' }), quantity: 5 }] });
  await storePass(up, { stock: 1 });
  assert.equal(up.stock, 1);
  assert.equal(up.tables.inventory_items[0].shopify.pending, true);
  await storePass(up, { stock: 1, publish: true });
  assert.equal(up.stock, 5);
  const sh = up.tables.inventory_items[0].shopify;
  assert.deepEqual([sh.qty, sh.pending, sh.several], [5, undefined, true]);
  assert.match(requests(up, 'Upd').at(-1).variables.product.descriptionHtml, /one like the one pictured/);

  const down = scenario({ items: [{ ...several(5), quantity: 2 }] });
  await storePass(down, { stock: 5 });
  assert.equal(down.stock, 2);
  assert.equal(down.tables.inventory_items[0].shopify.qty, 2);
});

test('selling down to the last one leaves nothing to confirm', async () => {
  const state = scenario({ items: [{ ...several(1), quantity: 2 }], orders: [order({ lineItems: lineOf(1) })] });
  await storePass(state, { stock: 1, publish: true });
  await pull(state);
  await storePass(state, { stock: 1 });
  const [listing] = state.tables.inventory_items;
  assert.deepEqual([listing.quantity, listing.shopify.qty, listing.shopify.pending], [1, 1, undefined]);
});

test('sales the app hasn\'t read yet are never sold twice', async () => {
  // 5 there, the store sold 1 (4 left), and a person makes it 10.
  const state = scenario({ items: [{ ...several(5), quantity: 10 }], orders: [order({ lineItems: lineOf(1) })] });
  await storePass(state, { stock: 4, publish: true });
  assert.equal(state.stock, 9);
  await pull(state);
  const [listing] = state.tables.inventory_items;
  assert.deepEqual([listing.quantity, listing.shopify.qty], [9, 9]);
  // The store has MORE (a cancelled order put one back): the app's count wins.
  const more = scenario({ items: [{ ...several(4), quantity: 6 }] });
  await storePass(more, { stock: 5, publish: true });
  assert.equal(more.stock, 6);
});

// ─── the Plants collection ──────────────────────────────────────────────────

test('a plant made live goes in the Plants collection, once', async () => {
  const state = scenario({ items: [{ ...several(1), shopify: null }] });
  state.collections = COLLECTIONS;
  assert.deepEqual((await stockPass(state, { publish: true })).errors, []);
  assert.deepEqual(state.joined, [['gid://shopify/Product/new', 'COL-P']]);
  await stockPass(state, { publish: true });
  assert.equal(state.joined.length, 1);
});

test('one already live waits to be confirmed before it is put in the collection', async () => {
  const state = channelScenario(ONLINE);
  state.collections = COLLECTIONS;
  await reconcile(state, [], { publish: true });   // everything but the collection up to date
  const sh = () => state.tables.inventory_items[0].shopify;
  delete sh().collection; state.joined = [];
  await reconcile(state, [], { publish: false });
  assert.deepEqual([state.joined, sh().pending], [[], true]);
  const result = await reconcile(state);
  assert.deepEqual([result.errors, state.joined, sh().pending], [[], [['gid://shopify/Product/1', 'COL-P']], undefined]);
});

test('a refused or missing collection never holds a listing back', async () => {
  const state = channelScenario(ONLINE);
  Object.assign(state, { collections: COLLECTIONS, refuseJoin: true });
  delete state.tables.inventory_items[0].shopify.collection;
  assert.match((await reconcile(state)).errors[0].error, /It's live, but not in Shopify's Plants collection: .*not allowed/);
  assert.equal(state.tables.inventory_items[0].shopify.status, 'ACTIVE');
  state.refuseJoin = false;
  assert.deepEqual((await reconcile(state)).errors, []);
  assert.equal(state.joined.length, 1);

  const none = channelScenario({ publishedTo: ONLINE.publishedTo });
  assert.deepEqual((await reconcile(none)).errors, []);
  assert.equal(none.tables.inventory_items[0].shopify.pending, undefined);
  assert.match(none.tables.app_settings.find((r) => r.id === 'shopify:bae').data.lastError, /no "Plants" collection/);
});
