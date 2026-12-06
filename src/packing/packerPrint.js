import { api } from '../api.js';
import { bridgeOnlineNow, printPdfViaBridge, bytesToBase64, pdfToBase64 } from '../labels/useBridgePrint.js';
import { labelBytesForPrint } from './labelPdf.js';

// Label printing from the packer's iPad.
//
// Everything the packer prints — 4×6 shipping labels, USDA stickers and
// slips, 2×1 box tags, 2×1 plant labels, order slips — goes to the printer
// station (the Raspberry Pi the label printers plug into) through the
// theBAE Bridge print queue. There is nothing to set up on the iPad: the
// station picks the printer for each kind of label (role 'shipping' → the
// 4×6 printer, 'label' → the 2×1 printer, 'slip' → the slip printer).
//
// (Until 2026-12 each iPad chose per label type between the desk printers
// and its own print sheet. Shipping labels defaulted to the print sheet, so
// an iPad whose saved choice was lost — it lived in localStorage, per site —
// sat on "Looking for Printers…" once the printers moved to the Pi. The
// choice is gone; the old folia.packerPrintDest* keys are ignored.)

// ── burrito wrap flow preference (per device) ─────────────────────────────
//
// On: scanning a plant starts a wrap — the app prints that plant's label,
// the packer wraps + applies it, and scanning the fresh label completes the
// pack. Off: today's single-scan pack. Default ON — the wrap verify exists
// because wrong labels went onto burritos.

const WRAP_FLOW_KEY = 'folia.packerWrapFlow';

export function getWrapFlow() {
  try { return localStorage.getItem(WRAP_FLOW_KEY) !== 'off'; } catch { return true; }
}

export function saveWrapFlow(on) {
  try { localStorage.setItem(WRAP_FLOW_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}

// ── the printer station ───────────────────────────────────────────────────

export const STATION_OFFLINE = 'The printer station is offline — check that the Pi is on.';

// One print job to the station. Throws when the station is offline or the
// print fails, so each caller shows one toast. isCancelled lets the settings
// sheet stop the status poll when it closes mid-test.
async function sendToStation({ pdfBase64, role, media }, isCancelled) {
  if (!(await bridgeOnlineNow())) throw new Error(STATION_OFFLINE);
  return printPdfViaBridge({ pdfBase64, role, media }, isCancelled);
}

// 4×6 PDF → the station's shipping-label printer. `what` names the
// document in the toast.
async function printShippingPdf(bytes, showToast, what = 'label') {
  const res = await sendToStation({ pdfBase64: bytesToBase64(bytes), role: 'shipping', media: 'Custom.4x6in' });
  showToast?.(`Sent ${what} to ${res?.printer || 'the printer station'}`);
  return true;
}

// ── USDA / CA nursery-stock documents (4×6, same printer as the label) ────

// The "LIVE NURSERY STOCK · FRAGILE" sticker for the outside of the box and
// the 4×6 packing slip with the §6501(c) declaration for the inside — both
// built by labels/usdaDocs.js and printed on the shipping-label printer,
// exactly like the carrier label. The packer's box object (buyer /
// buyerAddress / items) is what the builders expect.
export async function printPackerUsdaSticker(box, showToast) {
  try {
    const { buildUsdaStickerPdf } = await import('../labels/usdaDocs.js');
    const pdf = await buildUsdaStickerPdf(box);
    return await printShippingPdf(new Uint8Array(pdf.output('arraybuffer')), showToast, 'USDA sticker');
  } catch (e) {
    showToast?.(e.message || 'Could not print the USDA sticker', 4500);
    return false;
  }
}

export async function printPackerUsdaSlip(box, trackingNumber, showToast) {
  try {
    const { buildUsdaSlipPdf } = await import('../labels/usdaDocs.js');
    const pdf = await buildUsdaSlipPdf(box, trackingNumber ? { trackingNumber } : null);
    return await printShippingPdf(new Uint8Array(pdf.output('arraybuffer')), showToast, 'USDA slip');
  } catch (e) {
    showToast?.(e.message || 'Could not print the USDA slip', 4500);
    return false;
  }
}

// Print the shipping label already imported/bought for a box. Resolves to true
// once the station has printed it.
export async function printBoxLabel(boxId, showToast) {
  try {
    const url = await api.getLabelUrl(boxId, 'label');
    // Fitted to the 4×6 sticker when the stored label doesn't fill its page.
    return await printShippingPdf(await labelBytesForPrint(url), showToast);
  } catch (e) {
    showToast?.(e.message || 'Could not print the label', 4500);
    return false;
  }
}

// ── order slip (Nigel's BoyGardening boxes) ────────────────────────────────

// The slip that goes inside one of Nigel's boxes, printed on the station's
// 80mm slip printer (role 'slip'). The stored original is a letter/A4 page —
// unreadable scaled onto a receipt roll — so this prints an 80mm receipt
// layout built from the box's order lines (nigelSlipPdf.js).
export async function printBoxSlip(box, showToast) {
  try {
    // Lazy: keeps jspdf out of the packer's initial chunk.
    const { buildNigelSlipPdf } = await import('../labels/nigelSlipPdf.js');
    const pdf = buildNigelSlipPdf(box);
    const res = await sendToStation({ pdfBase64: pdfToBase64(pdf), role: 'slip' });
    showToast?.(`Sent slip to ${res?.printer || 'the printer station'}`);
    return true;
  } catch (e) {
    showToast?.(e.message || 'Could not print the slip', 4500);
    return false;
  }
}

// ── box tag (2×1 B-XXXXXX barcode label) ───────────────────────────────────

// Print one box's 2"×1" tag — the same label the Shipping tab batch-prints
// (brand · carrier header, B-XXXXXX code, CODE128 barcode) — on the
// station's 2×1 printer (role 'label').
export async function printBoxTag(box, showToast) {
  try {
    // Lazy: keeps jspdf/jsbarcode out of the packer's initial chunk.
    const { buildBoxLabelPdf } = await import('../labels/boxLabelPdf.js');
    const pdf = buildBoxLabelPdf([box]);
    const res = await sendToStation({ pdfBase64: pdfToBase64(pdf), role: 'label', media: 'Custom.2x1in' });
    showToast?.(`Sent box tag to ${res?.printer || 'the printer station'}`);
    return true;
  } catch (e) {
    showToast?.(e.message || 'Could not print the box tag', 4500);
    return false;
  }
}

// ── plant labels (2×1) ─────────────────────────────────────────────────────

// Plants' own 2"×1" labels — the same label the live-sale flow prints (big
// lineup # + WK chip, name, SKU barcode). One plant for the burrito wrap
// step (the packer wraps it in paper, applies this fresh label, and
// scan-verifies it against the plant); a whole species line for the
// receiving pane. Printed without seller/sale context (see buildPdf's
// export note): seller line omitted, WK chip from soldAt.
//
// Chunked like LabelSheet's printChunked — the base64 PDF rides through the
// Vercel enqueue request, so a big batch can't go in one job. No success
// toast: the job can finish tens of seconds later, stomping whatever warning
// the (single-slot) toast is showing by then.
const LABELS_PER_JOB = 60;

export async function printItemLabels(items, showToast) {
  if (!items?.length) return true;
  try {
    if (!(await bridgeOnlineNow())) throw new Error(STATION_OFFLINE);
    // Lazy: keeps jspdf/qrcode out of the packer's initial chunk.
    const { buildItemLabelPdf } = await import('../labels/itemLabelPdf.js');
    for (let i = 0; i < items.length; i += LABELS_PER_JOB) {
      // The bench prints the number the box shows (prefer 'latest': the
      // lineup # or the For Sale code, whichever the plant was listed under last).
      const pdf = buildItemLabelPdf(items.slice(i, i + LABELS_PER_JOB), undefined, undefined, { prefer: 'latest' });
      await printPdfViaBridge({ pdfBase64: pdfToBase64(pdf), role: 'label', media: 'Custom.2x1in' });
    }
    return true;
  } catch (e) {
    showToast?.(e.message || 'Could not print the plant labels', 4500);
    return false;
  }
}

export async function printItemLabel(item, showToast) {
  return printItemLabels([item], showToast);
}

// ── test prints ────────────────────────────────────────────────────────────

// A 4×6 test page that goes through the exact same pipeline as a real label,
// so a good test print means real labels will come out right. The edge frame
// makes clipping / wrong media size obvious at a glance.
async function buildTestLabelPdf() {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'in', format: [4, 6], orientation: 'portrait' });
  pdf.setLineWidth(0.02);
  pdf.rect(0.08, 0.08, 3.84, 5.84);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.text('BAE-GIN PACKING', 2, 1.0, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(14);
  pdf.text('Printer test label', 2, 1.4, { align: 'center' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(44);
  pdf.text('4 × 6 in', 2, 3.1, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(12);
  pdf.text('Printed at the printer station', 2, 4.2, { align: 'center' });
  pdf.text(new Date().toLocaleString(), 2, 4.5, { align: 'center' });
  pdf.setFontSize(10);
  pdf.setTextColor(110);
  pdf.text('If the frame is cut off, check the printer’s paper size.', 2, 5.6, { align: 'center' });
  return pdf;
}

// A 2×1 test tag through the same pipeline as real box tags and plant
// labels. The edge frame makes clipping / wrong media size obvious; no
// barcode, so a stray test print can never be mistaken for (or scanned as)
// a real box tag.
async function buildTestTagPdf() {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'in', format: [2, 1], orientation: 'landscape' });
  pdf.setLineWidth(0.015);
  pdf.rect(0.05, 0.05, 1.9, 0.9);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('TEST LABEL · 2 × 1 in', 1, 0.35, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7);
  pdf.text('Printed at the printer station', 1, 0.55, { align: 'center' });
  pdf.text('If the frame is cut off, check the label size.', 1, 0.75, { align: 'center' });
  return pdf;
}

export async function printTestLabel(showToast, isCancelled) {
  try {
    const pdf = await buildTestLabelPdf();
    const res = await sendToStation({ pdfBase64: pdfToBase64(pdf), role: 'shipping', media: 'Custom.4x6in' }, isCancelled);
    if (res?.cancelled) return true;
    showToast?.(`Sent test label to ${res?.printer || 'the printer station'}`);
    return true;
  } catch (e) {
    showToast?.(e.message || 'Could not print the test label', 4500);
    return false;
  }
}

export async function printTestTag(showToast, isCancelled) {
  try {
    const pdf = await buildTestTagPdf();
    const res = await sendToStation({ pdfBase64: pdfToBase64(pdf), role: 'label', media: 'Custom.2x1in' }, isCancelled);
    if (res?.cancelled) return true;
    showToast?.(`Sent test label to ${res?.printer || 'the printer station'}`);
    return true;
  } catch (e) {
    showToast?.(e.message || 'Could not print the test label', 4500);
    return false;
  }
}
