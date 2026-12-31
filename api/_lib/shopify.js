// Shopify sync for the For Sale tab's Shopify pool (Admin GraphQL API).
//
// Each plant in the pool is a product: its photos (cover first) and its video,
// its price, its SKU, how many there are (its quantity — nearly always 1;
// several: _lib/units.js), and its short code in the title so the packer can
// find the pot.
//
// NOTHING GOES UP BY ITSELF (operator, 2026-12-25: "everything need to be
// manually confirmed then be live on website, nothing can be automatically
// synced"). Putting a listing up, changing one that's up, and putting one back
// up all need reconcileShopify({ publish: true }) for plants a person just
// confirmed (pool-publish, pool.js) — no other caller may pass it. Any other
// run only takes listings down, and notes on the ones that are up whether the
// plant has changed since (shopify.pending). Taking down stays automatic: a
// plant sold elsewhere must not sell here too. So does a listing's stock going
// DOWN; going up is a change to confirm.
//   in the pool, for sale, priced, photographed  → once confirmed: ACTIVE, in stock
//   in the pool but sitting in an open sale event, or missing price/photo,
//   or taken out of the pool                     → DRAFT (kept; back up once confirmed again)
//   previously published theBAE plants sold / shipped → ACTIVE, 0 in stock
//   trashed / retired / boxed but unsold        → 0 in stock, ARCHIVED
// pullOrders() goes the other way: a paid Shopify order marks its plants sold
// and opens a `shopify-…` box for the packer; once that box has a tracking
// number the order is fulfilled in Shopify (the buyer gets the email). A
// line is matched by SKU; a product made by hand in Shopify has none, so its
// title's lot number + name pick the plant (api/_lib/shopifyMatch.js), and a
// line nothing fits comes in as a placeholder for the packer to fill.
//
// No webhooks (the api function cap, and a missed webhook needs a poll
// anyway): the For Sale tab, the Shipping tab and the packer screen call
// pool-sync, throttled here to one order pull a minute per brand.
//
// Connection (per brand, Vercel env; BRAND = brand id upper-cased, `-` → `_`,
// e.g. SHOPIFY_SHOP_BAE, SHOPIFY_SHOP_BAE_GIN):
//   SHOPIFY_SHOP_<BRAND>            store subdomain (the part before .myshopify.com)
//   SHOPIFY_CLIENT_ID_<BRAND>       Dev Dashboard app, installed on the store —
//   SHOPIFY_CLIENT_SECRET_<BRAND>   tokens come from the client-credentials grant
//                                   (24 h; minted on demand, kept in memory only)
//   or SHOPIFY_ADMIN_TOKEN_<BRAND>  a pre-2026 admin custom app's shpat_ token
//   SHOPIFY_API_VERSION             optional, default 2026-10
// Scopes: write_products, write_inventory, read_locations, write_files,
// write_publications, read_orders, read_customers,
// read/write_merchant_managed_fulfillment_orders.
//
// Tokens never leave this module (not stored, not logged, not returned).
// Sync state (location / publication ids, order cursor, problems) lives in
// app_settings `shopify:<brand>` — readable by any signed-in user, so it
// holds nothing secret.
import crypto from 'crypto';
import { supabase, newId } from './supabase.js';
import { fetchAllById } from './fetchAll.js';
import { parseLineTitle, pickPlant } from './shopifyMatch.js';
import { LABELS, brandOf, speciesOf } from './websiteTab.js';
import { stockOf, takeUnit } from './units.js';

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const FOR_SALE = ['available', 'listed', 'acclimated'];
const SOLD = ['sold', 'shipped', 'delivered'];
export const SHOPIFY_BOX_PREFIX = 'shopify-';
const STATE_NS = 'shopify:';
const LOCK_NS = 'shopify-lock:';
const ORDER_PULL_EVERY_MS = 60 * 1000;
const MAX_PROBLEMS = 60;
// "Sync now" (and the first pull after title matching shipped) reads the
// last week of orders again, so an order that came in before its plant
// could be matched gets another go. Re-reading is harmless — every line
// that's already in a box is skipped.
const LOOKBACK_MS = 7 * 86400000;

const fail = (status, message) => { const e = new Error(message); e.status = status; return e; };
// An error about the whole connection (login, access, rate limit) rather
// than one plant — a run that hits these stops instead of failing every row.
const failAll = (status, message) => { const e = fail(status, message); e.global = true; return e; };

// ─── connection ─────────────────────────────────────────────────────────────

export function shopifyEnvKey(brandId) {
  return String(brandId || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

export function shopifyConfig(brandId) {
  const k = shopifyEnvKey(brandId);
  const raw = String(process.env[`SHOPIFY_SHOP_${k}`] || '').trim();
  if (!raw) return null;
  const shop = raw.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/\.myshopify\.com$/i, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(shop)) return null;
  const token = String(process.env[`SHOPIFY_ADMIN_TOKEN_${k}`] || '').trim();
  const clientId = String(process.env[`SHOPIFY_CLIENT_ID_${k}`] || '').trim();
  const clientSecret = String(process.env[`SHOPIFY_CLIENT_SECRET_${k}`] || '').trim();
  if (!token && !(clientId && clientSecret)) return null;
  return { brandId, shop, token, clientId, clientSecret };
}

const tokenCache = new Map(); // brandId → { token, exp }

async function accessToken(cfg, { fresh = false } = {}) {
  if (cfg.token) return cfg.token;
  const hit = tokenCache.get(cfg.brandId);
  if (!fresh && hit && hit.exp > Date.now() + 60_000) return hit.token;
  const r = await fetch(`https://${cfg.shop}.myshopify.com/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: cfg.clientSecret }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    const why = j.error === 'shop_not_permitted'
      ? 'the app and the store must be in the same Shopify organization'
      : (j.error_description || j.error || `HTTP ${r.status}`);
    throw failAll(502, `Shopify login failed — ${why}. Check the app's client ID/secret and that it's installed on ${cfg.shop}.myshopify.com.`);
  }
  tokenCache.set(cfg.brandId, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 86399) * 1000 });
  return j.access_token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One GraphQL call. Throttling is retried (the bucket refills at the store's
// restore rate); a 401 re-mints a client-credentials token once. GraphQL
// errors throw; userErrors are the caller's to read.
export async function gql(cfg, query, variables = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const token = await accessToken(cfg, { fresh: attempt > 0 && !cfg.token });
    const r = await fetch(`https://${cfg.shop}.myshopify.com/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    if (r.status === 401 && !cfg.token && attempt === 0) { tokenCache.delete(cfg.brandId); continue; }
    if (r.status === 401 || r.status === 403) throw failAll(502, 'Shopify refused the app\'s access — check its scopes and that it\'s still installed');
    if (r.status === 429 || r.status >= 500) { await sleep(1000 * (attempt + 1)); continue; }
    const j = await r.json().catch(() => null);
    if (!j) throw fail(502, `Shopify answered HTTP ${r.status} with no data`);
    const errs = j.errors || [];
    if (errs.some((e) => e?.extensions?.code === 'THROTTLED')) {
      const t = j.extensions?.cost?.throttleStatus;
      const need = (j.extensions?.cost?.requestedQueryCost || 50) - (t?.currentlyAvailable || 0);
      await sleep(Math.min(5000, Math.max(500, (need / (t?.restoreRate || 50)) * 1000)));
      continue;
    }
    if (errs.length) {
      const msg = errs.map((e) => e.message).join('; ');
      const whole = errs.some((e) => ['ACCESS_DENIED', 'SHOP_INACTIVE', 'MAX_COST_EXCEEDED'].includes(e?.extensions?.code));
      throw (whole ? failAll : fail)(502, `Shopify: ${msg}`.slice(0, 400));
    }
    return j.data;
  }
  throw failAll(503, 'Shopify is busy (rate limited) — the next sync will retry');
}

export function userErrorText(list) {
  const errs = (list || []).filter(Boolean);
  return errs.length ? errs.map((e) => e.message).join('; ') : '';
}

// ─── shared state + lock ────────────────────────────────────────────────────

export async function loadState(brandId) {
  const { data } = await supabase.from('app_settings').select('data').eq('id', STATE_NS + brandId).maybeSingle();
  return data?.data && typeof data.data === 'object' ? { ...data.data } : {};
}

async function saveState(brandId, patch, user) {
  const cur = await loadState(brandId);
  const next = { ...cur, ...patch };
  await supabase.from('app_settings').upsert({
    id: STATE_NS + brandId, data: next, updatedAt: new Date().toISOString(), updatedBy: user?.displayName || 'shopify-sync',
  });
  return next;
}

function addProblems(state, list) {
  const keep = (state.problems || []).filter((p) => !list.some((n) => n.key === p.key));
  return [...list, ...keep].slice(0, MAX_PROBLEMS);
}

// One sync per brand at a time (two devices syncing at once would each
// create the same product). Compare-and-set on an app_settings row; the
// holder's random owner id makes release delete only its own lock (a run
// that outlived its lock must not free the next holder's).
async function acquireLock(brandId, ms) {
  const id = LOCK_NS + brandId;
  const owner = crypto.randomUUID();
  const until = new Date(Date.now() + ms).toISOString();
  const { error } = await supabase.from('app_settings').insert({ id, data: { until, owner }, updatedAt: new Date().toISOString(), updatedBy: 'shopify-sync' });
  if (!error) return owner;
  if (error.code !== '23505') return null;
  const { data: cur } = await supabase.from('app_settings').select('data, "updatedAt"').eq('id', id).maybeSingle();
  if (!cur) return null;
  if (cur.data?.until && Date.parse(cur.data.until) > Date.now()) return null;
  const { data: took } = await supabase.from('app_settings')
    .update({ data: { until, owner }, updatedAt: new Date().toISOString() })
    .eq('id', id).eq('updatedAt', cur.updatedAt).select('id');
  return took && took.length ? owner : null;
}

async function releaseLock(brandId, owner) {
  if (!owner) return;
  await supabase.from('app_settings').delete().eq('id', LOCK_NS + brandId).eq('data->>owner', owner);
}

// What was looked up about the store itself, kept for next time.
const lookedUp = (state) => Object.fromEntries(
  ['locationId', 'publicationId', 'channels', 'channelsAt', 'labelFields', 'labelFieldsAt', 'collections', 'collectionsAt'].map((k) => [k, state[k] || null]),
);

// Run something on the store under the brand's lock, waiting out a sync
// that's running (merch.js). run(cfg, state).
export async function withStore(brandId, user, run, { waitMs = 25000 } = {}) {
  const cfg = shopifyConfig(brandId);
  if (!cfg) throw fail(409, 'The website (Shopify) isn\'t connected for this brand yet');
  const until = Date.now() + waitMs;
  let owner = await acquireLock(brandId, 120000);
  while (!owner) {
    if (Date.now() > until) throw fail(409, 'The website is being synced right now — try again in a minute');
    await sleep(2000);
    owner = await acquireLock(brandId, 120000);
  }
  try {
    const state = await loadState(brandId);
    try { return await run(cfg, state); } finally { await saveState(brandId, lookedUp(state), user).catch(() => {}); }
  } finally {
    await releaseLock(brandId, owner);
  }
}

// Does this sale event hold its plants right now? An 'ongoing' event dated
// from yesterday on (an undated one always). Packing / closed events, and
// ongoing ones whose day is past, let their leftovers sell again. Mirrored
// by eventHolds in src/forsale/pools.js and used by api/_lib/pool.js.
export function eventHolds(sale, now = new Date()) {
  if (!sale || sale.status !== 'ongoing') return false;
  const d = String(sale.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
  const y = new Date(now.getTime() - 86400000);
  const cutoff = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  return d >= cutoff;
}

// A website sale (platform "Website…", 2026-11-19) sells ON the website, so
// its plants stay listed; every other holding event hides them there.
// Mirrored by isWebsiteSale in src/forsale/pools.js.
export const isWebsiteSale = (sale) => /^website/i.test(String(sale?.platform || '').trim());

// Events that take their plants off the website right now.
export async function holdingSaleIds(brandId) {
  const { data } = await supabase.from('sales').select('id, status, date, platform').eq('brandId', brandId).eq('status', 'ongoing');
  return new Set((data || []).filter((s) => eventHolds(s) && !isWebsiteSale(s)).map((s) => s.id));
}

// What the For Sale tab shows about the connection. Never secrets.
export async function shopifyPublicState(brandId) {
  const cfg = shopifyConfig(brandId);
  const k = shopifyEnvKey(brandId);
  const env = {
    shop: `SHOPIFY_SHOP_${k}`,
    clientId: `SHOPIFY_CLIENT_ID_${k}`,
    clientSecret: `SHOPIFY_CLIENT_SECRET_${k}`,
    adminToken: `SHOPIFY_ADMIN_TOKEN_${k}`,
  };
  if (!cfg) return { configured: false, env };
  const s = await loadState(brandId);
  return {
    configured: true,
    env,
    shop: `${cfg.shop}.myshopify.com`,
    apiVersion: API_VERSION,
    lastOrderPullAt: s.lastOrderPullAt || null,
    lastListingSyncAt: s.lastListingSyncAt || null,
    // The sales channels listings go on (names only).
    channels: (s.channels || []).map((c) => c.title),
    lastError: s.lastError || null,
    problems: (s.problems || []).slice(0, 30),
  };
}

export async function dismissShopifyProblems(brandId, keys, user) {
  const s = await loadState(brandId);
  const drop = new Set(keys || []);
  await saveState(brandId, { problems: (s.problems || []).filter((p) => !drop.has(p.key)) }, user);
}

// ─── listings ───────────────────────────────────────────────────────────────

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function details(item) {
  const o = item?.listingDetails;
  return o && typeof o === 'object' ? o : {};
}

// "Anthurium crystallinum · KM42" — the code rides in the title so the
// packing slip and the order email both carry it.
export function shopifyTitle(item) {
  const override = String(details(item).title ?? '').trim();
  const name = (override || item.name || item.sku || 'Plant').replace(/\s+/g, ' ').trim();
  const t = item.saleCode ? `${name} · ${item.saleCode}` : name;
  return t.slice(0, 255);
}

export const paragraphs = (lines) => lines.map((l) => `<p>${esc(l)}</p>`).join('');

function shopifyDescription(item) {
  const override = String(details(item).description ?? '').trim();
  const lines = override
    ? override.split(/\n+/)
    : [item.name, item.variety ? `Variety: ${item.variety}` : ''].filter(Boolean);
  if (item.saleCode) lines.push(`Plant code: ${item.saleCode}`);
  // Once it has been up as several it keeps this line, down to the last one:
  // a sale must not turn into a change someone has to confirm.
  lines.push(stockOf(item) > 1 || item.shopify?.several ? 'You receive one like the one pictured.' : 'You receive the exact plant pictured.');
  return paragraphs(lines);
}

const priceOf = (item) => {
  const p = Number(item.listingPrice);
  return Number.isFinite(p) && p > 0 ? p.toFixed(2) : null;
};

// The plant's photos, cover first: its photo list (0053). A cover that isn't
// one of them (a pasted URL, a copied row's photo — or any cover before
// 0053) still leads: it's the picture the plant shows everywhere else.
export function photosOf(item) {
  const list = Array.isArray(item?.photoUrls) ? item.photoUrls.filter((u) => typeof u === 'string' && u) : [];
  const cover = typeof item?.imageUrl === 'string' && item.imageUrl ? item.imageUrl : null;
  return cover && !list.includes(cover) ? [cover, ...list] : list;
}
// The photos the product carries, as last synced (listings made before
// multi-photo stored just the one).
function listedPhotos(sh) {
  if (Array.isArray(sh?.photoUrls)) return sh.photoUrls;
  return sh?.imageUrl ? [sh.imageUrl] : [];
}
// The plant's videos in order (0055: several; videoUrl is the first).
export function videosOf(item) {
  const list = Array.isArray(item?.videoUrls) ? item.videoUrls.filter((u) => typeof u === 'string' && u) : [];
  const first = typeof item?.videoUrl === 'string' && item.videoUrl ? item.videoUrl : null;
  return first && !list.includes(first) ? [first, ...list] : list;
}
// The videos the product carries, as last synced (listings made before
// several videos stored just the one).
function listedVideos(sh) {
  if (Array.isArray(sh?.videoUrls)) return sh.videoUrls;
  return sh?.videoUrl ? [sh.videoUrl] : [];
}
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const mediaBehind = (item, sh) => !sameList(photosOf(item), listedPhotos(sh)) || !sameList(videosOf(item), listedVideos(sh));

function fingerprint(item) {
  return crypto.createHash('sha1')
    .update(JSON.stringify([shopifyTitle(item), shopifyDescription(item), priceOf(item), item.sku]))
    .digest('hex').slice(0, 16);
}

// The listing a plant should have right now, and why.
export function desiredListing(item, openSaleIds) {
  const sh = item.shopify || {};
  const published = Array.isArray(sh.publishedTo) ? sh.publishedTo.length > 0 : sh.published === true;
  const saleArchive = sh.status === 'ARCHIVED' && /^plant is (sold|shipped|delivered)$/.test(sh.reason || '');
  // Only retain existing, previously published BAE listings. Never manufacture
  // historical products, publish drafts, or revive an intentional retirement.
  if (item.brandId === 'bae' && !item.deletedAt && SOLD.includes(item.status)
    && published && sh.productId && sh.variantId && sh.inventoryItemId
    && (sh.status === 'ACTIVE' || saleArchive)) {
    return { want: 'sold-out', reason: `plant is ${item.status}` };
  }
  const forSale = !item.deletedAt && FOR_SALE.includes(item.status) && !item.shipmentBoxId;
  if (!forSale) return { want: 'gone', reason: item.deletedAt ? 'in the trash' : `plant is ${item.status}` };
  if (item.salePool !== 'shopify') return { want: 'paused', reason: 'not in the Shopify pool' };
  if (item.saleId && openSaleIds.has(item.saleId)) return { want: 'paused', reason: 'in an upcoming sale event' };
  if (!priceOf(item)) return { want: 'paused', reason: 'needs a price' };
  if (!photosOf(item).length) return { want: 'paused', reason: 'needs a photo' };
  return { want: 'active', reason: '' };
}

export async function ensureLocation(cfg, state) {
  if (state.locationId) return state.locationId;
  const d = await gql(cfg, 'query { location { id name } }');
  if (!d?.location?.id) throw fail(502, 'Shopify has no primary location — add one in Settings → Locations');
  state.locationId = d.location.id;
  state.dirty = true;
  return state.locationId;
}

// Every sales channel of the store — Online Store, Shop, Point of Sale, a
// custom app's channel (BAE: "theBAE") — and every listing goes on all of
// them (operator, 2026-11-23: listings had been put on the Online Store
// only). Market and B2B catalogs are publications too and are left alone:
// only app channels count. Looked up again every hour, so a channel added
// in Shopify gets every listed plant at the next sync.
const CHANNELS_EVERY_MS = 60 * 60 * 1000;
export function channelsOf(nodes) {
  return (nodes || [])
    .filter((p) => p?.id && (p.catalog?.__typename === 'AppCatalog' || /online store/i.test(p.catalog?.title || '')))
    .map((p) => ({ id: p.id, title: p.catalog?.title || 'Sales channel' }));
}
export async function salesChannels(cfg, state) {
  if (state.channels?.length && Date.now() - Date.parse(state.channelsAt || 0) < CHANNELS_EVERY_MS) return state.channels;
  const d = await gql(cfg, 'query Pubs { publications(first: 50) { nodes { id catalog { __typename title } } } }');
  const list = channelsOf(d?.publications?.nodes);
  if (!list.length) throw failAll(502, 'Shopify lists no sales channels — the listings can\'t be put on the store');
  state.channels = list;
  state.channelsAt = new Date().toISOString();
  return list;
}
// The channels a listing is on. Listings made before every channel counted
// were put on the Online Store only (`published`, its id in publicationId).
function publishedTo(sh, state) {
  if (Array.isArray(sh.publishedTo)) return sh.publishedTo;
  return sh.published && state.publicationId ? [state.publicationId] : [];
}
export function missingChannels(sh, channels, state) {
  const on = new Set(publishedTo(sh, state));
  return (channels || []).filter((c) => !on.has(c.id));
}

// ─── species + brand (BAE) ──────────────────────────────────────────────────
//
// Every listing says which species and brand it is (operator, 2026-12-25;
// websiteTab.js works them out), two ways:
//   the store's own Species and Brand product fields (metafields), found by
//   name, so whatever namespace and key they were made with is fine;
//   and tags, which is what thebae.live's pages pick plants by ("Anthurium" +
//   "Florain"). Tags put on by hand stay, except another species or brand.
// The fields are looked up again every 10 minutes: one added (or given a new
// choice) in Shopify is filled in on every listing at the next sync.
const FIELDS_EVERY_MS = 10 * 60 * 1000;
const TEXT_FIELD = /^(list\.)?(single_line|multi_line)_text_field$/;
const plainWord = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// The store's Species and Brand among its product fields: { species?, brand? }.
export function labelFieldsOf(nodes) {
  const found = {};
  for (const which of ['species', 'brand']) {
    const names = [which, `plant${which}`, `product${which}`];
    // A text field we can fill beats one we can't; the store's own beats
    // Shopify's standard ones. Another app's private fields don't count.
    const rank = (d) => (TEXT_FIELD.test(d.type?.name) ? 0 : 2) + (/^shopify/.test(d.namespace) ? 1 : 0);
    const def = (nodes || [])
      .filter((d) => d?.key && !/^app--/.test(d.namespace) && (names.includes(plainWord(d.name)) || names.includes(plainWord(d.key))))
      .sort((a, b) => rank(a) - rank(b))[0];
    if (!def) continue;
    let choices = null;
    try { choices = JSON.parse((def.validations || []).find((v) => v.name === 'choices')?.value ?? 'null'); } catch { /* none we can read */ }
    found[which] = { name: def.name, namespace: def.namespace, key: def.key, type: def.type?.name || '', choices: Array.isArray(choices) ? choices : null };
  }
  return found;
}
export async function labelFields(cfg, state) {
  if (state.labelFields && Date.now() - Date.parse(state.labelFieldsAt || 0) < FIELDS_EVERY_MS) return state.labelFields;
  const d = await gql(cfg, `query Fields {
    metafieldDefinitions(ownerType: PRODUCT, first: 250) { nodes { name namespace key type { name } validations { name value } } }
  }`);
  state.labelFields = labelFieldsOf(d?.metafieldDefinitions?.nodes);
  state.labelFieldsAt = new Date().toISOString();
  return state.labelFields;
}

// What a plant's listing should carry: { tags, fields, key, notes }. key = all
// of it in one string (kept on the plant, to see when it changed); notes = why
// a field can't be filled.
export const labelsFor = (item, sellerById, fields) => labelsOf({ species: speciesOf(item), brand: brandOf(item, sellerById) }, fields);
export function labelsOf(values, fields) {
  const out = { tags: Object.values(values).filter(Boolean), fields: [], notes: [] };
  for (const [which, value] of Object.entries(values)) {
    const def = fields?.[which];
    if (!def || !value) continue;
    if (!TEXT_FIELD.test(def.type)) { out.notes.push(`Shopify's ${def.name} field isn't a text field, so it can't be filled in from here`); continue; }
    // A field with a list of choices takes only those, as they're spelled there.
    const v = def.choices ? def.choices.find((c) => plainWord(c) === plainWord(value)) : value;
    if (!v) { out.notes.push(`Shopify's ${def.name} field has no choice "${value}" — add it in Shopify`); continue; }
    out.fields.push({ namespace: def.namespace, key: def.key, type: def.type, value: def.type.startsWith('list.') ? JSON.stringify([v]) : v });
  }
  out.key = JSON.stringify([out.tags, out.fields.map((f) => [f.namespace, f.key, f.value])]);
  return out;
}
export const labelsBehind = (sh, labels) => sh.labels?.key !== labels.key;

export async function applyLabels(cfg, sh, labels) {
  const now = new Set(labels.tags.map((t) => t.toLowerCase()));
  const drop = [...new Set([...LABELS, ...(sh.labels?.tags || [])])].filter((t) => !now.has(t.toLowerCase()));
  const d = await gql(cfg, `mutation Labels($id: ID!, $drop: [String!]!, $tags: [String!]!, $fields: [MetafieldsSetInput!]!, $hasFields: Boolean!) {
    tagsRemove(id: $id, tags: $drop) { userErrors { field message } }
    tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
    metafieldsSet(metafields: $fields) @include(if: $hasFields) { userErrors { field message } }
  }`, {
    id: sh.productId, drop, tags: labels.tags, hasFields: labels.fields.length > 0,
    fields: labels.fields.map((f) => ({ ownerId: sh.productId, ...f })),
  });
  const ue = userErrorText([...(d?.tagsRemove?.userErrors || []), ...(d?.tagsAdd?.userErrors || [])]);
  if (ue) throw fail(502, `Shopify species and brand: ${ue}`);
  // A field can have rules of its own in Shopify: say which one said no.
  const refused = (d?.metafieldsSet?.userErrors || []).map((e) => {
    const f = labels.fields[e.field?.[1]];
    return f ? { message: `the ${f.key} field didn't take "${f.value}" (${e.message})` } : e;
  });
  if (refused.length) throw Object.assign(fail(502, `Shopify species and brand: ${userErrorText(refused)}`), { onlyFields: true });
  sh.labels = { tags: labels.tags, key: labels.key };
}

// ─── collections (BAE) ──────────────────────────────────────────────────────
//
// Every plant goes in the store's Plants collection and all merch in Merch
// (operator, 2026-12-31), as part of making it live. The collections are the
// store's own, found by name — never made here — and looked up again every 10
// minutes. sh.collection = the one we put it in, so a listing someone takes
// out by hand in Shopify isn't put back.
export function collectionsOf(nodes) {
  const out = {};
  for (const [kind, title] of [['plants', 'Plants'], ['merch', 'Merch']]) {
    const c = (nodes || []).find((n) => plainWord(n?.title) === kind) || (nodes || []).find((n) => n?.handle === kind);
    if (c) out[kind] = { id: c.id, title: c.title || title };
  }
  return out;
}
export async function storeCollections(cfg, state) {
  if (state.collections && Date.now() - Date.parse(state.collectionsAt || 0) < FIELDS_EVERY_MS) return state.collections;
  const d = await gql(cfg, 'query Colls { collections(first: 250) { nodes { id title handle } } }');
  state.collections = collectionsOf(d?.collections?.nodes);
  state.collectionsAt = new Date().toISOString();
  return state.collections;
}
export const noCollection = (title) => `Shopify has no "${title}" collection — add one with that name there`;
export async function joinCollection(cfg, sh, collection) {
  const d = await gql(cfg, `mutation Join($product: ProductUpdateInput!) {
    productUpdate(product: $product) { product { id } userErrors { field message } }
  }`, { product: { id: sh.productId, collectionsToJoin: [collection.id] } });
  const ue = userErrorText(d?.productUpdate?.userErrors);
  if (ue) throw fail(502, `It's live, but not in Shopify's ${collection.title} collection: ${ue}`);
  sh.collection = collection.id;
}

// Up to 10 photos + 5 videos per plant; room to spare for strays.
const MEDIA_FIELDS = 'media(first: 50) { nodes { id mediaContentType } }';
const isVideoMedia = (n) => n.mediaContentType === 'VIDEO' || n.mediaContentType === 'EXTERNAL_VIDEO';

async function productMedia(cfg, productId) {
  const d = await gql(cfg, `query PM($id: ID!) { product(id: $id) { id ${MEDIA_FIELDS} } }`, { id: productId });
  return d?.product?.media?.nodes || [];
}

// Shopify won't fetch a video from a URL — it has to be staged: ask for an
// upload target, POST the bytes there, then attach the resourceUrl.
async function stageVideo(cfg, videoUrl, item) {
  const r = await fetch(videoUrl);
  if (!r.ok) throw fail(502, `Couldn't read the plant's video (HTTP ${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  const ext = (videoUrl.split('?')[0].split('.').pop() || 'mp4').toLowerCase();
  const mimeType = { mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v' }[ext] || 'video/mp4';
  const filename = `${(item.saleCode || item.sku || 'plant').replace(/[^\w-]+/g, '-')}.${ext}`;
  const d = await gql(cfg, `mutation Stage($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } }
  }`, { input: [{ filename, mimeType, resource: 'VIDEO', fileSize: String(buf.length), httpMethod: 'POST' }] });
  const ue = userErrorText(d?.stagedUploadsCreate?.userErrors);
  const t = d?.stagedUploadsCreate?.stagedTargets?.[0];
  if (ue || !t) throw fail(502, `Shopify video upload: ${ue || 'no upload target'}`);
  const fd = new FormData();
  for (const p of t.parameters || []) fd.append(p.name, p.value);
  fd.append('file', new Blob([buf], { type: mimeType }), filename);
  const up = await fetch(t.url, { method: 'POST', body: fd });
  if (!up.ok) throw fail(502, `Shopify video upload failed (HTTP ${up.status})`);
  return t.resourceUrl;
}

export async function setQuantity(cfg, state, inventoryItemId, quantity, from) {
  const locationId = await ensureLocation(cfg, state);
  const d = await gql(cfg, `mutation Qty($input: InventorySetQuantitiesInput!, $key: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { code field message } }
  }`, {
    key: crypto.randomUUID(),
    input: {
      name: 'available', reason: 'correction',
      quantities: [{ inventoryItemId, locationId, quantity, changeFromQuantity: from ?? null }],
    },
  });
  const errs = d?.inventorySetQuantities?.userErrors || [];
  if (!errs.length) return { ok: true };
  if (errs.some((e) => e.code === 'CHANGE_FROM_QUANTITY_STALE')) return { ok: false, stale: true };
  // A variant not stocked at the location yet: activate it there instead.
  if (errs.some((e) => /stock|activ|location/i.test(`${e.code} ${e.message}`))) {
    const a = await gql(cfg, `mutation Act($item: ID!, $loc: ID!, $n: Int, $key: String!) {
      inventoryActivate(inventoryItemId: $item, locationId: $loc, available: $n) @idempotent(key: $key) { userErrors { field message } }
    }`, { item: inventoryItemId, loc: locationId, n: quantity, key: crypto.randomUUID() });
    const ae = userErrorText(a?.inventoryActivate?.userErrors);
    if (!ae) return { ok: true };
    throw fail(502, `Shopify stock: ${ae}`);
  }
  throw fail(502, `Shopify stock: ${userErrorText(errs)}`);
}

async function storeStock(cfg, state, inventoryItemId) {
  const loc = await ensureLocation(cfg, state);
  const d = await gql(cfg, `query Stock($id: ID!, $loc: ID!) {
    inventoryItem(id: $id) { inventoryLevel(locationId: $loc) { quantities(names: ["available"]) { quantity } } }
  }`, { id: inventoryItemId, loc });
  const n = d?.inventoryItem?.inventoryLevel?.quantities?.[0]?.quantity;
  return Number.isInteger(n) ? n : null;
}

// Put a listing's stock on the store, against what we last set there. If the
// store has fewer by now, it sold some we haven't read the orders of yet:
// those stay sold — only the difference is applied, and reading the orders
// brings the plant down by the same number. If it has more (a cancelled order
// restocked it, a hand edit), the app's count wins.
async function setStock(cfg, state, sh, quantity) {
  const from = sh.qty ?? null;
  const r = await setQuantity(cfg, state, sh.inventoryItemId, quantity, from);
  if (r.stale) {
    const now = await storeStock(cfg, state, sh.inventoryItemId);
    const to = from > 0 && now != null && now < from ? Math.max(0, now + quantity - from) : quantity;
    const again = await setQuantity(cfg, state, sh.inventoryItemId, to, now);
    if (again.stale) throw fail(409, 'The website\'s stock changed while this ran — try again');
  }
  sh.qty = quantity;
}

export async function setStatus(cfg, productId, status) {
  const d = await gql(cfg, `mutation St($product: ProductUpdateInput!) {
    productUpdate(product: $product) { product { id status } userErrors { field message } }
  }`, { product: { id: productId, status } });
  const ue = userErrorText(d?.productUpdate?.userErrors);
  if (ue) throw fail(502, `Shopify: ${ue}`);
}

async function applySoldOut(cfg, state, sh, assertRetained) {
  const remote = await gql(cfg, 'query SoldOutProduct($id: ID!) { product(id: $id) { id status } }', { id: sh.productId });
  if (!remote?.product) throw fail(502, 'Shopify sold-out product no longer exists');
  // A manual Shopify draft/archive wins over cached ACTIVE metadata. The
  // narrowly recognized legacy automatic sale archive may still be restored.
  if (remote.product.status === 'DRAFT' || (remote.product.status === 'ARCHIVED' && sh.status !== 'ARCHIVED')) {
    throw Object.assign(fail(409, 'Listing changed outside inventory'), { privateStatus: remote.product.status });
  }
  const d = await gql(cfg, `mutation SoldOutVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id } userErrors { field message } }
  }`, { productId: sh.productId, variants: [{ id: sh.variantId, inventoryPolicy: 'DENY', inventoryItem: { tracked: true } }] });
  const ue = userErrorText(d?.productVariantsBulkUpdate?.userErrors);
  if (ue || !d?.productVariantsBulkUpdate?.productVariants?.some((v) => v.id === sh.variantId)) {
    throw fail(502, `Shopify sold-out inventory: ${ue || 'inventory policy not confirmed'}`);
  }
  let result = await setQuantity(cfg, state, sh.inventoryItemId, 0, null);
  if (result.stale) result = await setQuantity(cfg, state, sh.inventoryItemId, 0, null);
  if (!result.ok) throw fail(502, 'Shopify sold-out quantity changed — the next sync will retry');
  sh.qty = 0;
  await assertRetained();
  if (sh.status !== 'ACTIVE') {
    const latest = await gql(cfg, 'query SoldOutProduct($id: ID!) { product(id: $id) { id status } }', { id: sh.productId });
    if (!latest?.product) throw fail(502, 'Shopify sold-out product no longer exists');
    if (latest.product.status === 'DRAFT' || (latest.product.status === 'ARCHIVED' && remote.product.status !== 'ARCHIVED')) {
      throw Object.assign(fail(409, 'Listing changed outside inventory'), { privateStatus: latest.product.status });
    }
    await assertRetained();
    if (latest.product.status !== 'ACTIVE') await setStatus(cfg, sh.productId, 'ACTIVE');
    sh.status = 'ACTIVE';
  }
  await assertRetained();
}

async function createListing(cfg, state, item) {
  const title = shopifyTitle(item);
  const photos = photosOf(item);
  const videos = videosOf(item);
  // Photos in gallery order (the first is the product's featured image),
  // then the videos.
  const media = photos.map((url) => ({ originalSource: url, mediaContentType: 'IMAGE', alt: title }));
  for (const url of videos) media.push({ originalSource: await stageVideo(cfg, url, item), mediaContentType: 'VIDEO', alt: title });
  const d = await gql(cfg, `mutation Create($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
    productCreate(product: $product, media: $media) {
      product { id handle variants(first: 1) { nodes { id inventoryItem { id } } } ${MEDIA_FIELDS} }
      userErrors { field message }
    }
  }`, {
    product: {
      title, descriptionHtml: shopifyDescription(item), status: 'DRAFT',
      tags: ['plant-inventory', ...(item.saleCode ? [item.saleCode] : [])],
    },
    media,
  });
  const ue = userErrorText(d?.productCreate?.userErrors);
  const p = d?.productCreate?.product;
  if (ue || !p) throw fail(502, `Shopify: ${ue || 'product not created'}`);
  const v = p.variants?.nodes?.[0];
  return {
    productId: p.id,
    handle: p.handle,
    variantId: v?.id || null,
    inventoryItemId: v?.inventoryItem?.id || null,
    status: 'DRAFT',
    photoUrls: photos,
    videoUrls: videos,
    videoUrl: videos[0] || null,
    // Title + description went up with exactly these values.
    fp: fingerprint(item),
    createdAt: new Date().toISOString(),
  };
}

// Put a product on these sales channels. All at once; if Shopify refuses any,
// one by one, so the channels that take are kept and only the refused ones
// are tried again next time.
export async function publishOn(cfg, state, sh, channels) {
  const publish = (list) => gql(cfg, `mutation Pub($id: ID!, $input: [PublicationInput!]!) {
    publishablePublish(id: $id, input: $input) { userErrors { field message } }
  }`, { id: sh.productId, input: list.map((c) => ({ publicationId: c.id })) })
    .then((d) => userErrorText(d?.publishablePublish?.userErrors));
  const on = new Set(publishedTo(sh, state));
  const refused = [];
  if (!(await publish(channels))) channels.forEach((c) => on.add(c.id));
  else {
    for (const c of channels) {
      const ue = await publish([c]);
      if (ue) refused.push(`${c.title} (${ue})`); else on.add(c.id);
    }
  }
  sh.publishedTo = [...on];
  delete sh.published;
  if (refused.length) throw fail(502, `Shopify didn't put it on ${refused.join('; ')}`);
}

// Make the product match the plant. Every step is checked against the
// stored state, so a run that died half way just carries on next time.
async function applyActive(cfg, state, item, sh, channels, assertCurrent) {
  if (sh.price !== priceOf(item) || sh.sku !== item.sku) {
    const d = await gql(cfg, `mutation Var($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id } userErrors { field message } }
    }`, { productId: sh.productId, variants: [{ id: sh.variantId, price: priceOf(item), inventoryItem: { sku: item.sku, tracked: true } }] });
    const ue = userErrorText(d?.productVariantsBulkUpdate?.userErrors);
    if (ue) throw fail(502, `Shopify price: ${ue}`);
    sh.price = priceOf(item);
    sh.sku = item.sku;
  }
  if (sh.fp && sh.fp !== fingerprint(item)) {
    const d = await gql(cfg, `mutation Upd($product: ProductUpdateInput!) {
      productUpdate(product: $product) { product { id } userErrors { field message } }
    }`, { product: { id: sh.productId, title: shopifyTitle(item), descriptionHtml: shopifyDescription(item) } });
    const ue = userErrorText(d?.productUpdate?.userErrors);
    if (ue) throw fail(502, `Shopify: ${ue}`);
  }
  // Photos and videos. Whatever changed is swapped out whole — the photos
  // as a set (≤ 10, Shopify fetches them from our public URLs), the videos
  // as a set (staged one by one) — against what the product holds right
  // now, so media left by a run that died half way is cleared too. The new
  // media goes up BEFORE the old comes down, so a failed add leaves the old
  // photos showing, never an empty listing. Then photos first, videos last.
  const photos = photosOf(item);
  const videos = videosOf(item);
  const photosChanged = !sameList(photos, listedPhotos(sh));
  const videoChanged = !sameList(videos, listedVideos(sh));
  if (photosChanged || videoChanged) {
    const alt = shopifyTitle(item);
    const now = await productMedia(cfg, sh.productId);
    const drop = now.filter((n) => (photosChanged && n.mediaContentType === 'IMAGE') || (videoChanged && isVideoMedia(n))).map((n) => n.id);
    const add = photosChanged ? photos.map((url) => ({ originalSource: url, mediaContentType: 'IMAGE', alt })) : [];
    if (videoChanged) for (const url of videos) add.push({ originalSource: await stageVideo(cfg, url, item), mediaContentType: 'VIDEO', alt });
    let nodes = now;
    if (add.length) {
      const d = await gql(cfg, `mutation Media($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
        productUpdate(product: $product, media: $media) { product { id ${MEDIA_FIELDS} } userErrors { field message } }
      }`, { product: { id: sh.productId }, media: add });
      const ue = userErrorText(d?.productUpdate?.userErrors);
      if (ue) throw fail(502, `Shopify media: ${ue}`);
      nodes = d?.productUpdate?.product?.media?.nodes || [];
    }
    if (drop.length) {
      const d = await gql(cfg, `mutation Del($ids: [ID!]!) { fileDelete(fileIds: $ids) { deletedFileIds userErrors { field message } } }`, { ids: drop });
      const ue = userErrorText(d?.fileDelete?.userErrors);
      if (ue && !/not found|does not exist/i.test(ue)) throw fail(502, `Shopify media: ${ue}`);
    }
    nodes = nodes.filter((n) => !drop.includes(n.id));
    sh.photoUrls = photos;
    sh.videoUrls = videos;
    sh.videoUrl = videos[0] || null;
    delete sh.imageUrl; delete sh.imageMediaId; delete sh.videoMediaId;
    // New photos land after kept videos; move the videos back to the end,
    // in their order. The moves run one after another, so sending each
    // video to the last slot in turn leaves them last, still in order.
    const vids = nodes.filter(isVideoMedia);
    const firstVid = nodes.findIndex(isVideoMedia);
    if (vids.length && firstVid !== nodes.length - vids.length) {
      await gql(cfg, `mutation Ord($id: ID!, $moves: [MoveInput!]!) { productReorderMedia(id: $id, moves: $moves) { userErrors { field message } } }`,
        { id: sh.productId, moves: vids.map((v) => ({ id: v.id, newPosition: String(nodes.length - 1) })) }).catch(() => {});
    }
  }
  if (sh.qty !== stockOf(item)) {
    await assertCurrent();
    await setStock(cfg, state, sh, stockOf(item));
  }
  if (stockOf(item) > 1) sh.several = true;
  if (sh.status !== 'ACTIVE') {
    await assertCurrent();
    await setStatus(cfg, sh.productId, 'ACTIVE');
    sh.status = 'ACTIVE';
  }
  const missing = missingChannels(sh, channels || await salesChannels(cfg, state), state);
  if (missing.length) {
    await assertCurrent();
    await publishOn(cfg, state, sh, missing);
  }
  sh.fp = fingerprint(item);
  // A sale can happen during an external inventory/publication request. The
  // caller compensates under the same lock before saving/releasing the run.
  await assertCurrent();
}

// Which of these products are no longer in the store (someone deleted them in
// Shopify). Can't be asked → none, and the plants are handled as before.
async function deletedProducts(cfg, ids) {
  const gone = new Set();
  try {
    for (let k = 0; k < ids.length; k += 100) {
      const ask = ids.slice(k, k + 100);
      const d = await gql(cfg, 'query Exist($ids: [ID!]!) { nodes(ids: $ids) { id } }', { ids: ask });
      if (d?.nodes?.length !== ask.length) return new Set();
      ask.forEach((id, i) => { if (d.nodes[i] === null) gone.add(id); });
    }
  } catch { return new Set(); }
  return gone;
}
// What's left of a plant's sync state without its listing: its order, if any.
const ORDER_KEYS = ['orderGid', 'orderName', 'lineItemGid', 'fulfilledAt', 'fulfillmentId', 'trackingNumber'];
const withoutListing = (sh) => Object.fromEntries(ORDER_KEYS.filter((k) => k in sh).map((k) => [k, sh[k]]));

// false when the row is no longer this brand's (moved / purged mid-run).
async function writeItemShopify(brandId, itemId, sh) {
  const { data, error } = await supabase.from('inventory_items').update({ shopify: sh }).eq('id', itemId).eq('brandId', brandId).select('id');
  if (error) throw fail(500, error.message);
  return !!(data && data.length);
}

// Archive a listing whose plant this brand no longer tracks (moved to the
// other brand, deleted for good). Failures queue it in the brand's state;
// every reconcile retries the queue first.
async function archiveListing(cfg, state, sh) {
  if (sh.inventoryItemId && sh.qty !== 0) await setQuantity(cfg, state, sh.inventoryItemId, 0, null).catch(() => {});
  try {
    await setStatus(cfg, sh.productId, 'ARCHIVED');
  } catch (e) {
    if (!/does not exist|not found/i.test(e.message || '')) throw e;
  }
}

export async function queueShopifyRetire(brandId, sh, user) {
  if (!sh?.productId) return;
  const state = await loadState(brandId);
  const retire = (state.retire || []).filter((r) => r.productId !== sh.productId);
  retire.push({ productId: sh.productId, inventoryItemId: sh.inventoryItemId || null, qty: sh.qty ?? null, at: new Date().toISOString() });
  await saveState(brandId, { retire: retire.slice(-200) }, user);
}

// Bring the store in line with the plants. `itemIds` = just these plants;
// null = every plant in the Shopify pool or with a listing. Takedowns go
// first (a plant sold elsewhere must leave the store before anything else
// is tried), then pauses, then listings. Stops when the time budget runs
// out or Shopify itself is failing; `remaining` = still to do.
// publish: a person confirmed exactly these itemIds — put them up / update
// them. Without it nothing goes up or changes on the store (see the top).
export async function reconcileShopify(brandId, { itemIds = null, user = null, budgetMs = 30000, stockOnly = false, publish = false } = {}) {
  if (publish && !(itemIds && itemIds.length)) throw fail(400, 'Only plants picked by a person can be published');
  const cfg = shopifyConfig(brandId);
  if (!cfg) return { configured: false };
  const owner = await acquireLock(brandId, budgetMs + 60000);
  if (!owner) return { configured: true, busy: true, processed: 0, changedIds: [], remaining: null };
  const started = Date.now();
  const fullPass = !(itemIds && itemIds.length);
  const changedIds = [];
  const publishedIds = [];
  const remainingIds = [];
  const errors = [];
  let processed = 0;
  let remaining = 0;
  let streak = 0;   // consecutive connection-wide failures
  const outOfTime = () => Date.now() - started > budgetMs || streak >= 3;
  const state = await loadState(brandId);
  const retired = new Set();
  try {
    // Listings whose plant this brand no longer tracks (moved / deleted).
    for (const r of state.retire || []) {
      if (outOfTime()) break;
      try { await archiveListing(cfg, state, r); retired.add(r.productId); streak = 0; } catch (e) { if (e.global) streak += 1; }
    }

    let rows;
    if (!fullPass) {
      rows = [];
      for (let k = 0; k < itemIds.length; k += 200) {
        const { data, error } = await supabase.from('inventory_items').select('*').eq('brandId', brandId).in('id', itemIds.slice(k, k + 200));
        if (error) throw fail(500, error.message);
        rows.push(...(data || []));
      }
    } else {
      rows = await fetchAllById(() => supabase.from('inventory_items').select('*')
        .eq('brandId', brandId).or('salePool.eq.shopify,shopify.not.is.null'));
    }
    const holding = await holdingSaleIds(brandId);
    // Unknown when Shopify can't be asked: listings then fall back to "on
    // some channel", and applyActive asks again (failing per plant).
    const channels = stockOnly ? null : await salesChannels(cfg, state).catch(() => null);

    // Species and brand: they go up with a confirmed listing (BAE). Without
    // the sellers a brand could come out wrong, so then they're left; without
    // the store's fields the tags still go.
    const labelNotes = new Set();
    let labelsOfItem = null;
    let plants = null;   // the Plants collection
    if (brandId === 'bae' && !stockOnly) {
      const { data: sellers, error } = await supabase.from('sellers').select('id, name').eq('brandId', brandId);
      if (!error) {
        const sellerById = new Map((sellers || []).map((s) => [s.id, s]));
        const fields = await labelFields(cfg, state).catch((e) => {
          labelNotes.add(`Couldn't look up the Species and Brand fields — ${e.message}`);
          return state.labelFields || (publish ? {} : null);
        });
        if (fields) labelsOfItem = (item) => labelsFor(item, sellerById, fields);
      }
      try {
        plants = (await storeCollections(cfg, state)).plants || null;
        if (!plants) labelNotes.add(noCollection('Plants'));
      } catch (e) {
        labelNotes.add(`Couldn't look up the collections — ${e.message}`);
        plants = state.collections?.plants || null;
      }
    }

    const RANK = { gone: 0, paused: 1, 'sold-out': 2, active: 3 };
    const rank = ({ want, sh }) => want === 'sold-out' && sh.status === 'ACTIVE' && sh.qty === 0
      && /^plant is (sold|shipped|delivered)$/.test(sh.reason || '') ? 4 : RANK[want];
    const retiring = new Set((state.retire || []).map((r) => r.productId));
    const recentFail = (sh) => !!sh.errorAt && Date.now() - Date.parse(sh.errorAt) < 10 * 60 * 1000;
    // A listing deleted in Shopify is forgotten: the plant reads as not live,
    // and confirming it makes a new one. (Sold-out and archived ones aren't
    // coming back, so they aren't asked about.)
    const deleted = stockOnly ? new Set() : await deletedProducts(cfg, rows.filter((i) => {
      const { want } = desiredListing(i, holding);
      return i.shopify?.productId && (want === 'active' || (want !== 'sold-out' && i.shopify.status !== 'ARCHIVED'));
    }).map((i) => i.shopify.productId));
    const plan = [];
    for (const item of rows) {
      let sh = { ...(item.shopify || {}) };
      if (deleted.has(sh.productId)) {
        sh = withoutListing(sh);
        if (!(await writeItemShopify(brandId, item.id, sh))) continue;
        changedIds.push(item.id);
      }
      let { want, reason } = desiredListing(item, holding);
      if (retiring.has(sh.productId)) { want = 'gone'; reason = 'listing is being retired'; }
      if (stockOnly && want === 'active') continue;
      const listed = !!sh.productId;
      const labels = labelsOfItem && want === 'active' ? labelsOfItem(item) : null;
      labels?.notes.forEach((n) => labelNotes.add(n));
      // Fewer than the store still sells (one went elsewhere, or a person set
      // it lower): the store follows at once, or it would sell one too many.
      if (want === 'active' && !publish && sh.status === 'ACTIVE' && sh.qty > stockOf(item)) {
        if (outOfTime()) { remaining += 1; remainingIds.push(item.id); continue; }
        try {
          await setStock(cfg, state, sh, stockOf(item));
          sh.error = null; sh.errorAt = null;
          streak = 0;
        } catch (e) {
          if (e.global) streak += 1;
          sh.error = String(e.message || e).slice(0, 300);
          sh.errorAt = new Date().toISOString();
          errors.push({ id: item.id, sku: item.sku, error: sh.error });
        }
        if (!(await writeItemShopify(brandId, item.id, sh))) continue;
        changedIds.push(item.id);
      }
      let needs;
      if (want === 'active') needs = !listed || sh.status !== 'ACTIVE' || sh.fp !== fingerprint(item) || sh.qty !== stockOf(item)
        || (channels ? missingChannels(sh, channels, state).length > 0 : !publishedTo(sh, state).length)
        || mediaBehind(item, sh)
        || sh.price !== priceOf(item) || sh.sku !== item.sku
        || (!!labels && labelsBehind(sh, labels))
        || (!!plants && sh.collection !== plants.id);
      else if (want === 'sold-out') needs = true; // also correct external cancellation restocks
      else if (want === 'paused') needs = listed && sh.status !== 'DRAFT' && sh.status !== 'ARCHIVED';
      else needs = listed && sh.status !== 'ARCHIVED';
      if (want === 'active' && !publish) {
        // Up, and the plant has changed since (or changed back): say so.
        const pending = needs && sh.status === 'ACTIVE' && sh.qty > 0;
        if (pending !== !!sh.pending) {
          if (pending) sh.pending = true; else delete sh.pending;
          if (await writeItemShopify(brandId, item.id, sh)) changedIds.push(item.id);
        }
        continue;
      }
      if (publish && want === 'active' && !needs) publishedIds.push(item.id);
      if (needs) plan.push({ item, sh, want, reason });
    }
    plan.sort((a, b) => (rank(a) - rank(b)) || (Number(recentFail(a.sh)) - Number(recentFail(b.sh)))
      || (a.want === 'sold-out' && b.want === 'sold-out'
        ? (Date.parse(a.sh.syncedAt || '') || 0) - (Date.parse(b.sh.syncedAt || '') || 0) : 0));

    const currentIntent = async (id) => {
      const { data, error } = await supabase.from('inventory_items').select('*').eq('brandId', brandId).eq('id', id).maybeSingle();
      if (error) throw fail(500, error.message);
      const intent = data ? desiredListing(data, await holdingSaleIds(brandId)) : { want: 'gone', reason: 'plant no longer tracked' };
      if (retiring.has(data?.shopify?.productId)) return { want: 'gone', reason: 'listing is being retired' };
      return intent;
    };
    const takeDown = async (sh, want, itemId) => {
      delete sh.pending;
      if (want === 'sold-out') await applySoldOut(cfg, state, sh, async () => {
        const intent = await currentIntent(itemId);
        if (intent.want !== 'sold-out') throw Object.assign(fail(409, 'Plant changed during sold-out sync'), { listingIntent: intent });
      });
      else if (want === 'paused') { await setStatus(cfg, sh.productId, 'DRAFT'); sh.status = 'DRAFT'; }
      else {
        if (sh.qty !== 0 && sh.inventoryItemId) { await setQuantity(cfg, state, sh.inventoryItemId, 0, null); sh.qty = 0; }
        await setStatus(cfg, sh.productId, 'ARCHIVED'); sh.status = 'ARCHIVED';
      }
    };

    for (const entry of plan) {
      const { item, sh } = entry;
      let { want, reason } = entry;
      if (outOfTime()) { remaining += 1; remainingIds.push(item.id); continue; }
      processed += 1;
      let createdHere = false;
      try {
        // A plant can sell after this batch was planned, including while a
        // preceding plant uploads media. Re-check before doing any work.
        ({ want, reason } = await currentIntent(item.id));
        if (!publish && want === 'active') continue;
        if (want === 'active') {
          if (!sh.productId) {
            Object.assign(sh, await createListing(cfg, state, item));
            createdHere = true;
            // Save the product id at once: whatever fails next, the next
            // run updates this product instead of making a second one.
            if (!(await writeItemShopify(brandId, item.id, { ...sh, error: null }))) {
              await archiveListing(cfg, state, sh).catch(() => queueShopifyRetire(brandId, sh, user));
              continue;
            }
          }
          const assertCurrent = async () => {
            const intent = await currentIntent(item.id);
            if (intent.want !== 'active') throw Object.assign(fail(409, 'Plant changed during Shopify sync'), { listingIntent: intent });
          };
          try { await applyActive(cfg, state, item, sh, channels, assertCurrent); }
          catch (e) {
            // A later network/publication failure must not skip compensation
            // when stock was already raised and the plant sold meanwhile.
            const intent = e.listingIntent || await currentIntent(item.id);
            if (intent.want === 'active') throw e;
            ({ want, reason } = intent);
            await takeDown(sh, want, item.id);
          }
        } else {
          if (!sh.productId) continue;
          await takeDown(sh, want, item.id);
        }
        sh.reason = reason || null;
        sh.error = null;
        sh.errorAt = null;
        sh.syncedAt = new Date().toISOString();
        streak = 0;
      } catch (caught) {
        let e = caught;
        if (e.listingIntent) {
          ({ want, reason } = e.listingIntent);
          try {
            await takeDown(sh, want, item.id);
            sh.reason = reason || null; sh.error = null; sh.errorAt = null;
            sh.syncedAt = new Date().toISOString();
            if (await writeItemShopify(brandId, item.id, sh)) changedIds.push(item.id);
            else await queueShopifyRetire(brandId, sh, user).catch(() => {});
            continue;
          } catch (next) { e = next; }
        }
        if (e.privateStatus) {
          sh.status = e.privateStatus;
          sh.reason = 'listing changed outside inventory';
          sh.error = null;
          sh.errorAt = null;
          sh.syncedAt = new Date().toISOString();
          if (await writeItemShopify(brandId, item.id, sh)) changedIds.push(item.id);
          continue;
        }
        if (want === 'sold-out' && sh.status === 'ACTIVE') {
          await archiveListing(cfg, state, sh).then(() => { sh.status = 'ARCHIVED'; sh.reason = reason; }).catch(() => {});
        }
        if (e.global) streak += 1; else streak = 0;
        sh.error = String(e.message || e).slice(0, 300);
        sh.errorAt = new Date().toISOString();
        errors.push({ id: item.id, sku: item.sku, error: sh.error });
      }
      // Last, and on their own: a listing that's up stays up if its species,
      // brand or collection don't take — confirming it again tries them again.
      if (publish && want === 'active' && sh.status === 'ACTIVE' && !sh.error) {
        const labels = labelsOfItem?.(item);
        const failed = [];
        for (const step of [
          labels && labelsBehind(sh, labels) && (() => applyLabels(cfg, sh, labels)),
          plants && sh.collection !== plants.id && (() => joinCollection(cfg, sh, plants)),
        ]) {
          if (!step) continue;
          try { await step(); } catch (e) {
            if (e.global) streak += 1;
            failed.push(String(e.message || e));
          }
        }
        if (failed.length) {
          sh.error = failed.join(' · ').slice(0, 300);
          sh.errorAt = new Date().toISOString();
          errors.push({ id: item.id, sku: item.sku, error: sh.error });
        }
        if (!sh.error) { delete sh.pending; publishedIds.push(item.id); }
      }
      if (await writeItemShopify(brandId, item.id, sh)) changedIds.push(item.id);
      else if (createdHere || sh.productId) await queueShopifyRetire(brandId, sh, user).catch(() => {});
    }
    // Re-read the queue: entries added during this run must survive.
    const fresh = await loadState(brandId);
    await saveState(brandId, {
      ...(retired.size ? { retire: (fresh.retire || []).filter((r) => !retired.has(r.productId)) } : {}),
      ...lookedUp(state),
      lastListingSyncAt: new Date().toISOString(),
      lastError: errors.length ? `${errors.length} listing${errors.length === 1 ? '' : 's'} failed — see the plants marked in red`
        : [...labelNotes].join(' · ').slice(0, 400) || null,
    }, user);
  } finally {
    await releaseLock(brandId, owner);
  }
  return { configured: true, processed, remaining, remainingIds, changedIds, publishedIds, errors: publish ? errors : errors.slice(0, 20) };
}

// Take a listing down for good (the plant moved to another brand or is
// being deleted for good). Never throws: a failure is queued for the next
// reconcile, so no live listing is left that nothing tracks.
export async function retireShopifyListing(brandId, sh, user = null) {
  if (!sh?.productId || sh.status === 'ARCHIVED') return;
  const cfg = shopifyConfig(brandId);
  if (!cfg) { await queueShopifyRetire(brandId, sh, user).catch(() => {}); return; }
  try {
    const state = await loadState(brandId);
    await archiveListing(cfg, state, sh);
  } catch {
    await queueShopifyRetire(brandId, sh, user).catch(() => {});
  }
}

// ─── orders ─────────────────────────────────────────────────────────────────

// Five orders a page: Shopify prices a query before running it (nested
// connections multiply) and refuses anything over 1000 points. 5 orders ×
// (~8 order-level objects + 50 line items × 3) ≈ 800.
const ORDERS_QUERY = `query Orders($q: String!, $after: String) {
  orders(first: 5, after: $after, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name number createdAt processedAt updatedAt cancelledAt test
      displayFinancialStatus displayFulfillmentStatus email
      customer { displayName }
      shippingAddress { name address1 address2 city provinceCode zip countryCodeV2 }
      totalShippingPriceSet { shopMoney { amount } }
      shippingLines(first: 1) { nodes { title } }
      lineItems(first: 50) { nodes { id sku name quantity currentQuantity discountedTotalSet { shopMoney { amount } } } }
    }
  }
}`;

const PULL_BUDGET_MS = 45000;

function requirePaidForShipping(order) {
  if (!order) throw fail(502, 'Order was not returned — check the order and app access in Shopify before shipping');
  if (order.cancelledAt) throw fail(409, 'Order is cancelled — review it in Shopify before shipping');
  if (order.displayFinancialStatus !== 'PAID') {
    throw fail(409, `Payment is ${String(order.displayFinancialStatus || 'unknown').toLowerCase()} — only paid orders can be fulfilled or send tracking updates`);
  }
}

function groupKeyOf(a) {
  return [a.name, a.address1, a.city, a.provinceCode, a.zip].map((x) => String(x || '').trim().toLowerCase()).join('|');
}

async function openShopifyBoxes(brandId) {
  const rows = await fetchAllById(() => supabase.from('inventory_items')
    .select('id, "shipmentBoxId"').eq('brandId', brandId).is('deletedAt', null)
    .eq('status', 'sold').is('packedAt', null).like('shipmentBoxId', `${SHOPIFY_BOX_PREFIX}%`));
  const byGroup = new Map();
  for (const r of rows) {
    const g = r.shipmentBoxId.slice(r.shipmentBoxId.indexOf('|') + 1);
    if (!byGroup.has(g)) byGroup.set(g, r.shipmentBoxId);
  }
  return byGroup;
}

// A placeholder's SKU names its Shopify order line, so reading the order
// again finds it — in the trash too: a placeholder the packer put a plant
// on is trashed, and must not come back.
const placeholderSku = (brandId, order, n) => `UNMATCHED-SHOP-${brandId}-${order.number}-${n}`;

const isMerchSku = (sku) => /^MERCH-\d/i.test(sku);

// How a row reads in a problem: a plant by its code / SKU, a placeholder by its title.
const rowLabel = (r) => (r.lotKind === 'unmatched' ? `"${r.name}"` : (r.saleCode || r.sku));

// The brand's live plants a line title could mean: its code, or its lot number.
async function titleCandidates(brandId, title) {
  const t = parseLineTitle(title);
  if (!t.code && t.lot == null) return [];
  let q = supabase.from('inventory_items').select('*').eq('brandId', brandId).is('deletedAt', null);
  q = t.code ? q.eq('saleCode', t.code) : q.eq('lotNumber', t.lot);
  const { data, error } = await q;
  if (error) throw fail(500, error.message);
  return data || [];
}

// Why a line came in as a placeholder, for the Shopify problems list.
function unmatchedMessage(order, line, sku, m) {
  const where = 'it\'s in the box as a placeholder — scan the plant onto it when packing';
  const names = (m?.near || []).slice(0, 3).map((p) => p.saleCode || p.sku).join(', ');
  if (sku && !m?.near?.length) return `${order.name}: no plant has SKU ${sku} ("${line.name}") — ${where}`;
  if (m?.reason === 'ambiguous') return `${order.name}: "${line.name}" could be ${names} — ${where}`;
  if (m?.reason === 'changed') return `${order.name}: "${line.name}" looks like ${names}, but it changed while syncing — ${where}`;
  if (m?.reason === 'taken') {
    const st = m.near[0]?.status || 'sold';
    return `${order.name}: "${line.name}" looks like ${names}, but ${m.near.length === 1 ? 'it\'s' : 'they\'re'} already ${st} — ${where}. If that plant is gone, refund the line in Shopify.`;
  }
  if (m?.reason === 'no-number') return `${order.name}: "${line.name}" has no SKU and no lot number in its title — ${where}`;
  return `${order.name}: no plant for sale matches "${line.name}" — ${where}`;
}

async function ingestOrder(brandId, order, openBoxes, problems, out, user, ctx) {
  const all = order.lineItems?.nodes || [];
  const live = (l) => (l.currentQuantity ?? l.quantity) > 0;
  const p = (kind, sku, message, lineKey) => problems.push({ key: `${order.id}|${kind}|${lineKey ?? sku ?? ''}`, at: new Date().toISOString(), kind, order: order.name, sku: sku || null, message });
  if (order.test) { p('test', null, `Test order ${order.name} ignored — no plant was marked sold`); return; }

  const skus = [...new Set(all.filter((l) => l.sku).map((l) => l.sku.trim()))];
  const plants = new Map();
  if (skus.length) {
    const { data, error } = await supabase.from('inventory_items').select('*').eq('brandId', brandId).is('deletedAt', null).in('sku', skus);
    if (error) throw fail(500, error.message);
    for (const r of data || []) plants.set(r.sku, r);
  }
  const stillSoldHere = (sku) => {
    const pl = plants.get(sku);
    return pl && pl.orderId === order.name && pl.status === 'sold' ? pl : null;
  };
  // What an earlier read of this order put in boxes: plants and
  // placeholders, trashed ones too (the order # alone isn't enough — a
  // Nigel slip can carry the same "#1001").
  const { data: earlier, error: eErr } = await supabase.from('inventory_items')
    .select('id, sku, name, "saleCode", status, quantity, "lotKind", "deletedAt", shopify')
    .eq('brandId', brandId).eq('orderId', order.name);
  if (eErr) throw fail(500, eErr.message);
  const phPrefix = placeholderSku(brandId, order, '');
  const ours = (earlier || []).filter((r) => r.shopify?.orderGid === order.id || String(r.sku || '').startsWith(phPrefix));
  const lineRows = (l, n) => ours.filter((r) => (l.id && r.shopify?.lineItemGid === l.id) || r.sku === placeholderSku(brandId, order, n));
  const soldNow = (r) => !r.deletedAt && r.status === 'sold';

  if (order.cancelledAt || order.displayFinancialStatus !== 'PAID') {
    const left = new Map();
    for (const sku of skus) { const pl = stillSoldHere(sku); if (pl) left.set(pl.id, pl); }
    for (const r of ours) if (soldNow(r)) left.set(r.id, r);
    for (const r of left.values()) {
      p('cancelled', r.sku, `${order.name} was ${order.cancelledAt ? 'cancelled' : String(order.displayFinancialStatus || '').toLowerCase()} — ${rowLabel(r)} is still marked sold. Take it out of its box if it shouldn't ship.`);
    }
    return;
  }
  // A line refunded / removed from a still-paid order.
  all.forEach((l, i) => {
    const rows = lineRows(l, i + 1).filter(soldNow);
    if (live(l)) {
      // Some of several.
      const over = rows.length > 1 ? rows.length - (l.currentQuantity ?? l.quantity) : 0;
      if (over > 0) p('refunded', rows[0].sku, `${order.name}: ${over} of ${rows.length} "${l.name}" ${over === 1 ? 'was' : 'were'} refunded or removed from the order — take ${over === 1 ? 'it' : 'them'} out of the box.`, `${l.id || i + 1}|${over}`);
      return;
    }
    const whole = l.sku ? stillSoldHere(l.sku.trim()) : null;
    if (whole && !rows.some((r) => r.id === whole.id)) rows.push(whole);
    for (const r of rows) p('refunded', r.sku, `${order.name}: ${rowLabel(r)} was refunded or removed from the order — take it out of its box.`);
  });

  const a = order.shippingAddress || {};
  const buyer = a.name || order.customer?.displayName || '';
  // No address (local pickup / digital): never merge into anyone's box.
  const groupKey = a.address1 ? groupKeyOf(a) : `noaddr:${order.id}`;
  const boxId = openBoxes.get(groupKey) || `${SHOPIFY_BOX_PREFIX}${brandId}-${order.number}|${groupKey}`;
  const buyerAddress = {
    street1: a.address1 || '', street2: a.address2 || '', city: a.city || '', state: a.provinceCode || '',
    zip: a.zip || '', country: a.countryCodeV2 || 'US', shipmentMethod: order.shippingLines?.nodes?.[0]?.title || '',
  };
  let feeLeft = Number(order.totalShippingPriceSet?.shopMoney?.amount) || 0;
  const now = new Date().toISOString();
  const soldAt = order.processedAt || order.createdAt || now;
  const qtyOf = (l) => Math.max(1, l.currentQuantity ?? l.quantity ?? 1);
  const unitPrice = (l) => Math.round(((Number(l.discountedTotalSet?.shopMoney?.amount) || 0) / qtyOf(l)) * 100) / 100;
  const orderRef = (l) => ({ orderGid: order.id, orderName: order.name, ...(l.id ? { lineItemGid: l.id } : {}) });
  const landed = (id) => {
    feeLeft = 0;                                           // the order's shipping fee counts once
    openBoxes.set(groupKey, boxId);
    out.changedIds.push(id);
  };

  const salePatch = (pl, l, how) => ({
    status: 'sold',
    soldAt,
    salePrice: unitPrice(l),
    buyer,
    buyerUsername: order.email || '',
    buyerAddress,
    shipmentBoxId: boxId,
    shipmentCarrier: 'usps',
    orderId: order.name,
    orderDate: soldAt,
    orderShippingFee: feeLeft,
    notes: [pl.notes, `Shopify ${order.name}${how ? ` (found by ${how}: "${l.name}")` : ''}`].filter(Boolean).join(' · ').slice(0, 1000),
    shopify: { ...(pl.shopify || {}), ...orderRef(l) },
    modifiedAt: now,
    modifiedBy: user?.displayName || 'shopify-sync',
  });
  // Mark the plant sold into this order's box — only while it's still for
  // sale and in no box (two syncs, or a sale elsewhere, can't both have it).
  const claim = async (pl, l, how) => {
    const patch = salePatch(pl, l, how);
    const { data, error } = await supabase.from('inventory_items').update(patch)
      .eq('id', pl.id).eq('brandId', brandId).is('deletedAt', null).is('shipmentBoxId', null).in('status', FOR_SALE)
      .select('id');
    if (error) throw fail(500, error.message);
    if (!data || !data.length) return false;
    landed(pl.id);
    out.soldIds.push(pl.id);
    if (how) out.matched.push(pl.id);
    return true;
  };
  // Sell `need` of a listing to this line, one row each (units.js); a single
  // plant is just claimed. → how many it had.
  const sell = async (pl, l, how, need) => {
    let sold = 0;
    while (sold < need) {
      const got = await takeUnit(brandId, pl.id, salePatch(pl, l, how), { onStore: true, who: user?.displayName || 'shopify-sync' });
      if (got.unit) {
        landed(got.unit.id);
        out.changedIds.push(pl.id);
        out.soldIds.push(got.unit.id);
        if (how) out.matched.push(got.unit.id);
      } else if (!got.single || !(await claim(got.single, l, how))) break;
      sold += 1;
    }
    return sold;
  };
  const short = (pl, l, sold) => p('double', pl.sku, `${order.name} bought ${qtyOf(l)} of ${pl.saleCode || pl.sku}, but only ${sold} ${sold === 1 ? 'was' : 'were'} left — refund the rest in Shopify`);

  // A line no plant could be found for still ships: a placeholder in the
  // buyer's box (purple on the packer's screen), which the packer fills by
  // scanning the plant in hand (api/_lib/linkLine.js).
  // Merch (its SKU says so, merch.js) is one too: no plant to find, the
  // packer just ticks it — shopify.merch is what tells the screens.
  const placeholder = async (l, n, sku, m, merch = false) => {
    const row = {
      id: newId(),
      brandId,
      sku: placeholderSku(brandId, order, n),
      type: 'plant',
      ...(merch ? { variety: 'Merch' } : {}),
      name: String(l.name || 'Shopify order line').slice(0, 200),
      quantity: qtyOf(l),
      status: 'sold',
      lotKind: 'unmatched',
      // No lot number: the title carries it, and a number here would trip
      // the bench's duplicate-lot warning against the real pot.
      lotNumber: null,
      saleId: null,
      salePrice: unitPrice(l),
      soldAt,
      buyer,
      buyerUsername: order.email || '',
      buyerAddress,
      shipmentBoxId: boxId,
      shipmentCarrier: 'usps',
      orderId: order.name,
      orderDate: soldAt,
      orderShippingFee: feeLeft,
      notes: `Shopify ${order.name}`,
      shopify: { ...orderRef(l), ...(merch ? { merch: sku } : {}) },
      createdAt: now,
      createdBy: user?.displayName || 'shopify-sync',
    };
    const { error } = await supabase.from('inventory_items').insert(row);
    if (error) {
      if (error.code === '23505') return;                  // made by a sync running alongside
      throw fail(500, error.message);
    }
    landed(row.id);
    if (merch) return;
    out.placeholderIds.push(row.id);
    p('unmatched', sku || null, unmatchedMessage(order, l, sku, m), l.id || n);
  };

  for (const [i, l] of all.entries()) {
    if (!live(l)) continue;
    const n = i + 1;
    const sku = String(l.sku || '').trim();
    const pl = sku ? plants.get(sku) : null;
    const inBoxes = lineRows(l, n);
    if (pl && pl.orderId === order.name && !inBoxes.length) continue;   // already in
    // Already in (its plants, or a placeholder) — unless reading a line of
    // several stopped half way.
    const have = inBoxes.reduce((sum, r) => sum + stockOf(r), 0);
    if (inBoxes.length && (!pl || have >= qtyOf(l) || order.displayFulfillmentStatus === 'FULFILLED')) continue;
    if (order.displayFulfillmentStatus === 'FULFILLED') {
      p('fulfilled', sku || null, `${order.name} was fulfilled in Shopify before the app saw it, so "${l.name}" wasn't added to Shipping${isMerchSku(sku) ? '' : ' — if that plant is gone, mark it sold by hand'}.`, l.id || n);
      continue;
    }
    if (pl) {
      if (inBoxes.length) {
        const sold = await sell(pl, l, '', qtyOf(l) - have);
        if (have + sold < qtyOf(l)) short(pl, l, have + sold);
      } else if (!FOR_SALE.includes(pl.status) || pl.shipmentBoxId) {
        p('double', sku, `${order.name} bought ${pl.saleCode || sku}, but it's already ${pl.status}${pl.orderId ? ` (order ${pl.orderId})` : ''} — refund it in Shopify`);
      } else {
        const sold = await sell(pl, l, '', qtyOf(l));
        if (!sold) p('double', sku, `${order.name} bought ${pl.saleCode || sku}, but it changed while syncing — check it`);
        else if (sold < qtyOf(l)) short(pl, l, sold);
      }
      continue;
    }
    if (isMerchSku(sku)) { await placeholder(l, n, sku, null, true); continue; }
    // No SKU (a product made by hand in Shopify), or a SKU no plant has:
    // the title's code or lot number + name.
    const m = pickPlant(l.name, await titleCandidates(brandId, l.name), { ongoingSaleIds: await ctx.ongoingSaleIds() });
    const sold = m.plant ? await sell(m.plant, l, m.how, qtyOf(l)) : 0;
    if (sold) { if (sold < qtyOf(l)) short(m.plant, l, sold); continue; }
    await placeholder(l, n, sku, m.plant ? { reason: 'changed', near: [m.plant] } : m);
  }
}

const carrierName = (c) => (String(c || 'usps').toLowerCase() === 'ups' ? 'UPS' : 'USPS');
// The carrier Shopify links the tracking to. A Palmstreet label's row is
// always stored as 'usps' (api/shipments.js record-tracking), and a Shopify
// order combined into a Palmstreet box ships under that label — so a UPS
// number ("1Z…") says UPS whatever the row says.
const trackingCarrier = (t) => (/^1Z[0-9A-Z]{16}$/i.test(String(t?.trackingNumber || '').trim()) ? 'UPS' : carrierName(t?.carrier));

// Shopify-order plants whose box now has a tracking number: fulfil just
// those lines in Shopify (the buyer gets the shipping email). Found by the
// order they came from, not the box prefix — a box can be combined. A
// re-bought label updates the tracking on the fulfilment already made.
async function pushFulfillments(cfg, brandId, problems, changedIds, deadline) {
  const rows = (await fetchAllById(() => supabase.from('inventory_items')
    .select('id, sku, name, "lotKind", "shipmentBoxId", status, shopify').eq('brandId', brandId).is('deletedAt', null)
    .not('shipmentBoxId', 'is', null).not('shopify->>orderGid', 'is', null)))
    .filter((r) => ['sold', 'shipped', 'delivered'].includes(r.status));
  if (!rows.length) return;
  const boxIds = [...new Set(rows.map((r) => r.shipmentBoxId))];
  const tracking = new Map();
  for (let k = 0; k < boxIds.length; k += 100) {
    const { data } = await supabase.from('shipments').select('id, "trackingNumber", carrier, "voidedAt", "isTestLabel"')
      .eq('brandId', brandId).in('id', boxIds.slice(k, k + 100));
    for (const s of data || []) if (s.trackingNumber && !s.voidedAt && !s.isTestLabel) tracking.set(s.id, s);
  }
  const problem = (orderGid, name, kind, message) => problems.push({ key: `${orderGid}|${kind}`, at: new Date().toISOString(), kind, order: name || null, sku: null, message });
  const stamp = async (r, patch) => {
    const { error } = await supabase.from('inventory_items').update({ shopify: { ...r.shopify, ...patch } }).eq('id', r.id).eq('brandId', brandId);
    if (error) throw fail(500, error.message);
    changedIds.push(r.id);
  };

  // New fulfilments, one per order + box.
  const groups = new Map();
  for (const r of rows) {
    if (r.shopify.fulfilledAt) continue;
    const t = tracking.get(r.shipmentBoxId);
    if (!t) continue;
    const key = `${r.shopify.orderGid}|${r.shipmentBoxId}`;
    if (!groups.has(key)) groups.set(key, { orderGid: r.shopify.orderGid, t, rows: [] });
    groups.get(key).rows.push(r);
  }
  for (const { orderGid, t, rows: its } of groups.values()) {
    if (Date.now() > deadline) break;
    const name = its[0]?.shopify?.orderName;
    try {
      const d = await gql(cfg, `query FO($id: ID!) {
        order(id: $id) {
          name displayFinancialStatus cancelledAt
          fulfillmentOrders(first: 5) {
            pageInfo { hasNextPage }
            nodes { id status lineItems(first: 20) {
              pageInfo { hasNextPage }
              nodes { id remainingQuantity lineItem { id sku } }
            } }
          }
        }
      }`, { id: orderGid });
      requirePaidForShipping(d?.order);
      const connection = d.order.fulfillmentOrders;
      const fos = connection?.nodes || [];
      if (connection?.pageInfo?.hasNextPage !== false || fos.some((fo) => fo.lineItems?.pageInfo?.hasNextPage !== false)) {
        throw fail(409, 'Fulfillment data is incomplete or exceeds the sync limit — review and fulfill the order in Shopify before retrying');
      }
      // Each row names its Shopify line: by the line's id when the order
      // was read with ids (plants found by title, placeholders — their own
      // SKU isn't on the line), else by SKU. Two rows on one line id are a
      // Quantity 2+ placeholder the packer split; two on one SKU are an error.
      const keyOf = (r) => (r.shopify?.lineItemGid ? `id:${r.shopify.lineItemGid}` : (String(r.sku || '').trim() ? `sku:${String(r.sku).trim()}` : null));
      const keys = new Set(its.map(keyOf).filter(Boolean));
      const skuKeys = its.map(keyOf).filter((k) => k && k.startsWith('sku:'));
      if (its.some((r) => !keyOf(r)) || new Set(skuKeys).size !== skuKeys.length) {
        throw fail(409, 'Plants have missing or duplicate SKUs — correct them before fulfilling this order');
      }
      const liKeys = (li) => [`id:${li.lineItem?.id}`, `sku:${String(li.lineItem?.sku || '').trim()}`];
      const mine = (fo) => (fo.lineItems?.nodes || []).filter((li) => liKeys(li).some((k) => keys.has(k)) && li.remainingQuantity > 0);
      if (fos.some((fo) => ['ON_HOLD', 'SCHEDULED'].includes(fo.status) && mine(fo).length)) {
        problem(orderGid, name, 'fulfil', `${name || 'An order'} is on hold in Shopify — release it there and it'll be marked shipped on the next sync`);
        continue;
      }
      const input = fos.filter((fo) => ['OPEN', 'IN_PROGRESS'].includes(fo.status))
        .map((fo) => ({ fulfillmentOrderId: fo.id, fulfillmentOrderLineItems: mine(fo).map((li) => ({ id: li.id, quantity: li.remainingQuantity })) }))
        .filter((x) => x.fulfillmentOrderLineItems.length);
      const readyKeys = new Set(fos.filter((fo) => ['OPEN', 'IN_PROGRESS'].includes(fo.status)).flatMap(mine).flatMap(liKeys));
      const missing = [...keys].filter((k) => !readyKeys.has(k));
      const shown = (list) => list.map((k) => {
        const r = its.find((x) => keyOf(x) === k);
        return r?.lotKind === 'unmatched' ? `"${r.name}"` : (r?.sku || k.slice(k.indexOf(':') + 1));
      }).join(', ');
      if (!input.length || missing.length) {
        throw fail(409, `No open fulfillment lines for ${shown(missing.length ? missing : [...keys])} — verify the order's fulfillment and app access in Shopify before retrying`);
      }
      const f = await gql(cfg, `mutation Ful($fulfillment: FulfillmentInput!) {
        fulfillmentCreate(fulfillment: $fulfillment) { fulfillment { id } userErrors { field message } }
      }`, { fulfillment: { lineItemsByFulfillmentOrder: input, trackingInfo: { company: trackingCarrier(t), number: t.trackingNumber }, notifyCustomer: true } });
      const ue = userErrorText(f?.fulfillmentCreate?.userErrors);
      if (ue) throw fail(502, ue);
      const fulfillmentId = f?.fulfillmentCreate?.fulfillment?.id;
      if (!fulfillmentId) throw fail(502, 'Shopify did not confirm a fulfillment — check the order in Shopify before retrying');
      const at = new Date().toISOString();
      for (const r of its) await stamp(r, { fulfilledAt: at, fulfillmentId, trackingNumber: t.trackingNumber });
    } catch (e) {
      problem(orderGid, name, 'fulfil', `Couldn't mark ${name || 'an order'} shipped in Shopify: ${String(e.message || e).slice(0, 200)}`);
    }
  }

  // Tracking changed after fulfilment (label voided and bought again).
  const moved = new Map();
  for (const r of rows) {
    const t = tracking.get(r.shipmentBoxId);
    if (!r.shopify.fulfilledAt || !r.shopify.fulfillmentId || !t || t.trackingNumber === r.shopify.trackingNumber) continue;
    if (!moved.has(r.shopify.fulfillmentId)) moved.set(r.shopify.fulfillmentId, { t, rows: [] });
    moved.get(r.shopify.fulfillmentId).rows.push(r);
  }
  for (const [fulfillmentId, { t, rows: its }] of moved) {
    if (Date.now() > deadline) break;
    try {
      const d = await gql(cfg, `query OrderPayment($id: ID!) {
        order(id: $id) { name displayFinancialStatus cancelledAt }
      }`, { id: its[0].shopify.orderGid });
      requirePaidForShipping(d?.order);
      const u = await gql(cfg, `mutation Trk($id: ID!, $info: FulfillmentTrackingInput!) {
        fulfillmentTrackingInfoUpdate(fulfillmentId: $id, trackingInfoInput: $info, notifyCustomer: true) { fulfillment { id } userErrors { field message } }
      }`, { id: fulfillmentId, info: { company: trackingCarrier(t), number: t.trackingNumber } });
      const ue = userErrorText(u?.fulfillmentTrackingInfoUpdate?.userErrors);
      if (ue) throw fail(502, ue);
      if (u?.fulfillmentTrackingInfoUpdate?.fulfillment?.id !== fulfillmentId) {
        throw fail(502, 'Shopify did not confirm the tracking update — check the fulfillment in Shopify before retrying');
      }
      for (const r of its) await stamp(r, { trackingNumber: t.trackingNumber });
    } catch (e) {
      problem(its[0].shopify.orderGid, its[0].shopify.orderName, 'tracking', `Couldn't update the tracking number on ${its[0].shopify.orderName || 'an order'} in Shopify: ${String(e.message || e).slice(0, 200)}`);
    }
  }
}

export async function pullShopifyOrders(brandId, { user = null, force = false } = {}) {
  const cfg = shopifyConfig(brandId);
  if (!cfg) return { configured: false, changedIds: [], soldIds: [] };
  const state = await loadState(brandId);
  if (!force && state.lastOrderPullAt && Date.now() - Date.parse(state.lastOrderPullAt) < ORDER_PULL_EVERY_MS) {
    return { skipped: 'recent', changedIds: [], soldIds: [] };
  }
  const owner = await acquireLock(brandId, PULL_BUDGET_MS + 60000);
  if (!owner) return { busy: true, changedIds: [], soldIds: [] };
  const started = Date.now();
  const out = { changedIds: [], soldIds: [], matched: [], placeholderIds: [] };
  const problems = [];
  const seenOrders = new Set();
  let ingested = 0;
  let ongoing = null;
  const ctx = {
    // Events still running — a plant in one is the likelier match for a title.
    ongoingSaleIds: async () => {
      if (!ongoing) {
        const { data, error } = await supabase.from('sales').select('id').eq('brandId', brandId).eq('status', 'ongoing');
        if (error) throw fail(500, error.message);
        ongoing = new Set((data || []).map((r) => r.id));
      }
      return ongoing;
    },
  };
  try {
    const connectedAt = state.connectedAt || new Date(Date.now() - 86400000).toISOString();
    const since = state.orderCursor || connectedAt;
    // Ten minutes of overlap: an order can turn up in search a little after
    // its updated_at. Re-reading one is harmless (orderId guard, keyed problems).
    let fromMs = Date.parse(since) - 10 * 60 * 1000;
    if (force || !state.lineMatchAt) fromMs = Math.min(fromMs, Math.max(Date.parse(connectedAt), Date.now() - LOOKBACK_MS));
    const from = new Date(fromMs).toISOString();
    let cursor = since;
    const openBoxes = await openShopifyBoxes(brandId);
    let after = null;
    for (let page = 0; page < 40 && Date.now() - started < PULL_BUDGET_MS - 10000; page++) {
      const d = await gql(cfg, ORDERS_QUERY, { q: `updated_at:>'${from}'`, after });
      const conn = d?.orders;
      for (const order of conn?.nodes || []) {
        await ingestOrder(brandId, order, openBoxes, problems, out, user, ctx);
        ingested += 1;
        seenOrders.add(order.id);
        if (order.updatedAt && order.updatedAt > cursor) cursor = order.updatedAt;
      }
      if (!conn?.pageInfo?.hasNextPage) break;
      after = conn.pageInfo.endCursor;
    }
    await pushFulfillments(cfg, brandId, problems, out.changedIds, started + PULL_BUDGET_MS);
    const fresh = await loadState(brandId);
    // "No SKU" notes from before title matching: the order was just read
    // again, and its lines are now in a box (a plant or a placeholder).
    const stale = (pr) => ['no-sku', 'unknown-sku'].includes(pr.kind) && seenOrders.has(String(pr.key).split('|')[0]);
    await saveState(brandId, {
      connectedAt,
      orderCursor: cursor,
      lastOrderPullAt: new Date().toISOString(),
      lineMatchAt: state.lineMatchAt || new Date().toISOString(),
      problems: addProblems({ problems: (fresh.problems || []).filter((pr) => !stale(pr)) }, problems),
      lastError: null,
    }, user);
  } catch (e) {
    await saveState(brandId, { lastOrderPullAt: new Date().toISOString(), lastError: String(e.message || e).slice(0, 300) }, user).catch(() => {});
    throw e;
  } finally {
    await releaseLock(brandId, owner);
  }
  return {
    configured: true, ingested, changedIds: out.changedIds, soldIds: out.soldIds,
    matched: out.matched.length, placeholders: out.placeholderIds.length, problems: problems.length,
  };
}
