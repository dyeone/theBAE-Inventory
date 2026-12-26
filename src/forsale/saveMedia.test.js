import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canShareFiles, fetchMedia, isIOS, mediaList, shareFiles } from './saveMedia.js';

const item = { saleCode: 'C59', photoUrls: ['https://f/a.jpg', 'https://f/b.PNG?x=1'], videoUrls: ['https://f/v.mov', 'https://f/w'] };
const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)', share: async () => {}, canShare: () => true };

test('files are named after the plant, photos first', () => {
  assert.deepEqual(mediaList(item).map((m) => [m.name, m.type]), [
    ['C59-1.jpg', 'image/jpeg'], ['C59-2.png', 'image/png'], ['C59-video-1.mov', 'video/quicktime'], ['C59-video-2.mp4', 'video/mp4'],
  ]);
  assert.equal(mediaList({ sku: 'B/ANT 1', photoUrls: ['https://f/a.jpg'] })[0].name, 'B-ANT-1-1.jpg');
  assert.deepEqual(mediaList({ sku: 'x' }), []);
});

test('one that cannot be fetched does not lose the others', async () => {
  const steps = [];
  const get = async (url) => {
    if (url.includes('b.PNG')) throw new TypeError('offline');
    return { ok: !url.endsWith('.mov'), status: 404, blob: async () => new Blob([url]) };
  };
  const { files, failed } = await fetchMedia(mediaList(item), { get, onProgress: (n) => steps.push(n) });
  assert.deepEqual(files.map((f) => [f.name, f.type]), [['C59-1.jpg', 'image/jpeg'], ['C59-video-2.mp4', 'video/mp4']]);
  assert.equal(await files[0].text(), 'https://f/a.jpg');
  assert.equal(failed, 2);
  assert.deepEqual(steps, [1, 2, 3, 4]);
});

test('leaving the plant stops the fetching', async () => {
  const c = new AbortController();
  let n = 0;
  const get = async () => { n += 1; c.abort(); throw new Error('aborted'); };
  await assert.rejects(fetchMedia(mediaList(item), { get, signal: c.signal }));
  assert.equal(n, 1);
});

test('only iPhones and iPads go through the share sheet', () => {
  assert.equal(canShareFiles([], iphone), true);
  assert.equal(canShareFiles([], { ...iphone, canShare: () => false }), false);
  assert.equal(canShareFiles([], { userAgent: 'iPhone' }), false);
  assert.equal(canShareFiles([], { ...iphone, userAgent: 'Linux; Android 16' }), false);
  assert.equal(isIOS({ userAgent: 'Macintosh', maxTouchPoints: 5 }), true);
  assert.equal(isIOS({ userAgent: 'Macintosh', maxTouchPoints: 0 }), false);
});

test('a dismissed sheet and a stale tap are not errors', async () => {
  const fails = (name) => ({ share: async () => { const e = new Error(name); e.name = name; throw e; } });
  assert.equal(await shareFiles([], iphone), 'done');
  assert.equal(await shareFiles([], fails('AbortError')), 'closed');
  assert.equal(await shareFiles([], fails('NotAllowedError')), 'tap');
  await assert.rejects(shareFiles([], fails('DataError')));
});
