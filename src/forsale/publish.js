// Putting confirmed plants on the website (api/_lib/pool.js poolPublish — the
// only way anything goes up or changes there).
import { listingName } from './bulkEdit.js';
import { photosOf, videosOf } from './pools.js';
import { stockOf } from './stock.js';

// Is its listing up on the store, for sale?
export function isUp(item) {
  const sh = item?.shopify || {};
  return !!sh.productId && sh.status === 'ACTIVE' && sh.qty > 0 && !!(sh.published || sh.publishedTo?.length);
}

// What the person confirming was looking at; the server won't publish a plant
// that's different by then.
export const seenOf = (i) => ({
  id: i.id, name: listingName(i), price: Number(i.listingPrice), photos: photosOf(i).length, videos: videosOf(i).length, quantity: stockOf(i),
});

// Publish them, batch after batch, waiting out a sync that's running. Stops
// when a round gets nowhere. send(plants) = api.poolPublish; onItems(rows);
// onProgress(how many are live so far).
export async function publishAll(items, { send, onItems, onProgress, wait = (ms) => new Promise((r) => setTimeout(r, ms)), maxWaits = 15 }) {
  const out = { live: [], skipped: [], errors: [], remaining: [] };
  let left = items.map(seenOf);
  let waits = 0;
  while (left.length) {
    const r = await send(left);
    if (r.items?.length) onItems?.(r.items);
    out.live.push(...(r.live || []));
    onProgress?.(out.live.length);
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

// What "Make all live" asks before it does anything. items: the ones
// about to go; site: the website's name; waiting: on the list shown but not ready; elsewhere: ready, but
// on another tab or filtered out.
export function pushAllQuestion(items, { site = 'the website', waiting = 0, elsewhere = 0 } = {}) {
  const n = items.length;
  const changed = items.filter(isUp).length;
  const plants = (k) => `${k} plant${k === 1 ? '' : 's'}`;
  return [
    `Make ${plants(n)} live on ${site}? Buyers see ${n === 1 ? 'it' : 'them'} right away.`,
    [n - changed ? `${n - changed} new` : '', changed ? `${changed} already live, with changes` : ''].filter(Boolean).join(' · '),
    waiting ? `${plants(waiting)} not ready (needs a price or photo, still uploading, or in a sale event) — staying off.` : '',
    elsewhere ? `Only the plants shown now: ${elsewhere} more ${elsewhere === 1 ? 'is' : 'are'} ready on other tabs or filters.` : '',
  ].filter(Boolean).join('\n\n');
}
