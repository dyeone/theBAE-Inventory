// How many a listing has left (operator, 2026-12-31: "each listing should
// have the possibility to have multiple qty"). Nearly every plant is 1. Each
// one that sells gets a row of its own and the listing goes down by one — the
// server does that (api/_lib/units.js; keep in step).

export const MAX_STOCK = 999;
export const stockOf = (item) => Math.max(1, parseInt(item?.quantity, 10) || 1);

// The listing a sold one came off: { id, sku, code }, or null.
export const unitOf = (item) => (item?.listingDetails?.unitOf?.id ? item.listingDetails.unitOf : null);

// A typed quantity: a whole number 1–999, else NaN.
export function readStock(s) {
  const t = String(s ?? '').trim();
  const n = /^\d+$/.test(t) ? Number(t) : NaN;
  return n >= 1 && n <= MAX_STOCK ? n : NaN;
}
// The save: with the number it was typed over, so a sale in between isn't undone.
export const stockChange = (item, quantity) => ({ quantity, quantityFrom: stockOf(item) });

// What the screen folds in after a save (quantityFrom isn't the plant's).
export const savedRow = ({ quantityFrom: _from, ...row }) => row;
