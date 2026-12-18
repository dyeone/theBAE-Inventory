// The CEO's check of a For Sale plant (2026-12-18, operator: "for ceo … he
// needs to do three things, 1, confirm the name of the plant, 2, change the
// price, 3, confirm which sale event this plant will go to").
//
// The mark is kept in listingDetails.confirmed with a copy of what was
// agreed to — name, price, event, code. It only counts while the plant still
// has exactly those: a later change, an event that's over, or a new code
// (taken out of For Sale and put back) puts the plant back on the list.
import { bulkChanges, details, draftOf, listingName } from './bulkEdit.js';

const openEventId = (item, openSaleIds) => (item?.saleId && openSaleIds.has(item.saleId) ? item.saleId : null);

// { by, at, … } when the plant as it stands now is confirmed, else null.
export function confirmation(item, openSaleIds) {
  const c = details(item).confirmed;
  if (!c || typeof c !== 'object') return null;
  const same = c.name === listingName(item)
    && Number(c.price) === Number(item.listingPrice)
    && (c.saleId ?? null) === openEventId(item, openSaleIds)
    && (c.code ?? null) === (item.saleCode ?? null);
  return same ? c : null;
}

// What confirming saves: the changed name / price plus the mark, as one
// partial row. typed: { title, price } as in the boxes. Returns { row } or
// { error } when a box can't be saved.
export function confirmRow(item, typed, { openSaleIds, by, at = new Date().toISOString() }) {
  if (!String(typed.title ?? '').trim()) return { error: 'Enter the plant\'s name' };
  const { rows, errors } = bulkChanges([item], new Map([[item.id, { ...draftOf(item), title: typed.title, price: typed.price }]]));
  const row = rows[0] || { id: item.id };
  const next = { ...item, ...row };
  if (errors.length || !(Number(next.listingPrice) > 0)) return { error: 'Enter a price above $0' };
  return {
    row: {
      ...row,
      listingDetails: {
        ...details(next),
        confirmed: {
          by: by || '', at,
          name: listingName(next), price: Number(next.listingPrice),
          saleId: openEventId(item, openSaleIds), code: item.saleCode ?? null,
        },
      },
    },
  };
}
