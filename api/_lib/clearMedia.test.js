import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';

// "Clear all photos & videos" on a plant (species-photos.js clear-media).
let db; let files; let fail; let beforeUpdate; let noVideoList;
const col = (k) => k.replaceAll('"', '');
class Query {
  constructor(t) { this.t = t; this.f = []; this.act = 'select'; }
  select(cols) { this.cols = cols; return this; }
  order() { return this; }
  eq(k, v) { this.f.push((r) => (Array.isArray(r[col(k)]) ? JSON.stringify(r[col(k)]) : r[col(k)]) === v); return this; }
  is(k, v) { this.f.push((r) => (r[col(k)] ?? null) === v); return this; }
  in(k, vs) { this.f.push((r) => vs.includes(r[col(k)])); return this; }
  update(p) { this.act = 'update'; this.p = p; return this; }
  delete() { this.act = 'delete'; return this; }
  maybeSingle() { this.one = true; return this; }
  then(ok, no) { return Promise.resolve().then(() => this.run()).then(ok, no); }
  run() {
    if (noVideoList && (/videoUrls/.test(this.cols || '') || this.p?.videoUrls !== undefined)) return { data: null, error: { code: '42703', message: 'videoUrls' } };
    if (fail?.(this)) return { data: null, error: { message: 'down' } };
    if (this.act === 'update') beforeUpdate?.(this.p);
    const hit = db[this.t].filter((r) => this.f.every((f) => f(r)));
    if (this.act === 'update') hit.forEach((r) => Object.assign(r, structuredClone(this.p)));
    if (this.act === 'delete') db[this.t] = db[this.t].filter((r) => !hit.includes(r));
    const out = structuredClone(hit);
    return { data: this.one ? out[0] || null : out, error: null };
  }
}
const url = (bucket, path) => `https://files/${bucket}/${path}`;
const mocks = [
  mock.module(new URL('./supabase.js', import.meta.url), { namedExports: {
    supabase: {
      from: (t) => new Query(t),
      storage: { from: (b) => ({
        getPublicUrl: (p) => ({ data: { publicUrl: url(b, p) } }),
        remove: async (paths) => { files = files.filter((f) => !paths.map((p) => `${b}/${p}`).includes(f)); return { error: null }; },
      }) },
    },
    requireBrand: async () => ({ user: { displayName: 'Ann' }, brandId: 'bae' }), brandIdFromReq: () => 'bae', newId: () => 'n',
  } }),
  mock.module(new URL('./respond.js', import.meta.url), { namedExports: { wrap: (h) => h, methodNotAllowed: () => {} } }),
];
const { default: handler } = await import('../species-photos.js');
after(() => mocks.forEach((m) => m.restore()));

const clear = async (itemId) => {
  let out;
  await handler({ method: 'POST', body: { action: 'clear-media', target: 'item', itemId } }, { status: () => ({ json: (b) => { out = b; } }) });
  return out;
};
const V = (id, n) => url('plant-videos', `items/${id}/${n}.mp4`);
const P = (id, n) => url('plant-photos', `items/${id}/${n}.jpg`);
const plant = (id, brandId = 'bae') => ({ id, brandId, name: id, listingPrice: 40, imageUrl: P(id, 'a'), photoUrls: [P(id, 'a'), P(id, 'b')], videoUrl: V(id, 'v'), videoUrls: [V(id, 'v'), V(id, 'w')] });
const photo = (item, n, sortOrder, brandId = 'bae') => ({ id: `${item}-${n}`, itemId: item, brandId, storagePath: `items/${item}/${n}.jpg`, sortOrder });
const filesOf = (id) => files.filter((f) => f.includes(`/items/${id}/`));
beforeEach(() => {
  fail = beforeUpdate = null; noVideoList = false;
  db = { inventory_items: [plant('1'), plant('2'), plant('9', 'other')], item_photos: ['1', '2'].flatMap((i) => [photo(i, 'a', 0), photo(i, 'b', 1)]).concat(photo('9', 'a', 0, 'other')) };
  files = ['1', '2', '9'].flatMap((i) => [`plant-photos/items/${i}/a.jpg`, `plant-photos/items/${i}/b.jpg`, `plant-videos/items/${i}/v.mp4`, `plant-videos/items/${i}/w.mp4`]);
});

test('every photo and video of the plant goes, and nothing else', async () => {
  const before = structuredClone(db.inventory_items[1]);
  const r = await clear('1');
  assert.deepEqual(r, { ok: true, itemImageUrl: null, photoUrls: [], videoUrl: null, videoUrls: [] });
  const [one, two] = db.inventory_items;
  assert.deepEqual([one.imageUrl, one.photoUrls, one.videoUrl, one.videoUrls], [null, [], null, null]);
  assert.deepEqual([one.name, one.listingPrice], ['1', 40]);
  assert.deepEqual(two, before);
  assert.deepEqual(db.item_photos.map((p) => p.id), ['2-a', '2-b', '9-a']);
  assert.deepEqual([filesOf('1').length, filesOf('2').length, filesOf('9').length], [0, 4, 4]);
  // Twice, or on a plant with nothing: fine.
  assert.equal((await clear('1')).ok, true);
});

test('a pasted photo link and a video from elsewhere go too', async () => {
  Object.assign(db.inventory_items[0], { imageUrl: 'https://elsewhere/x.jpg', videoUrl: 'https://elsewhere/x.mp4', videoUrls: null });
  await clear('1');
  assert.deepEqual([db.inventory_items[0].imageUrl, db.inventory_items[0].videoUrl], [null, null]);
});

test('a video another phone is still uploading is left alone', async () => {
  files.push('plant-videos/items/1/uploading.mp4');
  await clear('1');
  assert.deepEqual(filesOf('1'), ['plant-videos/items/1/uploading.mp4']);
});

test('one that lands while clearing is cleared with its file', async () => {
  files.push('plant-videos/items/1/late.mp4');
  let once = true;
  beforeUpdate = () => { if (once) { once = false; db.inventory_items[0].videoUrls.push(V('1', 'late')); } };
  await clear('1');
  assert.equal(db.inventory_items[0].videoUrls, null);
  assert.deepEqual(filesOf('1'), []);
});

test('no files go while the plant still points at them', async () => {
  fail = (q) => q.act === 'delete';
  await assert.rejects(clear('1'), { status: 500 });
  assert.equal(files.filter((f) => f.startsWith('plant-photos/items/1/')).length, 2);
  assert.equal(db.inventory_items[0].photoUrls.length, 2);
});

test('works before several videos per plant (0055), and only on this brand', async () => {
  noVideoList = true;
  const r = await clear('1');
  assert.equal(r.videoUrl, null);
  assert.equal(db.inventory_items[0].videoUrl, null);
  assert.equal('videoUrls' in r, false);
  noVideoList = false;
  await assert.rejects(clear('9'), { status: 404 });
  await assert.rejects(clear(undefined), { status: 400 });
  assert.equal(filesOf('9').length, 4);
});
