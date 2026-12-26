import { normalizeSaleCode } from './saleCode.js';
import { isImageFile, isVideoFile, videoProblem } from './media.js';
import { FOR_SALE_STATUSES, MAX_VIDEOS, isForSale, videosOf } from './pools.js';

// Many videos at once, each named with its plant's code (operator, 2026-12-26:
// "user drag all the videos onto the website, and video clips named as the
// C-code"): C59.mp4, c59-2.mov, "C59 front.mp4".

// The codes a file name could mean. `first` is the one it starts with; the
// rest stand on their own further in. A code has at most three digits: a
// camera's own C0059.MP4 (Sony) is a counter, not plant C59.
export function codesInName(name) {
  const base = String(name || '').replace(/\.[^.]+$/, '').toUpperCase().trim();
  const lead = /^([A-Z]{1,2})[\s_-]?(\d{1,3})(?!\d)/.exec(base);
  const first = lead ? normalizeSaleCode(lead[1] + lead[2]) : '';
  const all = [...base.matchAll(/(?<![A-Z0-9])([A-Z]{1,2})-?(\d{1,3})(?![A-Z0-9])/g)].map((m) => normalizeSaleCode(m[1] + m[2]));
  return { first, all: [...new Set([first, ...all].filter(Boolean))] };
}

const sizeKey = (f) => `${f.name}/${f.size}`;

// Which plant each file goes to.
// items: the brand's plants; forSale(item): is it in For Sale; jobs: uploads
// already going. → { rows: [{ file, item, had }], skipped: [{ file, reason }] }
// had = videos the plant already has.
export function planVideos(files, items, { forSale, jobs = [], max = MAX_VIDEOS }) {
  const byCode = new Map();
  for (const i of items || []) {
    const code = !i.deletedAt && String(i.saleCode || '').toUpperCase();
    if (code && (!byCode.has(code) || forSale(i))) byCode.set(code, i);
  }
  const rows = [];
  const skipped = [];
  const taken = new Map();
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const file of sorted) {
    const skip = (reason) => skipped.push({ file, reason });
    if (!isVideoFile(file)) { skip(isImageFile(file) ? 'is a photo — open the plant to add photos' : 'isn\'t a video'); continue; }
    const { first, all } = codesInName(file.name);
    const known = all.filter((c) => byCode.has(c));
    if (known.length > 1) { skip(`names more than one plant (${known.join(', ')})`); continue; }
    const item = byCode.get(known[0]);
    if (!item) { skip(first ? `no plant has the code ${first}` : 'no plant code in the name'); continue; }
    if (!forSale(item)) { skip(isForSale(item) ? `${item.saleCode} isn't on a For Sale list` : `${item.saleCode} is ${FOR_SALE_STATUSES.includes(item.status) ? 'in a box' : item.status || 'not for sale'}`); continue; }
    const problem = videoProblem(file);
    if (problem) { skip(problem); continue; }
    const going = jobs.filter((j) => j.itemId === item.id && j.kind === 'video');
    if (going.some((j) => j.file && sizeKey(j.file) === sizeKey(file))) { skip('is already uploading'); continue; }
    const had = videosOf(item).length;
    const n = (taken.get(item.id) || 0) + 1;
    if (had + going.length + n > max) { skip(`${item.saleCode} can only have ${max} video${max === 1 ? '' : 's'}`); continue; }
    taken.set(item.id, n);
    rows.push({ file, item, had });
  }
  return { rows, skipped };
}

// A plant's window is open and these were dropped on it: is any of them named
// for a different plant that's for sale?
export function namedForOthers(files, item, items, forSale) {
  return planVideos(files, items, { forSale }).rows.some((r) => r.item.id !== item.id);
}

// Files picked or dropped again don't show twice.
export function mergeFiles(have, more) {
  const seen = new Set(have.map(sizeKey));
  return [...have, ...more.filter((f) => !seen.has(sizeKey(f)) && seen.add(sizeKey(f)))];
}

// Everything in a drop, folders opened up; hidden files (.DS_Store, ._C59.mp4)
// left out. Must be called in the drop event itself: the browser empties the
// drop as soon as the handler returns.
export function filesFromDrop(dt) {
  const plain = Array.from(dt?.files || []);
  const entries = Array.from(dt?.items || []).map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  const visible = (list) => list.filter((f) => !f.name.startsWith('.'));
  if (!entries.some((e) => e.isDirectory)) return Promise.resolve(visible(plain));
  const walk = async (e) => {
    if (e.isFile) return [await new Promise((ok, no) => e.file(ok, no))];
    const reader = e.createReader();
    const out = [];
    for (;;) {   // readEntries gives at most 100 at a time
      const some = await new Promise((ok, no) => reader.readEntries(ok, no));
      if (!some.length) return out;
      for (const x of some) out.push(...await walk(x));
    }
  };
  return Promise.all(entries.map(walk)).then((l) => visible(l.flat()));
}
