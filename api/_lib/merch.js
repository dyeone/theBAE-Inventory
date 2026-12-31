// Merch for the brand's website — shirts, mugs, stickers (operator,
// 2026-12-29: "under the website section, create the merch section, and sync
// to shopify"). BAE only.
//
// Unlike a plant (a one-off) a merch product has stock, in colors and sizes:
// `sizes` has one entry for each color in each size. Each product is one
// app_settings row, `merch:<brand>:<no>`:
//   { no, name, description, brand, price, photos: [url], rev, deletedAt?,
//     sizes: [{ id, label, color, sku, stock }],   '' = it doesn't come in sizes / colors
//     shopify: { productId, status, fp, sizes: { [size id]: { variantId, inventoryItemId, qty } }, … } }
//
// The same rule as plants: NOTHING GOES UP OR CHANGES on the store until an
// admin or the CEO says so (merch-publish, one product at a time, naming the `rev` they
// were looking at). The one thing that comes back by itself is stock: a size's
// `qty` is what the store last had, so whatever it moved by since (sales,
// refunds, a hand edit in Shopify) is added to `stock` — never overwritten —
// and a push says what it's changing from, so a sale in between is caught.
//
// Its SKUs start with MERCH-, which is how an order's line is known to be
// merch and not a plant (ingestOrder, shopify.js).
import crypto from 'node:crypto';
import { supabase, newId, hasRole, runsForSale } from './supabase.js';
import { PHOTO_BUCKET, photoPublicUrl } from './itemPhotos.js';
import {
  shopifyConfig, withStore, loadState, gql, userErrorText, ensureLocation, setQuantity, setStatus,
  labelFields, labelsOf, labelsBehind, applyLabels, storeCollections, joinCollection, noCollection, salesChannels, missingChannels, publishOn, paragraphs,
} from './shopify.js';

const NS = 'merch:';
// As thebae.live's merch page spells them.
export const MERCH_BRANDS = ['theBAE', 'BoyGardening'];
const MAX_PHOTOS = 10;
// Colors × sizes. Each one's stock is its own request when it goes up.
const MAX_SIZES = 50;

const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const count = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(9999, Math.max(0, n)) : 0; };

// ─── rows ───────────────────────────────────────────────────────────────────

const rowId = (brandId, no) => `${NS}${brandId}:${no}`;

async function readRow(brandId, no) {
  if (!/^\d{1,6}$/.test(String(no ?? ''))) throw fail(400, 'Which product?');
  const { data, error } = await supabase.from('app_settings').select('*').eq('id', rowId(brandId, no)).maybeSingle();
  if (error) throw fail(500, error.message);
  if (!data || data.data?.deletedAt) throw fail(404, 'That product was deleted');
  return data;
}

async function allRows(brandId) {
  const { data, error } = await supabase.from('app_settings').select('*').like('id', `${NS}${brandId}:%`);
  if (error) throw fail(500, error.message);
  return (data || []).map((r) => r.data);
}

// Read, change, write back only if nobody wrote in between (else again).
async function change(brandId, no, user, fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await readRow(brandId, no);
    const next = fn(row.data);
    if (!next) return row.data;
    const { data, error } = await supabase.from('app_settings')
      .update({ data: next, updatedAt: new Date().toISOString(), updatedBy: user?.displayName || 'shopify-sync' })
      .eq('id', row.id).eq('updatedAt', row.updatedAt).select('id');
    if (error) throw fail(500, error.message);
    if (data?.length) return next;
  }
  throw fail(409, 'This product is being changed on another screen — try again');
}

// ─── the product ────────────────────────────────────────────────────────────

const isPlain = (p) => p.sizes.length === 1 && !p.sizes[0].label && !p.sizes[0].color;
const nameOf = (s) => [s.color, s.label].filter(Boolean).join(' / ');   // as Shopify writes it

const skuPart = (label) => label.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);

// "black" next to "Black" is the same color.
function sameSpelling(names) {
  const first = new Map();
  return names.map((n) => { const k = n.toLowerCase(); if (!first.has(k)) first.set(k, n); return first.get(k); });
}

// What the form sent, on top of what's stored (null for a new one). A size
// keeps its id for good, and its SKU once it has been on the store. Its stock comes as { stock, seen }: the
// person changed it from `seen`, so a sale meanwhile isn't undone.
export function cleanMerch(input, prev, no) {
  const name = text(input?.name, 120);
  if (!name) throw fail(400, 'Give it a name');
  const price = input?.price === null || input?.price === '' || input?.price === undefined ? null : Math.round(Number(input.price) * 100) / 100;
  if (price !== null && !(price >= 0 && price < 100000)) throw fail(400, 'That price isn\'t a number');
  const home = photoPublicUrl(NS.slice(0, -1) + '/');
  const photos = [...new Set((Array.isArray(input?.photos) ? input.photos : []).filter((u) => typeof u === 'string' && home && u.startsWith(home)))];
  if (photos.length > MAX_PHOTOS) throw fail(400, `The most is ${MAX_PHOTOS} photos`);
  const list = Array.isArray(input?.sizes) && input.sizes.length ? input.sizes : [{ label: '', stock: 0 }];
  if (list.length > MAX_SIZES) throw fail(400, `The most is ${MAX_SIZES} (colors × sizes)`);
  const had = new Map((prev?.sizes || []).map((s) => [s.id, s]));
  const kept = list.map((s) => had.get(s?.id) || null);
  if (new Set(kept.filter(Boolean)).size !== kept.filter(Boolean).length) throw fail(400, 'A size came twice');
  const labels = sameSpelling(list.map((s) => text(s?.label, 40)));
  // A screen from before there were colors doesn't send any: they stay.
  const colors = sameSpelling(list.map((s, i) => text(s?.color ?? kept[i]?.color, 40)));
  if (colors.some(Boolean) && colors.some((c) => !c)) throw fail(400, 'Every color needs a name');
  if (labels.some(Boolean) && labels.some((l) => !l)) throw fail(400, 'Every size needs a name');
  if (new Set(list.map((_, i) => JSON.stringify([colors[i], labels[i]]))).size !== list.length) {
    throw fail(400, colors[0] ? 'Two colors or sizes have the same name' : 'Two sizes have the same name');
  }
  const wasUp = !!prev?.shopify?.productId;
  const taken = new Set(wasUp ? prev.sizes.map((s) => s.sku) : []);
  const sizes = list.map((s, i) => {
    const old = kept[i];
    const stock = old ? count(old.stock + count(s.stock) - count(s.seen ?? old.stock)) : count(s.stock);
    const is = { label: labels[i], color: colors[i], stock };
    if (old && wasUp) return { ...old, ...is };
    const base = [`MERCH-${no}`, skuPart(colors[i]), skuPart(labels[i])].filter(Boolean).join('-');
    let sku = base;
    for (let n = 2; taken.has(sku); n++) sku = `${base}-${n}`;
    taken.add(sku);
    return { id: old?.id || newId(), ...is, sku };
  });
  return {
    ...(prev || {}),
    no,
    name,
    description: String(input?.description ?? '').trim().slice(0, 5000),
    brand: MERCH_BRANDS.includes(input?.brand) ? input.brand : prev?.brand || MERCH_BRANDS[0],
    price,
    photos,
    sizes,
    rev: (prev?.rev || 0) + 1,
  };
}

const fingerprint = (p) => crypto.createHash('sha1')
  .update(JSON.stringify([p.name, p.description, p.brand, p.price, p.photos, p.sizes.map((s) => [s.id, s.label, s.color, s.sku])]))
  .digest('hex').slice(0, 16);

export const missingOf = (p) => [!(p.price > 0) && 'a price', !p.photos.length && 'a photo'].filter(Boolean);

// 'new' never been up · 'off' taken off · 'changed' up, but the store has an
// older version · 'live' up as it stands here.
export function stateOf(p) {
  const sh = p.shopify || {};
  if (!sh.productId) return 'new';
  if (sh.status !== 'ACTIVE') return sh.fp ? 'off' : 'new';
  return sh.unfinished || sh.fp !== fingerprint(p) || p.sizes.some((s) => s.stock !== sh.sizes?.[s.id]?.qty) ? 'changed' : 'live';
}

const forClient = (p) => ({
  no: p.no, name: p.name, description: p.description, brand: p.brand, price: p.price, photos: p.photos, sizes: p.sizes, rev: p.rev,
  state: stateOf(p), missing: missingOf(p), onShopify: !!p.shopify?.productId, error: p.shopify?.error || null,
});

// ─── the store ──────────────────────────────────────────────────────────────

// What the store has of these products now → Map no → { gone } | { status,
// qty: Map variantId → n, at } (at: which sync it was read against).
async function storeStock(cfg, state, products) {
  const up = products.filter((p) => p.shopify?.productId);
  const out = new Map();
  if (!up.length) return out;
  const locationId = await ensureLocation(cfg, state);
  // Shopify limits what one request may read: a few at a time, fewer when
  // they come in many colors and sizes.
  const many = (p) => Math.max(p.sizes.length, Object.keys(p.shopify.sizes || {}).length) > 20;
  const groups = [[up.filter((p) => !many(p)), 20, 8], [up.filter(many), MAX_SIZES, 3]];
  const asks = groups.flatMap(([list, first, step]) => Array.from({ length: Math.ceil(list.length / step) }, (_, i) => ({ first, ask: list.slice(i * step, (i + 1) * step) })));
  for (const { first, ask } of asks) {
    const d = await gql(cfg, `query MerchStock($ids: [ID!]!, $loc: ID!) {
      nodes(ids: $ids) { ... on Product { id status variants(first: ${first}) { nodes { id inventoryItem {
        inventoryLevel(locationId: $loc) { quantities(names: ["available"]) { quantity } }
      } } } } }
    }`, { ids: ask.map((p) => p.shopify.productId), loc: locationId });
    if (d?.nodes?.length !== ask.length) throw fail(502, 'Shopify didn\'t return the merch');
    ask.forEach((p, i) => {
      const n = d.nodes[i];
      if (!n) { out.set(p.no, { gone: true, at: p.shopify.syncedAt }); return; }
      const qty = new Map();
      for (const v of n.variants?.nodes || []) {
        const q = v.inventoryItem?.inventoryLevel?.quantities?.[0]?.quantity;
        if (Number.isFinite(q)) qty.set(v.id, q);
      }
      out.set(p.no, { status: n.status, qty, at: p.shopify.syncedAt });
    });
  }
  return out;
}

// The product with what the store said, or null when nothing's different (or
// it was pushed since that was read). One deleted in Shopify is new again.
export function withStoreStock(p, seen) {
  const sh = p.shopify;
  if (!seen || !sh?.productId || sh.syncedAt !== seen.at) return null;
  if (seen.gone) return { ...p, shopify: null };
  let moved = sh.status !== seen.status;
  const sizes = { ...sh.sizes };
  const next = p.sizes.map((s) => {
    const was = sizes[s.id];
    const now = was && seen.qty.get(was.variantId);
    if (now === undefined || !Number.isFinite(was.qty) || now === was.qty) return s;
    moved = true;
    sizes[s.id] = { ...was, qty: now };
    return { ...s, stock: count(s.stock + now - was.qty) };
  });
  return moved ? { ...p, sizes: next, shopify: { ...sh, status: seen.status, sizes } } : null;
}

async function refresh(cfg, state, brandId, products, user) {
  const seen = await storeStock(cfg, state, products);
  const out = [];
  for (const p of products) {
    const s = seen.get(p.no);
    out.push(s && withStoreStock(p, s) ? await change(brandId, p.no, user, (d) => withStoreStock(d, s)) : p);
  }
  return out;
}

// What a buyer picks: [option, how one of `sizes` answers it].
const optionsOf = (p) => (isPlain(p) ? [['Title', () => 'Default Title']]   // Shopify's own way of saying "no options"
  : [p.sizes[0].color && ['Color', (s) => s.color], p.sizes[0].label && ['Size', (s) => s.label]].filter(Boolean));

// Name, text, price, photos, colors and sizes, as one call: it makes the product (a
// draft) or changes it, and drops sizes and photos that aren't here any more.
async function writeProduct(cfg, p) {
  const sh = p.shopify || {};
  const options = optionsOf(p);
  const files = sh.photos || {};   // url → the file Shopify made of it
  const samePhotos = JSON.stringify(sh.photoUrls || []) === JSON.stringify(p.photos);
  const d = await gql(cfg, `mutation MerchSet($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
    productSet(synchronous: true, input: $input, identifier: $identifier) {
      product { id status variants(first: ${MAX_SIZES}) { nodes { id sku inventoryItem { id } } } media(first: 50) { nodes { id } } }
      userErrors { field message }
    }
  }`, {
    ...(sh.productId ? { identifier: { id: sh.productId } } : {}),
    input: {
      title: p.name,
      descriptionHtml: paragraphs(p.description.split(/\n+/).filter((l) => l.trim())),
      productType: 'Merch',
      vendor: p.brand,   // left out, Shopify puts the shop's own name
      ...(sh.productId ? {} : { status: 'DRAFT' }),
      ...(samePhotos ? {} : { files: p.photos.map((url) => (files[url] ? { id: files[url] } : { originalSource: url, contentType: 'IMAGE', alt: p.name })) }),
      productOptions: options.map(([name, of], i) => ({ name, position: i + 1, values: [...new Set(p.sizes.map(of))].map((v) => ({ name: v })) })),
      variants: p.sizes.map((s, i) => ({
        ...(sh.sizes?.[s.id]?.variantId ? { id: sh.sizes[s.id].variantId } : {}),
        optionValues: options.map(([name, of]) => ({ optionName: name, name: of(s) })),
        position: i + 1,
        sku: s.sku,
        price: p.price.toFixed(2),
        inventoryPolicy: 'DENY',
        inventoryItem: { tracked: true, requiresShipping: true },
      })),
    },
  });
  const ue = userErrorText(d?.productSet?.userErrors);
  const made = d?.productSet?.product;
  if (ue || !made) throw fail(502, `Shopify: ${ue || 'product not saved'}`);
  const bySku = new Map((made.variants?.nodes || []).map((v) => [v.sku, v]));
  const sizes = {};
  for (const s of p.sizes) {
    const v = bySku.get(s.sku);
    if (!v?.inventoryItem?.id) throw fail(502, `Shopify didn't save ${nameOf(s) || 'the product'} — try again`);
    const was = sh.sizes?.[s.id];
    sizes[s.id] = { variantId: v.id, inventoryItemId: v.inventoryItem.id, qty: was?.variantId === v.id ? was.qty : null };
  }
  const media = made.media?.nodes || [];
  return {
    ...sh, productId: made.id, status: made.status, sizes, photoUrls: p.photos,
    photos: media.length === p.photos.length ? Object.fromEntries(p.photos.map((url, i) => [url, media[i].id])) : {},
  };
}

// Put one product on the store as it stands. Held under the brand's store
// lock, so it can't cross the plants' sync or another push.
async function putUp(cfg, state, brandId, no, rev, user) {
  let p = (await readRow(brandId, no)).data;
  if (p.rev !== rev) throw fail(409, 'It was changed on another screen — check it and confirm again');
  const missing = missingOf(p);
  if (missing.length) throw fail(409, `It needs ${missing.join(' and ')} first`);
  [p] = await refresh(cfg, state, brandId, [p], user);
  const keep = async (sh) => {
    const stamped = { ...sh, syncedAt: new Date().toISOString() };
    p = { ...p, shopify: stamped };
    // Only the store's side: an edit saved meanwhile stays (and shows as a change).
    return change(brandId, no, user, (d) => ({ ...d, shopify: stamped }));
  };
  // Until the last step is done it isn't called live, whatever fails.
  let sh = { ...(await writeProduct(cfg, p)), unfinished: true, error: null };
  await keep(sh);   // its id at once: a retry must not make a second product

  for (const s of p.sizes) {
    const at = () => sh.sizes[s.id];
    if (at().qty === s.stock) continue;
    const r = await setQuantity(cfg, state, at().inventoryItemId, s.stock, at().qty);
    if (r.stale) {
      await refresh(cfg, state, brandId, [p], user);
      throw fail(409, `${nameOf(s) || 'It'} sold on the website just now — check the stock and confirm again`);
    }
    sh = { ...sh, sizes: { ...sh.sizes, [s.id]: { ...at(), qty: s.stock } } };
    await keep(sh);
  }
  // "Merch" is a tag only: the store's Species field takes just plant species.
  // If its Brand field says no, the tags are on, so it goes live and says so.
  const { brand } = await labelFields(cfg, state);
  const labels = labelsOf({ species: 'Merch', brand: p.brand }, { brand });
  if (labelsBehind(sh, labels)) {
    try { await applyLabels(cfg, sh, labels); } catch (e) {
      if (!e.onlyFields) throw e;
      sh.error = `It's live, but ${e.message}`;
    }
  }
  if (sh.status !== 'ACTIVE') { await setStatus(cfg, sh.productId, 'ACTIVE'); sh = { ...sh, status: 'ACTIVE' }; }
  const channels = missingChannels(sh, await salesChannels(cfg, state), state);
  if (channels.length) await publishOn(cfg, state, sh, channels);
  // Into the store's Merch collection. It stays live if that fails, and
  // says so; making it live again tries again.
  try {
    const { merch } = await storeCollections(cfg, state);
    if (!merch) throw fail(502, `It's live, but ${noCollection('Merch')}`);
    if (sh.collection !== merch.id) await joinCollection(cfg, sh, merch);
  } catch (e) {
    sh.error = [sh.error, e.message].filter(Boolean).join(' · ');
  }
  delete sh.unfinished;
  return keep({ ...sh, fp: fingerprint(p) });
}

const noteError = (brandId, no, message, user) => change(brandId, no, user,
  (d) => (d.shopify?.productId ? { ...d, shopify: { ...d.shopify, error: String(message).slice(0, 300) } } : null)).catch(() => null);

async function takeDown(brandId, no, status, user) {
  const { data } = await readRow(brandId, no);
  if (!data.shopify?.productId) return data;
  return withStore(brandId, user, async (cfg) => {
    const { data: p } = await readRow(brandId, no);
    let gone = false;
    try { await setStatus(cfg, p.shopify.productId, status); } catch (e) {
      if (!/does not exist|not found/i.test(e.message || '')) throw e;
      gone = true;
    }
    return change(brandId, no, user, (d) => ({ ...d, shopify: gone ? null : { ...d.shopify, status, error: null, syncedAt: new Date().toISOString() } }));
  });
}

// ─── actions (api/items.js, action merch-…) ─────────────────────────────────

export async function handleMerch(action, req, res, user, brandId) {
  if (brandId !== 'bae') throw fail(400, 'Merch is only for theBAE\'s website');
  if (!runsForSale(user)) throw fail(403, 'Only admins and the CEO can see merch');
  const isAdmin = hasRole(user, 'admin');
  const adminOnly = (what) => { if (!isAdmin) throw fail(403, `Only an admin can ${what}`); };
  const b = req.body || {};
  const reply = (p) => res.status(200).json({ product: forClient(p) });

  // stock=1: ask the store what sold first.
  if (action === 'merch-list' && req.method === 'GET') {
    let products = (await allRows(brandId)).filter((p) => p && !p.deletedAt);
    const cfg = shopifyConfig(brandId);
    let stockError = null;
    if (cfg && req.query?.stock === '1') {
      // Not one that's going up right now: its stock is moving because of us.
      const settled = products.filter((p) => !p.shopify?.unfinished);
      try {
        const fresh = new Map((await refresh(cfg, await loadState(brandId), brandId, settled, user)).map((p) => [p.no, p]));
        products = products.map((p) => fresh.get(p.no) || p);
      } catch (e) { stockError = e.message; }
    }
    products.sort((x, y) => y.no - x.no);
    return res.status(200).json({ products: products.map(forClient), connected: !!cfg, stockError });
  }
  if (req.method !== 'POST') throw fail(405, 'Method not allowed');

  if (action === 'merch-save') {
    if (b.no) {
      return reply(await change(brandId, b.no, user, (d) => {
        if (d.rev !== b.rev) throw fail(409, 'It was changed on another screen — close it and open it again');
        return cleanMerch(b.product, d, d.no);
      }));
    }
    adminOnly('add merch');   // like plants on a website list: the CEO edits what's there
    // The number is for good (it's in the SKUs), so deleted ones count too.
    let no = (await allRows(brandId)).reduce((n, p) => Math.max(n, p?.no || 0), 0) + 1;
    for (let attempt = 0; attempt < 5; attempt++, no++) {
      const now = new Date().toISOString();
      const data = { ...cleanMerch(b.product, null, no), createdAt: now, createdBy: user.displayName };
      const { error } = await supabase.from('app_settings').insert({ id: rowId(brandId, no), data, updatedAt: now, updatedBy: user.displayName });
      if (!error) return reply(data);
      if (error.code !== '23505') throw fail(500, error.message);
    }
    throw fail(409, 'Someone else is adding merch too — try again');
  }

  if (action === 'merch-photo') {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(b.contentType || '')) throw fail(400, 'That isn\'t a photo we can use');
    const buf = Buffer.from(String(b.fileBase64 || ''), 'base64');
    if (!buf.length) throw fail(400, 'Empty file');
    const path = `${NS.slice(0, -1)}/${brandId}/${newId()}.${b.contentType.split('/')[1].replace('jpeg', 'jpg')}`;
    const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, buf, { contentType: b.contentType, upsert: false });
    if (error) throw fail(500, error.message);
    return res.status(200).json({ url: photoPublicUrl(path) });
  }

  if (action === 'merch-publish') {
    try {
      return reply(await withStore(brandId, user, (cfg, state) => putUp(cfg, state, brandId, b.no, b.rev, user)));
    } catch (e) {
      if (e.status !== 404) await noteError(brandId, b.no, e.message, user);
      throw e;
    }
  }
  if (action === 'merch-off') {
    adminOnly('take merch off the website');
    return reply(await takeDown(brandId, b.no, 'DRAFT', user));
  }
  // Gone from here; on the store it's archived, so its past orders keep it.
  if (action === 'merch-delete') {
    adminOnly('delete merch');
    await takeDown(brandId, b.no, 'ARCHIVED', user);
    await change(brandId, b.no, user, (d) => ({ ...d, deletedAt: new Date().toISOString() }));
    return res.status(200).json({ deleted: true });
  }
  throw fail(400, `Unknown action: ${action}`);
}
