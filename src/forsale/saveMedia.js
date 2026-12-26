import { photosOf, videosOf } from './pools.js';

// Saving a plant's photos and videos onto the device in hand.
//
// An iPhone lets a web page put pictures in Photos only through the share
// sheet ("Save 3 Items"), and only opens the sheet straight after a tap. The
// files have to be fetched first and a video takes a while, so by then the
// tap may be too old: shareFiles says 'tap' and the button asks for one more.
// Everything else gets ordinary downloads.

const TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
};
const extOf = (url, fallback) => {
  const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(String(url).split('/').pop())?.[1]?.toLowerCase();
  return TYPES[ext] ? ext : fallback;
};

// → [{ url, name, type }], photos first, named after the plant: C59-1.jpg,
// C59-video-1.mp4.
export function mediaList(item) {
  const code = String(item.saleCode || item.sku || 'plant').replace(/[^\w-]+/g, '-');
  const one = (prefix, fallback) => (url, i) => {
    const ext = extOf(url, fallback);
    return { url, name: `${prefix}${i + 1}.${ext}`, type: TYPES[ext] };
  };
  return [
    ...photosOf(item).map(one(`${code}-`, 'jpg')),
    ...videosOf(item).map(one(`${code}-video-`, 'mp4')),
  ];
}

// An iPad calls itself a Mac; only it has a touch screen.
export const isIOS = (nav) => /iPhone|iPad|iPod/.test(nav.userAgent || '') || (/Macintosh/.test(nav.userAgent || '') && nav.maxTouchPoints > 1);

// Fetch them one at a time (a video can be 50 MB). One that can't be fetched
// doesn't hold up the rest. → { files, failed }
export async function fetchMedia(list, { get = (...a) => fetch(...a), onProgress, signal } = {}) {
  const files = [];
  let failed = 0;
  for (let i = 0; i < list.length; i++) {
    onProgress?.(i + 1);
    try {
      // no-store: the copy the page's <img> cached may lack the headers that
      // let a script read it.
      const r = await get(list[i].url, { cache: 'no-store', credentials: 'omit', signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      files.push(new File([await r.blob()], list[i].name, { type: list[i].type }));
    } catch (e) {
      if (signal?.aborted) throw e;
      failed += 1;
    }
  }
  return { files, failed };
}

export const canShareFiles = (files, nav) => isIOS(nav) && typeof nav.share === 'function' && !!nav.canShare?.({ files });

// → 'done' | 'closed' (the sheet was dismissed) | 'tap' (needs a fresh tap)
export async function shareFiles(files, nav) {
  try {
    await nav.share({ files });
    return 'done';
  } catch (e) {
    if (e?.name === 'AbortError') return 'closed';
    if (e?.name === 'NotAllowedError') return 'tap';
    throw e;
  }
}

export async function downloadFiles(files) {
  for (const f of files) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(f);
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    // Browsers drop some of a burst of downloads.
    await new Promise((r) => setTimeout(r, 300));
  }
}
