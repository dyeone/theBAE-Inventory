// A For Sale listing can stand for several of the same thing (operator,
// 2026-12-31: "each listing should have the possibility to have multiple
// qty"). Its row's `quantity` is how many are LEFT; nearly every plant is 1.
//
// Everything downstream (boxes, packing, labels, profit) works on one row =
// one plant, so selling one of several never marks the listing's own row
// sold: the one that sold becomes a row of its own — a copy with the sale on
// it, SKU "<listing's>-1", "-2"… — and the listing stays up with one less.
// The last one left sells as the listing's own row, like any single plant.
//
// The copy remembers its listing in listingDetails.unitOf { id, sku, code }:
// the pot still wears the listing's label, so the bench finds the copy by it
// (src/packing/unitScan.js), and one taken back out of its box returns to the
// listing's count (returnUnit).
import { supabase, newId } from './supabase.js';

const FOR_SALE = ['available', 'listed', 'acclimated'];
export const MAX_STOCK = 999;
// Keep in step with src/forsale/stock.js.
export const stockOf = (row) => Math.max(1, parseInt(row?.quantity, 10) || 1);
const sellable = (row) => !!row && !row.deletedAt && !row.shipmentBoxId && FOR_SALE.includes(row.status);
export const isSeveral = (row) => sellable(row) && stockOf(row) > 1;
export const unitOf = (row) => (row?.listingDetails?.unitOf?.id ? row.listingDetails.unitOf : null);

const fail = (status, message) => { const e = new Error(message); e.status = status; return e; };
const plain = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
const ORDER_KEYS = ['orderGid', 'orderName', 'lineItemGid'];
// The listing's own: they stay with it.
const LISTING_ONLY = ['id', 'sku', 'saleCode', 'salePool', 'shopify', 'photoUrls', 'videoUrl', 'videoUrls', 'quantity', 'changedAt'];

async function readRow(brandId, id) {
  const { data, error } = await supabase.from('inventory_items').select('*').eq('brandId', brandId).eq('id', id).maybeSingle();
  if (error) throw fail(500, error.message);
  return data;
}

// Change a listing's count by `by`, only if nobody changed it since `row` was
// read. onStore: the website sold it, so the store's own stock is already one
// down — what we last set there follows, or the next check would take it for
// a change. (Only the order pull may say so: it holds the store's lock.)
async function countBy(brandId, row, by, { onStore = false, who = null } = {}) {
  const patch = { quantity: stockOf(row) + by, modifiedAt: new Date().toISOString(), modifiedBy: who };
  if (onStore && Number(row.shopify?.qty) > 0) patch.shopify = { ...row.shopify, qty: Math.max(0, row.shopify.qty + by) };
  let q = supabase.from('inventory_items').update(patch).eq('brandId', brandId).eq('id', row.id)
    .is('deletedAt', null).is('shipmentBoxId', null).in('status', FOR_SALE);
  q = row.quantity == null ? q.is('quantity', null) : q.eq('quantity', row.quantity);
  const { data, error } = await q.select('id');
  if (error) throw fail(500, error.message);
  return !!data?.length;
}

async function putBack(brandId, id, opts) {
  for (let k = 0; k < 6; k++) {
    const row = await readRow(brandId, id);
    if (!sellable(row)) return false;
    if (await countBy(brandId, row, 1, opts)) return true;
  }
  return false;
}

async function nextUnitSku(brandId, base) {
  const { data, error } = await supabase.from('inventory_items').select('sku').eq('brandId', brandId).like('sku', `${base}-%`);
  if (error) throw fail(500, error.message);
  let max = 0;
  for (const r of data || []) {
    const n = /^\d{1,4}$/.exec(String(r.sku).slice(base.length + 1));
    if (n) max = Math.max(max, Number(n[0]));
  }
  return max + 1;
}

// Sell one of a listing. patch: the sale, as it would be written on a single
// plant. → { unit } the sold one's new row; { single: row } only one is left —
// the caller sells the row itself; { gone: true } it isn't for sale any more.
export async function takeUnit(brandId, id, patch, { onStore = false, who = null } = {}) {
  for (let k = 0; k < 6; k++) {
    const row = await readRow(brandId, id);
    if (!sellable(row)) return { gone: true };
    if (stockOf(row) === 1) return { single: row };
    // The count first: if this dies half way, one too few is for sale — never
    // one too many.
    if (!(await countBy(brandId, row, -1, { onStore, who }))) continue;
    const unit = { ...row, ...patch };
    for (const f of LISTING_ONLY) delete unit[f];
    const order = Object.fromEntries(ORDER_KEYS.filter((f) => plain(patch.shopify)[f]).map((f) => [f, patch.shopify[f]]));
    Object.assign(unit, {
      id: newId(), brandId, quantity: 1,
      createdAt: row.createdAt ?? null, createdBy: row.createdBy ?? null,
      modifiedAt: new Date().toISOString(), modifiedBy: who,
      listingDetails: { ...plain(row.listingDetails), unitOf: { id: row.id, sku: row.sku, code: row.saleCode || null } },
      ...(Object.keys(order).length ? { shopify: order } : {}),
    });
    let error = null;
    try {
      let n = await nextUnitSku(brandId, row.sku);
      for (let t = 0; t < 5; t++, n++) {
        unit.sku = `${row.sku}-${n}`;
        ({ error } = await supabase.from('inventory_items').insert(unit));
        if (error?.code !== '23505') break;
      }
    } catch (e) { error = e; }
    if (!error) return { unit };
    await putBack(brandId, id, { onStore, who });
    throw fail(500, error.message);
  }
  throw fail(409, 'This listing is being sold on another screen — try again');
}

// A sold one that's back on the shelf: one more on its listing, and its own
// row goes to the trash (still carrying its order, so reading that order again
// doesn't sell another). false = its listing isn't for sale any more — the
// caller puts the row back as a plant of its own.
export async function returnUnit(brandId, id, { who = null } = {}) {
  const row = await readRow(brandId, id);
  const of = unitOf(row);
  if (!of || row.deletedAt || row.status !== 'sold') return false;
  if (!sellable(await readRow(brandId, of.id))) return false;
  const now = new Date().toISOString();
  const { data, error } = await supabase.from('inventory_items').update({ deletedAt: now, modifiedAt: now, modifiedBy: who })
    .eq('brandId', brandId).eq('id', id).is('deletedAt', null).eq('status', 'sold').select('id');
  if (error) throw fail(500, error.message);
  if (!data?.length) return false;
  if (await putBack(brandId, of.id, { who })) return true;
  await supabase.from('inventory_items').update({ deletedAt: null }).eq('brandId', brandId).eq('id', id);
  return false;
}

// What the generic save (POST /api/items) may do to stock. Screens send whole
// rows from their own copy, so a copy from before a sale would put the sold
// ones back: a new quantity counts only with the one it was typed over
// (quantityFrom). Changes the updates in place, before anything is written.
// → Map id → the row as stored, for the updates that touch status or stock.
export async function checkStock(brandId, updates) {
  const ids = [...new Set(updates.filter((u) => 'quantity' in u || 'quantityFrom' in u || 'status' in u).map((u) => u.id))];
  const stored = new Map();
  for (let k = 0; k < ids.length; k += 200) {
    const { data, error } = await supabase.from('inventory_items')
      .select('id, sku, "saleCode", quantity, status, "deletedAt", "shipmentBoxId", "listingDetails"')
      .eq('brandId', brandId).in('id', ids.slice(k, k + 200));
    if (error) throw fail(500, error.message);
    for (const r of data || []) stored.set(r.id, r);
  }
  for (const u of updates) {
    const from = u.quantityFrom;
    delete u.quantityFrom;
    if (!('quantity' in u)) continue;
    const r = stored.get(u.id);
    if (from === undefined || !r) { delete u.quantity; continue; }
    const n = Number(u.quantity);
    if (!Number.isInteger(n) || n < 1 || n > MAX_STOCK) throw fail(400, `Quantity must be a whole number from 1 to ${MAX_STOCK}`);
    if (stockOf(r) !== stockOf({ quantity: from })) {
      throw fail(409, `${r.saleCode || r.sku} has ${stockOf(r)} in stock now — it changed on another screen. Check it and save again`);
    }
    if (n === stockOf(r)) delete u.quantity; else u.quantity = n;
  }
  return stored;
}
