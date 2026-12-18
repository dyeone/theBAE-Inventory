import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmation, confirmRow } from './confirm.js';
import { draftOf, bulkChanges } from './bulkEdit.js';

const open = new Set(['purge1', 'live1']);
const at = '2026-12-18T20:00:00.000Z';
const plant = (over = {}) => ({ id: 'p1', name: 'Red Queen F3', listingPrice: 300, listingDetails: {}, saleId: 'purge1', saleCode: 'B2', ...over });
const confirm = (item, typed = {}) => {
  const d = draftOf(item);
  return confirmRow(item, { title: d.title, price: d.price, ...typed }, { openSaleIds: open, by: 'Nigel', at });
};
const confirmed = (item, typed) => ({ ...item, ...confirm(item, typed).row });

test('confirming as is saves only the mark', () => {
  const { row } = confirm(plant());
  assert.deepEqual(Object.keys(row).sort(), ['id', 'listingDetails']);
  assert.deepEqual(row.listingDetails.confirmed, { by: 'Nigel', at, name: 'Red Queen F3', price: 300, saleId: 'purge1', code: 'B2' });
  assert.equal(confirmation(plant(), open), null);
  assert.equal(confirmation(confirmed(plant()), open).by, 'Nigel');
});

test('a new name and price are saved with it, the other listing details kept', () => {
  const { row } = confirm(plant({ listingDetails: { description: 'dark', shipping: 'x' } }), { title: ' Red  Queen F4 ', price: '$325.50' });
  assert.equal(row.listingPrice, 325.5);
  assert.equal(row.listingDetails.title, 'Red Queen F4');
  assert.equal(row.listingDetails.description, 'dark');
  assert.equal(row.listingDetails.shipping, 'x');
  assert.equal(row.listingDetails.confirmed.name, 'Red Queen F4');
  assert.equal(row.listingDetails.confirmed.price, 325.5);
});

test('needs a name and a price', () => {
  assert.match(confirm(plant(), { title: '  ' }).error, /name/);
  assert.match(confirm(plant({ listingPrice: null })).error, /price/);
  assert.match(confirm(plant(), { price: '' }).error, /price/);
  assert.match(confirm(plant(), { price: 'abc' }).error, /price/);
  assert.equal(confirm(plant({ listingPrice: null }), { price: '80' }).row.listingPrice, 80);
});

test('any later change puts the plant back on the list', () => {
  const p = confirmed(plant());
  assert.ok(confirmation({ ...p, listingPrice: '300.00' }, open));   // the database's spelling
  assert.equal(confirmation({ ...p, listingPrice: 250 }, open), null);
  assert.equal(confirmation({ ...p, saleId: 'live1' }, open), null);
  assert.equal(confirmation({ ...p, saleId: null }, open), null);
  assert.equal(confirmation({ ...p, saleCode: 'C1' }, open), null);
  assert.equal(confirmation(p, new Set(['live1'])), null);   // its event is over
  const renamed = bulkChanges([p], new Map([[p.id, { ...draftOf(p), title: 'Other' }]])).rows[0];
  assert.equal(confirmation({ ...p, ...renamed }, open), null);
});

test('a bulk edit that only changes the note keeps the mark', () => {
  const p = confirmed(plant());
  const row = bulkChanges([p], new Map([[p.id, { ...draftOf(p), note: 'top shelf' }]])).rows[0];
  assert.ok(confirmation({ ...p, ...row }, open));
});

test('no event can be confirmed too, and an event that is over counts as none', () => {
  assert.equal(confirm(plant({ saleId: null })).row.listingDetails.confirmed.saleId, null);
  const old = confirmed(plant({ saleId: 'gone' }));
  assert.equal(old.listingDetails.confirmed.saleId, null);
  assert.ok(confirmation(old, open));
});
