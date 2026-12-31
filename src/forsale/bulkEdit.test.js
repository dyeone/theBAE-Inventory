import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftOf, readPrice, bulkChanges, isEdited, listingName } from './bulkEdit.js';

const plant = (over = {}) => ({ id: 'p1', sku: 'B-ANT-1', name: 'Anthurium Rose Belle', listingPrice: 75, staffNote: null, listingDetails: null, ...over });
const run = (items, drafts, opts) => bulkChanges(items, new Map(drafts), opts);

test('boxes start with what the plant has', () => {
  assert.deepEqual(draftOf(plant()), { price: '75', title: 'Anthurium Rose Belle', quantity: '1', note: '' });
  assert.deepEqual(draftOf(plant({ listingPrice: null, staffNote: 'top shelf', listingDetails: { title: 'Rose Belle (B)' } })),
    { price: '', title: 'Rose Belle (B)', quantity: '1', note: 'top shelf' });
  assert.equal(listingName(plant({ listingDetails: { title: '   ' } })), 'Anthurium Rose Belle');
});

test('prices: dollars, cents, junk', () => {
  assert.equal(readPrice('75'), 75);
  assert.equal(readPrice('$1,250.5'), 1250.5);
  assert.equal(readPrice('12.345'), 12.35);
  assert.equal(readPrice(' '), '');
  assert.ok(Number.isNaN(readPrice('0')));
  assert.ok(Number.isNaN(readPrice('-5')));
  assert.ok(Number.isNaN(readPrice('abc')));
});

test('untouched boxes save nothing', () => {
  const p = plant({ listingDetails: { title: 'Rose Belle', description: 'd' }, staffNote: 'n' });
  assert.deepEqual(run([p], [[p.id, draftOf(p)]]), { rows: [], errors: [] });
  assert.equal(isEdited(p, draftOf(p)), false);
});

test('only the changed fields go back', () => {
  const p = plant();
  const { rows } = run([p], [[p.id, { ...draftOf(p), price: '90' }]]);
  assert.deepEqual(rows, [{ id: 'p1', listingPrice: 90 }]);
});

test('a listing name keeps the rest of the listing details', () => {
  const p = plant({ listingDetails: { title: '', description: 'Mother plant', variations: [{ name: 'Size', value: 'L' }] } });
  const { rows } = run([p], [[p.id, { ...draftOf(p), title: '  Rose  Belle (B) ' }]]);
  assert.deepEqual(rows, [{ id: 'p1', listingDetails: { title: 'Rose Belle (B)', description: 'Mother plant', variations: [{ name: 'Size', value: 'L' }] } }]);
});

test('emptying the listing name goes back to the plant name', () => {
  const p = plant({ listingDetails: { title: 'Old title' } });
  assert.deepEqual(run([p], [[p.id, { ...draftOf(p), title: '' }]]).rows, [{ id: 'p1', listingDetails: { title: '' } }]);
  // Typing the plant's own name is the same thing.
  assert.deepEqual(run([p], [[p.id, { ...draftOf(p), title: 'Anthurium Rose Belle' }]]).rows, [{ id: 'p1', listingDetails: { title: '' } }]);
  // A plant with no listing name of its own: emptying the box changes nothing.
  const q = plant();
  assert.deepEqual(run([q], [[q.id, { ...draftOf(q), title: '' }]]).rows, []);
});

test('notes: set, clear, and not before migration 0055', () => {
  const p = plant({ staffNote: 'cracked pot' });
  assert.deepEqual(run([p], [[p.id, { ...draftOf(p), note: '' }]]).rows, [{ id: 'p1', staffNote: null }]);
  assert.deepEqual(run([p], [[p.id, { ...draftOf(p), note: ' repotted ' }]]).rows, [{ id: 'p1', staffNote: 'repotted' }]);
  assert.deepEqual(run([p], [[p.id, { ...draftOf(p), note: 'x' }]], { notesOn: false }).rows, []);
});

test('a price can be set on an unpriced plant, never emptied on a priced one', () => {
  const unpriced = plant({ id: 'p2', listingPrice: null });
  assert.deepEqual(run([unpriced], [[unpriced.id, draftOf(unpriced)]]), { rows: [], errors: [] });
  assert.deepEqual(run([unpriced], [[unpriced.id, { ...draftOf(unpriced), price: '40' }]]).rows, [{ id: 'p2', listingPrice: 40 }]);
  const p = plant();
  const r = run([p], [[p.id, { ...draftOf(p), price: '' }]]);
  assert.deepEqual(r.rows, []);
  assert.equal(r.errors[0].field, 'price');
  const bad = run([p], [[p.id, { ...draftOf(p), price: '0', note: 'x' }]]);
  assert.equal(bad.errors.length, 1);
  assert.equal(isEdited(p, { ...draftOf(p), price: '0' }), true);
});

test('many plants: only the edited ones, each with its own fields', () => {
  const a = plant({ id: 'a' });
  const b = plant({ id: 'b', listingPrice: null });
  const c = plant({ id: 'c', staffNote: 'n' });
  const { rows, errors } = run([a, b, c], [
    ['a', { ...draftOf(a), price: '60' }],
    ['b', { ...draftOf(b), price: '60', title: "Nigel's Rose Belle" }],
    ['c', draftOf(c)],
  ]);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows, [
    { id: 'a', listingPrice: 60 },
    { id: 'b', listingPrice: 60, listingDetails: { title: "Nigel's Rose Belle" } },
  ]);
});
