import assert from 'node:assert/strict';
import { test, mock, beforeEach } from 'node:test';
import { Buffer } from 'node:buffer';

// "Print a label file" with the network mocked: which part of a page is the
// label, whether the station is there, and what happens label by label.
// (Cutting and drawing need a browser's canvas and aren't covered here.)

const jobs = [];
let settings = {};
let bridgeOnline = true;

mock.module('../api.js', {
  namedExports: {
    api: {
      getSettings: async (id) => {
        if (settings[id] instanceof Error) throw settings[id];
        return { id, data: settings[id] || {} };
      },
    },
  },
});
mock.module('../labels/useBridgePrint.js', {
  namedExports: {
    MAX_PDF_BASE64: 3_000_000,
    bridgeOnlineNow: async () => bridgeOnline,
    printPdfViaBridge: async (payload) => { jobs.push(payload); return { printer: 'Shipping_label' }; },
    bytesToBase64: (bytes) => Buffer.from(bytes).toString('base64'),
  },
});
mock.module('./pdfjsLoader.js', { namedExports: { getPdfjs: async () => { throw new Error('no browser'); } } });

const { labelScore, pickPart, partRect, isSliced, partName, labelPrinterReady, sendLabels } = await import('./labelFile.js');
const { placement } = await import('./labelFit.js');

const IN = 72;
const size = (w, h) => ({ w: w * IN, h: h * IN });

beforeEach(() => {
  jobs.length = 0;
  settings = {};
  bridgeOnline = true;
});

test('a 4×6 label scores best, either way up', () => {
  assert.equal(labelScore(4 * IN, 6 * IN), 0);
  assert.equal(labelScore(6 * IN, 4 * IN), 0);
  assert.ok(labelScore(7.5 * IN, 10 * IN) > 0.4, 'a full letter page is not a label');
  assert.ok(labelScore(7.5 * IN, 2 * IN) > 0.4, 'a block of instructions is not a label');
  assert.equal(labelScore(0, 100), Infinity);
});

test('a label alone on a bigger page prints the whole page’s artwork', () => {
  // Palmstreet's A4: one upright label in the middle, across both halves.
  assert.equal(pickPart({ whole: size(3.9, 5.9), first: size(3.9, 2.9), second: size(3.9, 2.9) }), 'whole');
});

test('a label on one half of a letter page prints that half', () => {
  const label = size(5.9, 3.9);
  const text = size(7.4, 2.2);
  assert.equal(pickPart({ whole: size(7.4, 9.8), first: label, second: text }), 'first');
  assert.equal(pickPart({ whole: size(7.4, 9.8), first: text, second: label }), 'second');
  // Two labels on one sheet: the first one.
  assert.equal(pickPart({ whole: size(6, 9.8), first: label, second: label }), 'first');
});

test('a label lying across the middle is never cut in two', () => {
  // A UPS picture: the label's halves each look label-shaped on their own.
  const half = { ...size(4.5, 6.2), sliced: true };
  assert.equal(pickPart({ whole: size(9.3, 6.2), first: half, second: half }), 'whole');
  // Page 900 tall: artwork down to the cut (row 449) is sliced, 3 rows short isn't.
  assert.equal(isSliced({ x0: 10, y0: 10, x1: 600, y1: 449 }, 'first', 695, 900), true);
  assert.equal(isSliced({ x0: 10, y0: 10, x1: 600, y1: 446 }, 'first', 695, 900), false);
  assert.equal(isSliced({ x0: 450, y0: 10, x1: 800, y1: 600 }, 'second', 900, 695), true);
  assert.equal(isSliced({ x0: 10, y0: 10, x1: 600, y1: 890 }, 'whole', 695, 900), false);
});

test('nothing label-shaped, or a blank page: the whole page', () => {
  assert.equal(pickPart({ whole: size(7.5, 10), first: size(7.5, 1), second: size(7.5, 1.2) }), 'whole');
  assert.equal(pickPart({ whole: null, first: null, second: null }), 'whole');
});

test('halves split the long side and cover the page', () => {
  assert.deepEqual(partRect('first', 850, 1101), { x: 0, y: 0, w: 850, h: 551 });
  assert.deepEqual(partRect('second', 850, 1101), { x: 0, y: 551, w: 850, h: 550 });
  assert.deepEqual(partRect('second', 1100, 850), { x: 550, y: 0, w: 550, h: 850 });
  assert.equal(partName('second', false), 'Bottom half');
  assert.equal(partName('second', true), 'Right half');
});

test('a label on its side fills a 6×4 page; upright labels are placed as before', () => {
  assert.deepEqual(placement({ left: 10, bottom: 10, right: 442, top: 298 }, true), { x: 0, y: 0, xScale: 1, yScale: 1 });
  assert.deepEqual(placement({ left: 10, bottom: 10, right: 298, top: 442 }), { x: 0, y: 0, xScale: 1, yScale: 1 });
});

test('labels only at the station: ready means the station itself checked in', async () => {
  settings = { print_routing: { stationOnly: true }, print_station: { lastSeen: new Date(Date.now() - 20_000).toISOString() } };
  bridgeOnline = false;
  assert.equal(await labelPrinterReady(), true);
  // The Mac that drives the phone is on, the Pi is off.
  settings.print_station = { lastSeen: new Date(Date.now() - 10 * 60_000).toISOString() };
  bridgeOnline = true;
  assert.equal(await labelPrinterReady(), false);
});

test('without that switch, or when it can’t be read, any bridge counts', async () => {
  assert.equal(await labelPrinterReady(), true);
  settings = { print_routing: new Error('offline'), print_station: new Error('offline') };
  assert.equal(await labelPrinterReady(), true);
  bridgeOnline = false;
  assert.equal(await labelPrinterReady(), false);
});

const label = (id) => ({ id, bytes: new TextEncoder().encode(`%PDF-${id}`) });

test('labels print in order on the 4×6 printer', async () => {
  const states = [];
  const res = await sendLabels([label('a'), label('b')], (id, state) => states.push(`${id} ${state}`));
  assert.deepEqual(res, { sent: 2, stopped: false });
  assert.deepEqual(states, ['a sending', 'a sent', 'b sending', 'b sent']);
  assert.deepEqual(jobs.map((j) => [j.role, j.media, Buffer.from(j.pdfBase64, 'base64').toString()]),
    [['shipping', 'Custom.4x6in', '%PDF-a'], ['shipping', 'Custom.4x6in', '%PDF-b']]);
});

test('a failed label stops the rest; a slow station is "waiting", not failed', async () => {
  const run = async (error) => {
    const states = [];
    const res = await sendLabels([label('a'), label('b'), label('c')], (id, state, message) => states.push([id, state, message]),
      async (bytes) => { if (new TextDecoder().decode(bytes).endsWith('b')) throw error; });
    assert.deepEqual(res, { sent: 1, stopped: true });
    assert.ok(!states.some(([id]) => id === 'c'), 'nothing after the stop is sent');
    return states.at(-1);
  };
  const [, failed, why] = await run(new Error('out of paper'));
  assert.equal(failed, 'failed');
  assert.match(why, /out of paper/);
  const [, waiting, wait] = await run(Object.assign(new Error('timed out'), { code: 'PRINT_TIMEOUT' }));
  assert.equal(waiting, 'waiting');
  assert.match(wait, /still in line/);
});
