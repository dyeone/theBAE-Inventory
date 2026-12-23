// Market prices from Plants Without Borders (plantswithoutborders.com), a
// wholesale tissue-culture shop. The operator asked (2026-12-23) to "count it
// as a consultant": its public catalog gives bae-gin the going price for a
// plant, shown to the live streamer next to our list price and to whoever
// sets list prices (consultant screen, wholesale order lines).
//
// Their site answers plain server requests with a bot check ("Verifying your
// connection…"), but a normal browser can read the Shopify catalog at
// /products.json from another site: Shopify sends
// Access-Control-Allow-Origin: *. So the refresh runs in an admin, CEO or
// consultant's browser (fetchCatalog) and the compact list is saved through
// /api/settings?action=market-save. Everyone else only reads the saved copy.
//
// Matching is by NAME and deliberately strict (same words after the clean-up
// below, in any order). One word off is usually a different plant at a
// different price ("Nobilis Pink Lava" vs "Nobilis Pink", "Black Velvet
// Ninja" vs "Black Velvet"), and a wrong market price on a live is worse than
// none. Pure functions only — tested in pwbMarket.test.js.

export const MARKET_SOURCE = {
  id: 'pwb',
  name: 'Plants Without Borders',
  origin: 'https://plantswithoutborders.com',
};

// Brands that show market prices. bae-gin sells tissue culture from the same
// kind of labs; BAE sells grown anthuriums, where a TC price would mislead.
export const MARKET_BRANDS = ['bae-gin'];

// A saved catalog older than this is refreshed by the next admin / CEO /
// consultant browser that shows a market price.
export const MARKET_MAX_AGE_MS = 24 * 3600 * 1000;

// Shopify serves at most 250 products a page. 60 pages = 15,000 products,
// far above the ~3,700 they list; the loop stops at the first empty page.
const PAGE_SIZE = 250;
const MAX_PAGES = 60;

const cents = (v) => Math.round(v * 100) / 100;

// One Shopify product → [title, handle, lowPrice, highPrice, available(0|1)],
// or null for anything that isn't a tissue-culture plant (acclimation kits).
// The price range covers the bag sizes (bulk / individually bagged); a sealed
// jar is a different, slower product and only counts when it is all they sell.
export function compactProduct(p) {
  const rawTitle = String(p?.title || '');
  if (!/tissue culture/i.test(rawTitle)) return null;
  const title = rawTitle.replace(/\s*tissue culture\s*/i, ' ').replace(/\s+/g, ' ').trim();
  const handle = String(p?.handle || '').trim();
  if (!title || !/^[a-z0-9][a-z0-9-]*$/i.test(handle)) return null;
  const variants = Array.isArray(p?.variants) ? p.variants : [];
  const priced = variants
    .map((v) => ({ jar: /sealed jar/i.test(String(v?.title || '')), price: parseFloat(v?.price), available: !!v?.available }))
    .filter((v) => Number.isFinite(v.price) && v.price > 0);
  const bags = priced.filter((v) => !v.jar);
  const use = bags.length ? bags : priced;
  if (!use.length) return null;
  const prices = use.map((v) => v.price);
  return [title.slice(0, 200), handle.slice(0, 200), cents(Math.min(...prices)), cents(Math.max(...prices)), priced.some((v) => v.available) ? 1 : 0];
}

// Read their whole catalog from the browser. Throws on any failed page so a
// half-read catalog is never saved over a full one.
export async function fetchCatalog(fetchImpl = globalThis.fetch) {
  const listings = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    let res;
    try {
      res = await fetchImpl(`${MARKET_SOURCE.origin}/products.json?limit=${PAGE_SIZE}&page=${page}`, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
    } catch {
      throw new Error(`Couldn't reach ${MARKET_SOURCE.name} — check the internet connection and try again`);
    }
    if (!res.ok) throw new Error(`${MARKET_SOURCE.name} answered ${res.status} on page ${page} — try again later`);
    const body = await res.json();
    const products = Array.isArray(body?.products) ? body.products : null;
    if (!products) throw new Error(`${MARKET_SOURCE.name} sent something unexpected on page ${page}`);
    if (!products.length) return listings;
    for (const p of products) {
      const row = compactProduct(p);
      if (row) listings.push(row);
    }
  }
  return listings;
}

// ── Name matching ───────────────────────────────────────────────────────────

// Spellings that mean the same thing in TC names.
const SYNONYMS = {
  variegated: 'variegata', variegate: 'variegata', varigated: 'variegata',
  variegation: 'variegata', var: 'variegata', gold: 'aurea', aureo: 'aurea',
};
// Words that say nothing about which plant it is.
const FILLER = new Set(['tissue', 'culture', 'tc', 'plant', 'plants', 'plug', 'plugs', 'young', 'cv', 'the', 'a', 'and', 'of']);
// Aurea / albo / mint / marble already mean a variegated plant, so
// "Polly Aurea" and "Polly Aurea Variegated" are the same listing.
const IMPLIES_VARIEGATED = new Set(['aurea', 'albo', 'mint', 'marble', 'marmorata', 'halfmoon']);
// Genus names, so "Anthurium Alocasia Venom" (our genus field holding the
// wrong genus in front of a full name) reads as "Alocasia Venom". The
// catalog's own first words are added when the index is built.
const KNOWN_GENERA = ['alocasia', 'anthurium', 'monstera', 'philodendron', 'begonia', 'syngonium', 'ludisia', 'platycerium', 'colocasia', 'epipremnum', 'scindapsus', 'rhaphidophora', 'xanthosoma', 'caladium', 'hoya', 'calathea', 'goeppertia'];

export function nameWords(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[‘’“”'"`´]/g, '')
    .replace(/×/g, ' x ')
    .replace(/[()[\],./+&!?:;_]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => SYNONYMS[w] || w)
    .filter((w) => !FILLER.has(w));
}

// The words that identify the plant, as a sorted key. Order doesn't matter
// ("Pink Polly" = "Polly Pink"); repeats don't count.
export function nameKey(words, genera) {
  let w = words.slice();
  if (w.length > 1 && w[0] === w[1]) w = w.slice(1);
  if (w.length > 1 && genera.has(w[0]) && genera.has(w[1])) w = w.slice(1);
  let set = new Set(w);
  if ([...set].some((x) => IMPLIES_VARIEGATED.has(x))) set.delete('variegata');
  // Monstera cultivars are written with and without "deliciosa".
  if (set.has('monstera') && set.size > 2) set.delete('deliciosa');
  return [...set].sort().join(' ');
}

// listings → lookup index. Built once per loaded catalog.
export function buildIndex(listings) {
  const genera = new Set(KNOWN_GENERA);
  for (const l of listings || []) {
    const first = nameWords(l[0])[0];
    if (first && first.length > 3) genera.add(first);
  }
  const byKey = new Map();
  for (const l of listings || []) {
    const key = nameKey(nameWords(l[0]), genera);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(l);
  }
  return { byKey, genera, count: (listings || []).length };
}

// Our plant (genus/variety field + name) → its market summary, or null.
//   { lo, hi, listings, soldOut, title, url }
// Prices come from listings in stock there; when every match is sold out the
// summary still shows their last prices, flagged soldOut.
export function lookupMarket(index, variety, name) {
  if (!index) return null;
  const words = nameWords(`${variety || ''} ${name || ''}`);
  if (!words.length) return null;
  const hits = index.byKey.get(nameKey(words, index.genera));
  if (!hits?.length) return null;
  const inStock = hits.filter((l) => l[4]);
  const use = inStock.length ? inStock : hits;
  return {
    lo: Math.min(...use.map((l) => l[2])),
    hi: Math.max(...use.map((l) => l[3])),
    listings: use.length,
    soldOut: !inStock.length,
    title: use[0][0],
    url: use.length === 1 ? productUrl(use[0][1]) : searchUrl(use[0][0]),
  };
}

export const productUrl = (handle) => `${MARKET_SOURCE.origin}/products/${encodeURIComponent(handle)}`;
export const searchUrl = (q) => `${MARKET_SOURCE.origin}/search?q=${encodeURIComponent(String(q || '').trim())}&type=product`;

const money = (v) => `$${Number(v).toFixed(2)}`;
export const formatRange = (lo, hi) => (lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`);

// "today", "yesterday", "3 days ago" — how old the saved prices are.
export function ageLabel(fetchedAt, now = Date.now()) {
  const t = Date.parse(fetchedAt || '');
  if (!Number.isFinite(t)) return '';
  const h = (now - t) / 3600e3;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.floor(h)} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export const isStale = (fetchedAt, now = Date.now()) => {
  const t = Date.parse(fetchedAt || '');
  return !Number.isFinite(t) || now - t > MARKET_MAX_AGE_MS;
};
