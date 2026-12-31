// Bulk edit on the For Sale tab (2026-12-18, operator: "one tab for
// palmstreet one tab for the website only, and both should have the
// function to bulk edit, remove etc"). Select plants → Edit: each plant's
// price, listing name and team note in one list, saved together. This file
// is the logic — what the boxes start with and which plants a save changes.

import { readStock, stockChange, stockOf } from './stock.js';

// The listing name shown and edited: the listing title the Pre Sale tab
// sets (listingDetails.title), else the plant's name. Both stores use it —
// shopifyTitle in api/_lib/shopify.js, buildTitle in sales/palmstreetExport.js.
export function details(item) {
  const o = item?.listingDetails;
  return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
}
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const listingName = (item) => tidy(details(item).title) || tidy(item?.name);

const hasPrice = (item) => Number(item?.listingPrice) > 0;

// What each plant's boxes start with.
export function draftOf(item) {
  return {
    price: hasPrice(item) ? String(Number(item.listingPrice)) : '',
    title: listingName(item),
    quantity: String(stockOf(item)),
    note: String(item?.staffNote || ''),
  };
}

// A typed price: a number above $0 rounded to cents, '' for an empty box,
// NaN for anything else.
export function readPrice(s) {
  const t = String(s ?? '').trim().replace(/^\$/, '').replace(/,/g, '');
  if (!t) return '';
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return NaN;
  const v = Math.round(parseFloat(t) * 100) / 100;
  return v > 0 ? v : NaN;
}

// The saves a set of edited boxes makes: one partial row per plant that
// changed (only the fields that changed), and the plants whose boxes can't
// be saved. drafts: Map id → { price, title, note, quantity } as typed.
// notesOn: migration 0055 is in (staffNote exists).
export function bulkChanges(items, drafts, { notesOn = true } = {}) {
  const rows = [];
  const errors = [];
  for (const item of items || []) {
    const d = drafts.get(item.id);
    if (!d) continue;
    const row = { id: item.id };
    const p = readPrice(d.price);
    if (p === '') {
      // An empty box leaves a plant with no price as it is; one with a price
      // can't be emptied here (a website listing needs one).
      if (hasPrice(item)) errors.push({ id: item.id, field: 'price', reason: 'needs a price above $0' });
    } else if (Number.isNaN(p)) {
      errors.push({ id: item.id, field: 'price', reason: 'price isn\'t a number above $0' });
    } else if (p !== Number(item.listingPrice)) {
      row.listingPrice = p;
    }
    const title = tidy(d.title);
    if (title !== listingName(item)) {
      // Empty (or the plant's own name) = no listing name of its own: the
      // plant's name shows. The whole listingDetails object goes back — the
      // column is one value.
      const own = title === tidy(item?.name) ? '' : title;
      if (own !== tidy(details(item).title)) row.listingDetails = { ...details(item), title: own };
    }
    if (d.quantity !== undefined) {
      const q = readStock(d.quantity);
      if (Number.isNaN(q)) errors.push({ id: item.id, field: 'quantity', reason: 'quantity must be a whole number, 1 or more' });
      else if (q !== stockOf(item)) Object.assign(row, stockChange(item, q));
    }
    if (notesOn) {
      const note = String(d.note ?? '').trim();
      if (note !== String(item.staffNote || '').trim()) row.staffNote = note || null;
    }
    if (Object.keys(row).length > 1) rows.push(row);
  }
  return { rows, errors };
}

// Is this plant's draft different from what it has (for the "edited" mark)?
export function isEdited(item, draft, opts) {
  const m = new Map([[item.id, draft]]);
  const { rows, errors } = bulkChanges([item], m, opts);
  return rows.length > 0 || errors.length > 0;
}
