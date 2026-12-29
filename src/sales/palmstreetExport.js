import { lotTag } from './lotBlock.js';
import { photosOf, videosOf, ymd } from '../forsale/pools.js';
import { noPrice } from './lineupPrice.js';
import { listingNumber } from '../packing/listingNumber.js';
// Build a Palmstreet CSV — for a single sale event, or for the entire
// "available" inventory ready to be listed. Both modes share the same
// header set so Palmstreet ingests them identically.
//
// Per-item listing overrides — title, description, up to three variation
// name/value pairs, the private-listing flag, and a shipping note — come from
// the item's `listingDetails` JSONB, filled in on the Pre Sale tab (migration
// 0020). Price, quantity, photos / videos and SKU read from their own
// columns. The headers below are Palmstreet's upload template to the letter,
// odd trailing spaces included (the "sample importer" sheet, 2026-12-18).

export const HEADERS = [
  'Title (product name, 80 character max)*',
  'Item description*',
  'Cover Image or Video URL',
  'Image 2 or Video 2 URL ',
  'Image 3 or Video 3 URL ',
  'Price*',
  'Quantity* ',
  'Variation 1 name',
  'Variation 1 value ',
  'Variation 2 name',
  'Variation 2 value',
  'Variation 3 name',
  'Variation 3 value',
  'SKU',
  'Mark "Yes" for Private listing',
  'Shipping (Leave empty will follow store setting...)',
];

function escapeCsv(v) {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function details(item) {
  const o = item && item.listingDetails;
  return o && typeof o === 'object' ? o : {};
}

// Title: "<###> <name>" — the lineup number, zero-padded to three digits (see
// lotTag: Palmstreet's title search is a substring match, and a bare "2"
// matched 12, 20, 21…), then the plant name — so buyers see a clean product
// name and the operator can call lots by number during the live. The SKU is
// not in the title (it travels in the dedicated SKU column) — except in a
// bae-gin event's CSV, see buildSkuTitle. The number is the item's
// lotNumber (its lineup position); items without one (e.g. the whole-inventory
// export) get just the name. The operator's title override, if set, replaces
// the name — and if it already starts with this lot's number in any padding,
// that prefix is re-padded rather than doubled. Capped at 80 chars.
export function buildTitle(item) {
  const override = (details(item).title != null ? String(details(item).title) : '').trim();
  let base = override || (item.name || '');
  const tag = lotTag(item.lotNumber);
  if (!tag) return base.length > 80 ? base.slice(0, 80) : base;
  const lead = /^(\d{1,4})\s+/.exec(base);
  if (lead && parseInt(lead[1], 10) === parseInt(item.lotNumber, 10)) base = base.slice(lead[0].length);
  const t = base ? `${tag} ${base}` : tag;
  return t.length > 80 ? t.slice(0, 80) : t;
}

// A bae-gin event's title: "012 G-ANT-1234 - Name" (2026-12-29, operator: "add
// sku to the item title, sku - name"). The lineup number stays in front:
// Validate Sales, the live monitor and Palmstreet's search go by it. Without
// the number it is cut at 60 characters, the longest title the live monitor
// reads (extension/live-monitor.js) — the name loses its end, never the SKU.
const SKU_TITLE_BRANDS = new Set(['bae-gin']);
const SKU_TITLE_MAX = 60;
function buildSkuTitle(item) {
  const tag = lotTag(item.lotNumber);
  const plain = buildTitle(item);
  const name = tag ? plain.slice(tag.length).trim() : plain;
  const sku = String(item.sku || '').trim();
  if (!sku || name.toUpperCase().includes(sku.toUpperCase())) return plain;
  const t = (name ? `${sku} - ${name}` : sku).slice(0, SKU_TITLE_MAX).trim();
  return tag ? `${tag} ${t}` : t;
}

// Description: operator override first, else a sentence built from the item.
function buildDescription(item) {
  const override = (details(item).description != null ? String(details(item).description) : '').trim();
  if (override) return override;
  const parts = [];
  if (item.name) parts.push(item.name);
  if (item.variety) parts.push(`Variety: ${item.variety}`);
  if (item.notes) parts.push(item.notes);
  return parts.join('. ');
}

// Six cells in Palmstreet order: v1 name, v1 value, v2 name, v2 value, …
function variationCells(item) {
  const v = details(item).variations;
  const arr = Array.isArray(v) ? v : [];
  const cells = [];
  for (let i = 0; i < 3; i++) {
    const x = arr[i] || {};
    cells.push(x.name || '', x.value || '');
  }
  return cells;
}

// Items without an assigned photo fall back to their brand's default tile so
// no listing ever uploads imageless. Keyed by brandId because the art is
// branded ("??? PLANT · MYSTERY", red for BAE, neon for bae-gin); a brand without a tile keeps
// the empty cell. The file ships in this app's public/ folder — a stable
// public URL, no signed-URL expiry to rot inside an exported CSV.
const DEFAULT_IMAGE_BY_BRAND = {
  bae: 'https://app.thebae.live/bae-mystery-tile.png',
  'bae-gin': 'https://app.thebae.live/baegin-mystery-tile.png',
};

// The template's three picture columns (Palmstreet's "sample importer"
// sheet, 2026-12-18): the cover photo first, then more photos — with the
// last column kept for the plant's video when it has one. Fewer photos leave
// room for more videos. Past three, the rest stay in the app. One link per
// cell, as the sheet shows it.
// History: PR #267 brought this sheet in, PR #268 went back to the old single
// "Image URL" cell (links separated by commas), and on 2026-12-22 the
// operator sent the same sheet again: "update our export file" → PR #271.
// Palmstreet only takes public .mp4 or .mov video links — any other video
// type is left out.
const MEDIA_COLUMNS = 3;
const PALMSTREET_VIDEO = /\.(mp4|mov)(\?|$)/i;
export function mediaCells(item) {
  const photos = photosOf(item);
  if (!photos.length && DEFAULT_IMAGE_BY_BRAND[item.brandId]) photos.push(DEFAULT_IMAGE_BY_BRAND[item.brandId]);
  const videos = videosOf(item).filter((u) => PALMSTREET_VIDEO.test(u));
  const shots = photos.slice(0, MEDIA_COLUMNS - (videos.length ? 1 : 0));
  const cells = [...shots, ...videos].slice(0, MEDIA_COLUMNS);
  return Array.from({ length: MEDIA_COLUMNS }, (_, k) => cells[k] || '');
}

// One row in the template's exact order. `title` overrides the lineup-number
// title (the For Sale pool titles by plant code instead).
function baseRow(item, price, { title } = {}) {
  return [
    title ?? buildTitle(item),
    buildDescription(item),
    ...mediaCells(item),
    price,
    parseInt(item.quantity) || 1,
    ...variationCells(item),
    item.sku || '',
    details(item).private ? 'Yes' : '',
    details(item).shipping || '',
  ];
}

function toCsv(rows) {
  return [
    HEADERS.map(escapeCsv).join(','),
    ...rows.map(r => r.map(escapeCsv).join(',')),
  ].join('\n');
}

function download(csv, filename) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportPalmstreetCsv(sale, items) {
  const saleItems = items
    .filter(i => i.saleId === sale.id && i.lotKind !== 'giveaway')
    .sort((a, b) => {
      const la = parseInt(a.lotNumber) || 999999;
      const lb = parseInt(b.lotNumber) || 999999;
      return la - lb;
    });

  if (saleItems.length === 0) {
    return { ok: false, reason: 'No sale lots in this event yet.' };
  }

  const rows = saleItems.map(item => baseRow(item, parseFloat(item.listingPrice) || noPrice(item.brandId),
    SKU_TITLE_BRANDS.has(item.brandId) ? { title: buildSkuTitle(item) } : {}));
  const safeName = (sale.name || 'sale').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  download(toCsv(rows), `palmstreet-${safeName}-${sale.date || 'event'}.csv`);
  return { ok: true, count: saleItems.length };
}

// Mirror of the Ideal $ cascade in InventoryView so the export uses the
// same recommended price the user sees on screen.
function fallbackIdealPrice(item, varieties, species, globalRate) {
  const explicit = parseFloat(item.idealPrice);
  if (Number.isFinite(explicit)) return explicit;
  const cost = parseFloat(item.netCost) || parseFloat(item.grossCost ?? item.cost);
  if (!Number.isFinite(cost) || cost <= 0) return null;
  const itemRate = parseFloat(item.profitRate);
  if (Number.isFinite(itemRate)) return cost * (1 + itemRate / 100);
  let sp = item.speciesId ? species.find(s => s.id === item.speciesId) : null;
  if (!sp) {
    const v = varieties.find(v => v.name === item.variety);
    if (v) sp = species.find(s => s.varietyId === v.id && s.epithet === item.name);
  }
  const spRate = parseFloat(sp?.profitRate);
  if (Number.isFinite(spRate)) return cost * (1 + spRate / 100);
  const g = parseFloat(globalRate);
  return Number.isFinite(g) ? cost * (1 + g / 100) : null;
}

// Export every status='available' item not already attached to a sale.
// Listing price falls through to the ideal-price cascade so freshly
// imported items still get a sensible number on Palmstreet.
export function exportAvailableToPalmstreet(items, varieties = [], species = [], idealRate = null) {
  const eligible = items
    .filter(i => i.status === 'available' && !i.saleId && i.lotKind !== 'giveaway')
    .sort((a, b) => String(a.sku || '').localeCompare(String(b.sku || ''), undefined, { numeric: true }));

  if (eligible.length === 0) {
    return { ok: false, reason: 'No available, unassigned inventory to export.' };
  }

  let pricedFromIdeal = 0;
  let priceless = 0;
  const rows = eligible.map(item => {
    let price = parseFloat(item.listingPrice);
    if (!Number.isFinite(price) || price <= 0) {
      const ideal = fallbackIdealPrice(item, varieties, species, idealRate);
      if (Number.isFinite(ideal) && ideal > 0) {
        price = Number(ideal.toFixed(2));
        pricedFromIdeal += 1;
      } else {
        price = 0;
        priceless += 1;
      }
    }
    return baseRow(item, price);
  });

  const stamp = new Date().toISOString().slice(0, 10);
  download(toCsv(rows), `palmstreet-inventory-${stamp}.csv`);
  return { ok: true, count: eligible.length, pricedFromIdeal, priceless };
}

// "KM42 Anthurium crystallinum" — the For Sale pool's title: the plant's
// short code first (the packer finds the pot by it, like a lineup number in
// a live), then the operator's title override or the name. Capped at 80.
export function buildPoolTitle(item) {
  const override = (details(item).title != null ? String(details(item).title) : '').trim();
  const name = override || item.name || '';
  const code = String(item.saleCode || '').trim();
  const t = code && !name.toUpperCase().startsWith(code) ? `${code} ${name}`.trim() : name;
  return t.length > 80 ? t.slice(0, 80) : t;
}

// The Palmstreet pool (For Sale tab): every plant in it as one CSV, its
// photos + video in the picture columns. A plant without a price goes out at
// $0 (2026-11-21, operator: "if no price, then export with $0") — counted in
// `unpriced` so the toast says how many.
const poolPrice = (item) => {
  const v = parseFloat(item.listingPrice);
  return Number.isFinite(v) && v > 0 ? v : 0;
};
export function exportPoolToPalmstreet(items) {
  if (items.length === 0) return { ok: false, reason: 'The Palmstreet pool is empty.' };
  const unpriced = items.filter(i => !poolPrice(i)).length;
  const rows = [...items]
    .sort((a, b) => String(a.saleCode || '').localeCompare(String(b.saleCode || ''), undefined, { numeric: true }))
    .map(item => baseRow(item, poolPrice(item), { title: buildPoolTitle(item) }));
  const stamp = new Date().toISOString().slice(0, 10);
  download(toCsv(rows), `palmstreet-pool-${stamp}.csv`);
  return { ok: true, count: rows.length, unpriced, withVideo: items.filter(i => videosOf(i).length).length };
}

// Just the plants selected on the For Sale tab (2026-12-18, operator: "has a
// feature to export palmstreet csv from selected plants") — in an upcoming
// event or not, unlike the pool's CSV. Titles carry the plant's code, or its
// lineup number once it has been numbered in an event that's still on: the
// same number the packer is shown (packing/listingNumber.js). A giveaway
// isn't listed for sale, so it's left out (as in an event's CSV).
// event: the event they're all in, if they are — it names the file.
export function exportSelectedToPalmstreet(items, { openSaleIds = new Set(), event = null } = {}) {
  const list = items.filter((i) => i.lotKind !== 'giveaway');
  const giveaways = items.length - list.length;
  if (!list.length) return { ok: false, reason: giveaways ? 'Nothing to export — giveaways aren\'t listed for sale' : 'Select some plants first' };
  const lotOf = (i) => (openSaleIds.has(i.saleId) && listingNumber(i)?.kind === 'lot' ? parseInt(i.lotNumber, 10) || null : null);
  const rows = [...list]
    .sort((a, b) => (lotOf(a) ?? 1e9) - (lotOf(b) ?? 1e9)
      || String(a.saleCode || '').localeCompare(String(b.saleCode || ''), undefined, { numeric: true }))
    .map((item) => baseRow(item, poolPrice(item), { title: lotOf(item) ? buildTitle(item) : buildPoolTitle(item) }));
  const slug = String(event?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  download(toCsv(rows), `palmstreet-${slug || 'selected'}-${event?.date || ymd(new Date())}.csv`);
  return { ok: true, count: rows.length, unpriced: list.filter((i) => !poolPrice(i)).length, giveaways };
}
