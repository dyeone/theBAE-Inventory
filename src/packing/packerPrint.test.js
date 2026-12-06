import assert from 'node:assert/strict';
import { test, mock, beforeEach } from 'node:test';
import { Buffer } from 'node:buffer';

// packerPrint.js with the network mocked: what each packer print sends to
// the printer station. No choice per iPad any more — every kind of label
// goes to the station, on the printer for its size.

const jobs = [];
let online = true;
let labelUrlCalls = [];

mock.module('../api.js', {
  namedExports: {
    api: { getLabelUrl: async (id, kind) => { labelUrlCalls.push([id, kind]); return `https://storage.test/${id}.pdf`; } },
  },
});
mock.module('../labels/useBridgePrint.js', {
  namedExports: {
    bridgeOnlineNow: async () => online,
    printPdfViaBridge: async (payload) => { jobs.push(payload); return { printer: { shipping: 'Shipping_label', label: 'Box_labels' }[payload.role] || 'Slip' }; },
    bytesToBase64: (bytes) => Buffer.from(bytes).toString('base64'),
    pdfToBase64: (pdf) => pdf.output('datauristring').split(',')[1],
  },
});
mock.module('./labelPdf.js', {
  namedExports: { labelBytesForPrint: async () => new TextEncoder().encode('%PDF-1.4 stored label') },
});

const {
  printBoxLabel, printTestLabel, printTestTag, printItemLabels, STATION_OFFLINE,
} = await import('./packerPrint.js');

const toasts = [];
const showToast = (msg) => toasts.push(msg);

beforeEach(() => {
  jobs.length = 0;
  toasts.length = 0;
  labelUrlCalls = [];
  online = true;
});

test("a box's shipping label prints on the station's 4×6 printer", async () => {
  assert.equal(await printBoxLabel('box-1', showToast), true);
  assert.deepEqual(labelUrlCalls, [['box-1', 'label']]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].role, 'shipping');
  assert.equal(jobs[0].media, 'Custom.4x6in');
  assert.equal(Buffer.from(jobs[0].pdfBase64, 'base64').toString(), '%PDF-1.4 stored label');
  assert.deepEqual(toasts, ['Sent label to Shipping_label']);
});

test('test prints go to the station: 4×6 on the shipping printer, 2×1 on the small-label printer', async () => {
  assert.equal(await printTestLabel(showToast), true);
  assert.equal(await printTestTag(showToast), true);
  assert.deepEqual(jobs.map((j) => [j.role, j.media]), [['shipping', 'Custom.4x6in'], ['label', 'Custom.2x1in']]);
  for (const j of jobs) assert.match(Buffer.from(j.pdfBase64, 'base64').toString('latin1'), /^%PDF-/);
});

test('station offline: nothing is sent and the packer is told the station is off', async () => {
  online = false;
  assert.equal(await printBoxLabel('box-1', showToast), false);
  assert.equal(await printTestTag(showToast), false);
  assert.equal(await printItemLabels([{ id: 'i1', sku: 'G-ANT-1' }], showToast), false);
  assert.equal(jobs.length, 0);
  assert.deepEqual(toasts, [STATION_OFFLINE, STATION_OFFLINE, STATION_OFFLINE]);
});

test('nothing to print is a no-op', async () => {
  assert.equal(await printItemLabels([], showToast), true);
  assert.equal(jobs.length, 0);
  assert.deepEqual(toasts, []);
});
