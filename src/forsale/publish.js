// Putting confirmed plants on the website (api/_lib/pool.js poolPublish — the
// only way anything goes up or changes there).
import { listingName } from './bulkEdit.js';
import { photosOf, videosOf } from './pools.js';

// Is its listing up on the store, for sale?
export function isUp(item) {
  const sh = item?.shopify || {};
  return !!sh.productId && sh.status === 'ACTIVE' && sh.qty === 1 && !!(sh.published || sh.publishedTo?.length);
}

// What the person confirming was looking at; the server won't publish a plant
// that's different by then.
export const seenOf = (i) => ({
  id: i.id, name: listingName(i), price: Number(i.listingPrice), photos: photosOf(i).length, videos: videosOf(i).length,
});

// Publish them, batch after batch, waiting out a sync that's running. Stops
// when a round gets nowhere. send(plants) = api.poolPublish; onItems(rows).
export async function publishAll(items, { send, onItems, wait = (ms) => new Promise((r) => setTimeout(r, ms)), maxWaits = 15 }) {
  const out = { live: [], skipped: [], errors: [], remaining: [] };
  let left = items.map(seenOf);
  let waits = 0;
  while (left.length) {
    const r = await send(left);
    if (r.items?.length) onItems?.(r.items);
    out.live.push(...(r.live || []));
    out.skipped.push(...(r.skipped || []));
    out.errors.push(...(r.errors || []));
    const next = left.filter((p) => (r.remaining || []).includes(p.id));
    if (r.busy) {
      if (++waits > maxWaits) { left = next; break; }
      await wait(5000);
    } else if (next.length >= left.length) { left = next; break; }
    left = next;
  }
  out.remaining = left.map((p) => p.id);
  return out;
}
