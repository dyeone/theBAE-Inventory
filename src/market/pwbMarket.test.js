import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compactProduct, fetchCatalog, buildIndex, lookupMarket, nameWords, nameKey,
  formatRange, ageLabel, isStale, MARKET_MAX_AGE_MS,
} from './pwbMarket.js';

const product = (title, variants, handle = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')) => ({
  title, handle, variants: variants.map(([t, price, available = true]) => ({ title: t, price: String(price), available })),
});

test('compactProduct: bag sizes make the range, a sealed jar only when it is all there is', () => {
  const p = product('Alocasia Venom Tissue Culture', [
    ['Bulk Bagged (5+ plants/bag) (1 unit = 1 plant)', '4.40'],
    ['Individually Bagged (1 plant/bag) (1 unit = 1 plant)', '5.05'],
    ['Sealed Jar (1 plant/jar) (2-4 weeks lead time required)', '6.50'],
  ]);
  assert.deepEqual(compactProduct(p), ['Alocasia Venom', 'alocasia-venom-tissue-culture', 4.4, 5.05, 1]);
  const jarOnly = product('Alocasia Loco Tissue Culture', [['Sealed Jar (1 plant/jar)', '7.10', false]]);
  assert.deepEqual(compactProduct(jarOnly), ['Alocasia Loco', 'alocasia-loco-tissue-culture', 7.1, 7.1, 0]);
});

test('compactProduct: skips what is not a TC plant or has no price', () => {
  assert.equal(compactProduct(product('Acclimation Kit, Medium', [['Default Title', '6.45']])), null);
  assert.equal(compactProduct(product('Alocasia Polly Tissue Culture', [['Default Title', '0']])), null);
  assert.equal(compactProduct({ title: 'Alocasia Polly Tissue Culture', handle: '../x', variants: [{ title: 'D', price: '1' }] }), null);
});

test('names: genus in front twice, quotes, accents, order and "variegated" spellings', () => {
  const idx = buildIndex([
    ['Alocasia Venom', 'a-venom', 3.25, 3.65, 1],
    ['Alocasia Polly Aurea Variegated', 'a-polly', 4.25, 4.65, 1],
    ['Monstera Creme Brulee', 'm-cb', 8.1, 10.2, 1],
    ['Alocasia Polly Pink Variegated', 'a-ppv', 9.7, 9.7, 1],
    ['Monstera Deliciosa Lemon Pom Pom', 'm-lpp', 37.8, 39.25, 1],
    ['Anthurium warocqueanum', 'a-war', 30, 31, 1],
  ]);
  const hit = (v, n) => lookupMarket(idx, v, n)?.title || null;
  assert.equal(hit('Anthurium', 'Alocasia Venom'), 'Alocasia Venom');                 // wrong genus field in front
  assert.equal(hit('Alocasia', 'Alocasia Polly Aurea'), 'Alocasia Polly Aurea Variegated'); // aurea already means variegated
  assert.equal(hit('Anthurium', 'monstera Creme Brûlée'), 'Monstera Creme Brulee');   // accents
  assert.equal(hit('Anthurium', 'Alocasia polly pink var'), 'Alocasia Polly Pink Variegated');
  assert.equal(hit('Anthurium', 'Alocasia Pink Polly Variegata'), 'Alocasia Polly Pink Variegated'); // word order
  assert.equal(hit('Monstera', "Monstera ’Lemon Pom Pom’"), 'Monstera Deliciosa Lemon Pom Pom'); // with / without deliciosa
  assert.equal(hit('Anthurium', 'Anthurium warocqueanum plug'), 'Anthurium warocqueanum'); // "plug" is a size
});

test('names: one word different is a different plant — no match', () => {
  const idx = buildIndex([
    ['Alocasia Nobilis Pink', 'a-np', 2, 3, 1],
    ['Alocasia Black Velvet', 'a-bv', 1, 2, 1],
    ['Alocasia Polly', 'a-p', 1, 2, 1],
  ]);
  assert.equal(lookupMarket(idx, 'Alocasia', 'Nobilis Pink Lava'), null);
  assert.equal(lookupMarket(idx, 'Alocasia', 'Black Velvet Ninja'), null);
  assert.equal(lookupMarket(idx, 'Alocasia', 'Polly Aurea'), null);           // aurea ≠ plain
  assert.equal(lookupMarket(idx, 'Anthurium', 'Polly'), null);                // wrong genus, no genus in the name
  assert.equal(lookupMarket(idx, '', ''), null);
  assert.equal(lookupMarket(null, 'Alocasia', 'Polly'), null);
});

test('lookup: range over the listings in stock there; sold-out ones only when nothing else', () => {
  const idx = buildIndex([
    ['Alocasia Venom', 'v1', 7.1, 7.1, 0],
    ['Alocasia Venom', 'v2', 4.4, 6.5, 1],
    ["Alocasia 'Venom'", 'v3', 3.25, 3.65, 1],
  ]);
  const m = lookupMarket(idx, 'Alocasia', 'Venom');
  assert.equal(m.lo, 3.25);
  assert.equal(m.hi, 6.5);
  assert.equal(m.listings, 2);
  assert.equal(m.soldOut, false);
  assert.match(m.url, /\/search\?q=/);

  const gone = buildIndex([['Alocasia Loco', 'loco', 1.5, 3.6, 0]]);
  const g = lookupMarket(gone, 'Alocasia', 'Loco');
  assert.equal(g.soldOut, true);
  assert.equal(g.listings, 1);
  assert.equal(g.url, 'https://plantswithoutborders.com/products/loco');
});

test('nameWords / nameKey basics', () => {
  assert.deepEqual(nameWords("Philodendron Pastazanum Silver × Plowmanii"), ['philodendron', 'pastazanum', 'silver', 'x', 'plowmanii']);
  const g = new Set(['alocasia', 'anthurium']);
  assert.equal(nameKey(nameWords('Alocasia Alocasia Jacklyn'), g), 'alocasia jacklyn');
});

test('fetchCatalog: reads every page until an empty one, keeps only TC plants', async () => {
  const pages = {
    1: [product('Alocasia Venom Tissue Culture', [['Default Title', '3']]), product('Acclimation Kit', [['Default Title', '6']])],
    2: [product('Alocasia Loco Tissue Culture', [['Default Title', '2', false]])],
    3: [],
  };
  const seen = [];
  const fake = async (url, opts) => {
    seen.push(url);
    assert.equal(opts.credentials, 'omit');
    const page = Number(new URL(url).searchParams.get('page'));
    return { ok: true, status: 200, json: async () => ({ products: pages[page] || [] }) };
  };
  const rows = await fetchCatalog(fake);
  assert.deepEqual(rows.map((r) => r[0]), ['Alocasia Venom', 'Alocasia Loco']);
  assert.equal(seen.length, 3);
});

test('fetchCatalog: a failed page throws, so a half catalog is never saved', async () => {
  const fake = async (url) => {
    const page = Number(new URL(url).searchParams.get('page'));
    if (page === 2) return { ok: false, status: 403, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ products: [product('Alocasia Venom Tissue Culture', [['D', '3']])] }) };
  };
  await assert.rejects(fetchCatalog(fake), /403 on page 2/);
  await assert.rejects(fetchCatalog(async () => { throw new TypeError('Failed to fetch'); }), /Couldn't reach/);
});

test('formatRange, ageLabel, isStale', () => {
  assert.equal(formatRange(3.25, 7.1), '$3.25–$7.10');
  assert.equal(formatRange(5, 5), '$5.00');
  const now = Date.parse('2026-12-23T12:00:00Z');
  assert.equal(ageLabel('2026-12-23T11:30:00Z', now), 'just now');
  assert.equal(ageLabel('2026-12-23T07:00:00Z', now), '5 h ago');
  assert.equal(ageLabel('2026-12-22T10:00:00Z', now), 'yesterday');
  assert.equal(ageLabel('2026-12-19T10:00:00Z', now), '4 days ago');
  assert.equal(ageLabel(null, now), '');
  assert.equal(isStale(new Date(now - MARKET_MAX_AGE_MS + 60e3).toISOString(), now), false);
  assert.equal(isStale(new Date(now - MARKET_MAX_AGE_MS - 60e3).toISOString(), now), true);
  assert.equal(isStale(null, now), true);
});
