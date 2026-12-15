// "Print a label file" (Shipping tab): any label the desk bought on another
// website — a PDF or a picture — printed on the station's 4×6 printer through
// the same queue as every other label, from any computer. (Printing straight
// from a Mac needs that Mac to reach the station over the Wi-Fi; on
// 2026-12-15 it couldn't, while the queue worked all along.)
//
// Nothing here touches boxes or tracking numbers — that's Import labels.
//
// Each page becomes one 4×6 sticker:
//   • a 4×6 page prints as it is;
//   • a label alone on a bigger page is cut out and fitted (labelFit.js);
//   • a letter page with the label on one half and instructions or a receipt
//     on the other (UPS, FedEx, USPS Click-N-Ship) prints just that half —
//     picked by shape, and the desk can pick another in the window.
import { api } from '../api.js';
import { bridgeOnlineNow, printPdfViaBridge, bytesToBase64, MAX_PDF_BASE64 } from '../labels/useBridgePrint.js';
import { getPdfjs } from './pdfjsLoader.js';
import {
  isBiggerThanLabel, inkBox, boxToRegion, placement, regionToLabelPdf, cutKeepsInk, pageAlonePdf,
  renderForPrint, UnseenImageError, LABEL_W_PT, LABEL_H_PT, SHRUNK_GAIN,
} from './labelFit.js';

const MEASURE_LONG_SIDE_PX = 900;
const PREVIEW_PX_PER_PT = 2;
const PRINT_PX_PER_PT = 300 / 72;      // the label printers are 300 dpi
const MAX_CANVAS_PX = 16_000_000;      // Safari's canvas limit
const LABEL_SCORE_MAX = 0.4;           // see labelScore
const MAX_PDF_BYTES = Math.floor(MAX_PDF_BASE64 * 0.75);

export const PART = { whole: 'whole', first: 'first', second: 'second' };

// ── choosing the part of the page that is the label ───────────────────────

// How far a piece of artwork (points) is from being a 4×6 label, whichever way
// up: 0 = exactly 4×6, growing with a different shape and a different size.
export function labelScore(w, h) {
  if (!(w > 0 && h > 0)) return Infinity;
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  return Math.abs(Math.log(long / short / (LABEL_H_PT / LABEL_W_PT)))
    + Math.abs(Math.log(Math.min(LABEL_H_PT / long, LABEL_W_PT / short)));
}

// Which part of a page bigger than the sticker to print: the whole page when
// its artwork is label-shaped (or nothing is), else the half that looks most
// like a 4×6 label. `sizes` = { whole, first, second }, each { w, h, sliced }
// of that part's artwork or null when it's blank. A half is never picked when
// the cut goes through artwork (`sliced`): a label lying across the middle
// would lose a piece of its barcode.
export function pickPart(sizes) {
  const score = (part) => (sizes[part] && !sizes[part].sliced ? labelScore(sizes[part].w, sizes[part].h) : Infinity);
  if (score(PART.whole) <= LABEL_SCORE_MAX) return PART.whole;
  const half = score(PART.second) < score(PART.first) ? PART.second : PART.first;
  return score(half) <= LABEL_SCORE_MAX ? half : PART.whole;
}

// The part's rectangle on a rendered page — halves of the page's long side.
export function partRect(part, width, height) {
  if (part === PART.whole) return { x: 0, y: 0, w: width, h: height };
  const second = part === PART.second;
  if (height >= width) {
    const mid = Math.round(height / 2);
    return second ? { x: 0, y: mid, w: width, h: height - mid } : { x: 0, y: 0, w: width, h: mid };
  }
  const mid = Math.round(width / 2);
  return second ? { x: mid, y: 0, w: width - mid, h: height } : { x: 0, y: 0, w: mid, h: height };
}

// Does a half's artwork (pixel box on the rendered page) run into the cut?
export function isSliced(box, part, width, height) {
  if (part === PART.whole || !box) return false;
  const r = partRect(part, width, height);
  const gap = height >= width
    ? (part === PART.first ? r.h - 1 - box.y1 : box.y0 - r.y)
    : (part === PART.first ? r.w - 1 - box.x1 : box.x0 - r.x);
  return gap <= 1;
}

export function partName(part, sideways) {
  if (part === PART.whole) return 'Whole page';
  if (sideways) return part === PART.first ? 'Left half' : 'Right half';
  return part === PART.first ? 'Top half' : 'Bottom half';
}

function freeCanvas(canvas) {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
}

// Ink box of one part of a rendered page, in the page's own pixels.
function inkBoxIn(canvas, part) {
  if (part === PART.whole) return inkBox(canvas);
  const r = partRect(part, canvas.width, canvas.height);
  const piece = document.createElement('canvas');
  piece.width = r.w;
  piece.height = r.h;
  piece.getContext('2d', { willReadFrequently: true }).drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const box = inkBox(piece);
  freeCanvas(piece);
  return box && { x0: box.x0 + r.x, y0: box.y0 + r.y, x1: box.x1 + r.x, y1: box.y1 + r.y };
}

// ── files → pages ─────────────────────────────────────────────────────────

const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
const isPicture = (file) => /^image\//.test(file.type || '') || /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');

// A picture as a one-page PDF: 4×6 when it's label-shaped, else as big as a
// letter page so the label is looked for on it like on any sheet.
async function pictureToPdf(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const shrink = Math.min(1, Math.sqrt(MAX_CANVAS_PX / (bitmap.width * bitmap.height)));
    canvas.width = Math.max(1, Math.round(bitmap.width * shrink));
    canvas.height = Math.max(1, Math.round(bitmap.height * shrink));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // see-through PNG → white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const long = Math.max(canvas.width, canvas.height);
    const short = Math.min(canvas.width, canvas.height);
    const labelShaped = Math.abs(long / short / (LABEL_H_PT / LABEL_W_PT) - 1) <= 0.08;
    const perPx = (labelShaped ? LABEL_H_PT : 792) / long;
    return await canvasToPdf(canvas, [canvas.width * perPx, canvas.height * perPx]);
  } finally {
    bitmap.close?.();
    freeCanvas(canvas);
  }
}

// A canvas as a one-page PDF of the given size (points), filling `at`
// ({ x, y, w, h }, y from the bottom; default the whole page).
async function canvasToPdf(canvas, size, at = { x: 0, y: 0, w: size[0], h: size[1] }) {
  const { PDFDocument } = await import('pdf-lib');
  const save = async (type, quality) => {
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });
    if (!blob) throw new Error('could not draw this label');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const out = await PDFDocument.create();
    const image = type === 'image/png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
    out.addPage(size).drawImage(image, { x: at.x, y: at.y, width: at.w, height: at.h });
    return out.save();
  };
  // PNG keeps barcode edges sharp; only a photo is too big for it.
  const png = await save('image/png');
  return png.length <= MAX_PDF_BYTES ? png : save('image/jpeg', 0.9);
}

let pageSeq = 0;

// The dropped files as a list of pages to print, in order. A file that can't
// be read becomes one row with `error`.
export async function readLabelFiles(files) {
  const pages = [];
  for (const file of Array.from(files || [])) {
    const row = (extra) => pages.push({ id: `lf${(pageSeq += 1)}`, fileName: file.name || 'Label', page: 1, pageCount: 1, ...extra });
    if (!isPdf(file) && !isPicture(file)) { row({ error: 'Not a PDF or a picture' }); continue; }
    let task = null;
    try {
      const srcBytes = isPdf(file) ? new Uint8Array(await file.arrayBuffer()) : await pictureToPdf(file);
      const pdfjs = await getPdfjs();
      task = pdfjs.getDocument({ data: srcBytes.slice() }); // pdf.js keeps the buffer it's given
      const pageCount = (await task.promise).numPages;
      for (let p = 1; p <= pageCount; p++) row({ srcBytes, page: p, pageCount });
    } catch (e) {
      console.warn('[labelFile] could not read', e?.message || e);
      row({ error: e?.name === 'PasswordException' ? 'This PDF is locked with a password' : 'This file can’t be read as a label' });
    } finally {
      try { await task?.destroy(); } catch { /* best effort */ }
    }
  }
  return pages;
}

// ── one page → one sticker ────────────────────────────────────────────────

// The region drawn at the printer's resolution, for a file whose page can't be
// cut losslessly (a protected PDF) or is too big to send. `box` is in pixels
// of a render at `boxScale`.
async function drawnLabel(page, box, boxScale) {
  const pad = 3 * boxScale;
  const base = page.getViewport({ scale: 1 });
  const x0 = Math.max(0, (box.x0 - pad) / boxScale);
  const y0 = Math.max(0, (box.y0 - pad) / boxScale);
  const w = Math.min(base.width, (box.x1 + 1 + pad) / boxScale) - x0;
  const h = Math.min(base.height, (box.y1 + 1 + pad) / boxScale) - y0;
  const landscape = w > h;
  const p = placement({ left: 0, bottom: 0, right: w, top: h }, landscape);
  const scale = Math.min(PRINT_PX_PER_PT * Math.max(p.xScale, p.yScale), Math.sqrt(MAX_CANVAS_PX / (base.width * base.height)));
  const { canvas } = await renderForPrint(page, scale);
  const cut = document.createElement('canvas');
  try {
    cut.width = Math.round(w * scale);
    cut.height = Math.round(h * scale);
    const ctx = cut.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cut.width, cut.height);
    ctx.drawImage(canvas, x0 * scale, y0 * scale, w * scale, h * scale, 0, 0, cut.width, cut.height);
    const size = landscape ? [LABEL_H_PT, LABEL_W_PT] : [LABEL_W_PT, LABEL_H_PT];
    return await canvasToPdf(cut, size, { x: p.x, y: p.y, w: w * p.xScale, h: h * p.yScale });
  } finally {
    freeCanvas(canvas);
    freeCanvas(cut);
  }
}

// What the sticker will look like: the print file's page laid on a 4×6 (6×4
// for a label on its side) the way the station does it — centred, made
// smaller only when it's bigger than the sticker.
async function stickerPreview(bytes) {
  const pdfjs = await getPdfjs();
  const task = pdfjs.getDocument({ data: bytes.slice() });
  let drawn = null;
  const sticker = document.createElement('canvas');
  try {
    const page = await (await task.promise).getPage(1);
    const base = page.getViewport({ scale: 1 });
    const [w, h] = base.width > base.height ? [LABEL_H_PT, LABEL_W_PT] : [LABEL_W_PT, LABEL_H_PT];
    drawn = await renderForPrint(page, PREVIEW_PX_PER_PT * Math.min(1, w / base.width, h / base.height));
    sticker.width = w * PREVIEW_PX_PER_PT;
    sticker.height = h * PREVIEW_PX_PER_PT;
    const ctx = sticker.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, sticker.width, sticker.height);
    ctx.drawImage(drawn.canvas, Math.round((sticker.width - drawn.canvas.width) / 2), Math.round((sticker.height - drawn.canvas.height) / 2));
    return { url: sticker.toDataURL('image/jpeg', 0.85), sideways: w > h };
  } finally {
    freeCanvas(drawn?.canvas);
    freeCanvas(sticker);
    try { await task.destroy(); } catch { /* best effort */ }
  }
}

// One page made ready to print. `part` picks what to print of a page bigger
// than the sticker; left out, it's picked by shape. Resolves to
//   { bytes, part, parts: [{ id, name }], preview: { url, sideways }, blank, warning }
// — parts is empty for a page that is already sticker-size.
export async function prepareLabelPage({ srcBytes, page: pageNo, pageCount }, part = null) {
  const pdfjs = await getPdfjs();
  const task = pdfjs.getDocument({ data: srcBytes.slice() });
  let canvas = null;
  try {
    const page = await (await task.promise).getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const measured = await renderForPrint(page, MEASURE_LONG_SIDE_PX / Math.max(base.width, base.height));
    canvas = measured.canvas;
    const { viewport } = measured;
    const sheet = isBiggerThanLabel(base.width, base.height);
    const parts = sheet
      ? Object.values(PART).map((id) => ({ id, name: partName(id, base.width > base.height) }))
      : [];

    const boxes = { whole: inkBox(canvas) };
    if (sheet) { boxes.first = inkBoxIn(canvas, PART.first); boxes.second = inkBoxIn(canvas, PART.second); }
    const sliced = (id) => isSliced(boxes[id], id, canvas.width, canvas.height);
    const size = (id) => {
      const b = boxes[id];
      return b && { w: (b.x1 - b.x0 + 1) / viewport.scale, h: (b.y1 - b.y0 + 1) / viewport.scale, sliced: sliced(id) };
    };
    const chosen = !sheet ? PART.whole
      : part || pickPart({ whole: size(PART.whole), first: size(PART.first), second: size(PART.second) });
    const box = boxes[chosen];

    const asItIs = async () => (pageCount === 1 ? srcBytes : pageAlonePdf(srcBytes, pageNo - 1));
    const wholePage = { x0: 0, y0: 0, x1: canvas.width - 1, y1: canvas.height - 1 };
    let bytes = null;
    let warning = sliced(chosen) ? 'This cuts through the middle of the page’s artwork. Check that the whole label is here.' : '';

    if (!box) {
      // Nothing dark on it — or an image this browser can't draw.
      warning = 'This looks blank here. Tick it only if it isn’t.';
      bytes = await asItIs().catch(() => null);
    } else {
      const region = boxToRegion(viewport, box, page.view);
      const w = region.right - region.left;
      const h = region.top - region.bottom;
      const landscape = w > h;
      const gain = landscape ? Math.min(LABEL_H_PT / w, LABEL_W_PT / h) : Math.min(LABEL_W_PT / w, LABEL_H_PT / h);
      try {
        if (!sheet && gain < SHRUNK_GAIN) {
          bytes = await asItIs();
        } else {
          const cut = await regionToLabelPdf(srcBytes, pageNo - 1, region, { landscape });
          if (await cutKeepsInk(cut, { canvas, viewport, region, landscape })) bytes = cut;
        }
      } catch (e) {
        if (e instanceof UnseenImageError) {
          // Cutting or drawing it here could lose that image. The station can
          // draw it, so the page goes as it came.
          bytes = await asItIs();
          warning = 'Part of this label can’t be shown here. It prints as the full page.';
        } else {
          console.warn('[labelFile] drawing the label instead of cutting it —', e?.message || e);
        }
      }
    }
    if (!bytes || bytes.length > MAX_PDF_BYTES) bytes = await drawnLabel(page, box || wholePage, viewport.scale);
    return { bytes, part: chosen, parts, preview: await stickerPreview(bytes), blank: !box, warning };
  } finally {
    freeCanvas(canvas);
    try { await task.destroy(); } catch { /* best effort */ }
  }
}

// ── sending ───────────────────────────────────────────────────────────────

const STATION_FRESH_MS = 2 * 60_000; // it checks in about every 30 s

// Is something there to print it? With "labels print only at the printer
// station" on, that's the station itself — the general bridge check also
// counts the Mac that drives the phone, which gets no labels.
export async function labelPrinterReady() {
  const [routing, station] = await Promise.all([
    api.getSettings('print_routing').catch(() => null),
    api.getSettings('print_station').catch(() => null),
  ]);
  const seen = Date.parse(station?.data?.lastSeen || '');
  if (routing?.data?.stationOnly === true && !Number.isNaN(seen)) return Date.now() - seen < STATION_FRESH_MS;
  return bridgeOnlineNow();
}

const printOne = (bytes) => printPdfViaBridge({ pdfBase64: bytesToBase64(bytes), role: 'shipping', media: 'Custom.4x6in' });

// Print the labels one after another, in order. onState(id, state, message)
// follows each one: 'sending' → 'sent' | 'waiting' | 'failed'. Stops at the
// first that doesn't go through, so nothing after it prints out of order.
// 'waiting' = the station took too long to answer: that label is still in
// line and may print later, so it must not simply be sent again.
export async function sendLabels(labels, onState, send = printOne) {
  let sent = 0;
  for (const label of labels) {
    onState(label.id, 'sending', '');
    try {
      await send(label.bytes);
      sent += 1;
      onState(label.id, 'sent', '');
    } catch (e) {
      const waiting = e?.code === 'PRINT_TIMEOUT';
      onState(label.id, waiting ? 'waiting' : 'failed', waiting
        ? 'The printer station hasn’t answered. This label is still in line and will print when it does, so check the printer before sending it again.'
        : `Didn’t print: ${e?.message || 'unknown error'}`);
      return { sent, stopped: true };
    }
  }
  return { sent, stopped: false };
}
