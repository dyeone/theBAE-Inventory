// The merch form: colors × sizes, and what happens to the stock typed so far
// when one is added or taken away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addOption, formOf, formProblem, formStock, forSaving, removeOption, renameOption, sameForm, setStock, stockText } from './merch.js';

const sent = (f) => forSaving(f).sizes.map((s) => [s.color, s.label, s.stock, s.id, s.seen]);
const named = () => ({ ...formOf(null), name: 'Shirt' });

test('one stock number, then colors, then sizes', () => {
  let f = setStock(named(), null, null, '9');
  assert.deepEqual(sent(f), [['', '', 9, null, 0]]);
  f = addOption(f, 'colors', 'White');      // takes over what was typed
  f = addOption(f, 'colors', 'Black');
  assert.deepEqual(sent(f), [['White', '', 9, null, 0], ['Black', '', 0, null, 0]]);
  f = addOption(f, 'sizes', 'S');
  f = addOption(f, 'sizes', 'M');
  f = setStock(f, f.colors[1], f.sizes[1], '4');
  assert.deepEqual(sent(f), [['White', 'S', 9, null, 0], ['White', 'M', 0, null, 0], ['Black', 'S', 0, null, 0], ['Black', 'M', 4, null, 0]]);
  assert.deepEqual([formStock(f), formProblem(f)], [13, null]);
});

const saved = { name: 'Shirt', brand: 'theBAE', price: 35, description: '', photos: [], sizes: [
  { id: 'a', color: 'White', label: 'S', stock: 1 }, { id: 'b', color: 'White', label: 'M', stock: 2 },
  { id: 'c', color: 'Black', label: 'S', stock: 3 }, { id: 'd', color: 'Black', label: 'M', stock: 4 },
] };

test('a saved one opens as it was, and keeps which is which', () => {
  const f = formOf(saved);
  assert.deepEqual(sent(f), [['White', 'S', 1, 'a', 1], ['White', 'M', 2, 'b', 2], ['Black', 'S', 3, 'c', 3], ['Black', 'M', 4, 'd', 4]]);
  assert.ok(sameForm(f, formOf(saved)));
  const [white, black] = f.colors;
  assert.deepEqual(sent(renameOption(f, 'colors', white, 'Cream'))[0], ['Cream', 'S', 1, 'a', 1]);
  const one = removeOption(f, 'colors', white);
  assert.deepEqual(sent(one), [['Black', 'S', 3, 'c', 3], ['Black', 'M', 4, 'd', 4]]);
  assert.deepEqual(sent(removeOption(one, 'colors', black)), [['', 'S', 3, 'c', 3], ['', 'M', 4, 'd', 4]]);
  assert.equal(stockText(saved), '10 in stock · White 3, Black 7');
});

test('names and numbers are checked', () => {
  let f = addOption(named(), 'colors', '');
  assert.equal(formProblem(f), 'Every color needs a name');
  f = addOption(renameOption(f, 'colors', f.colors[0], 'White'), 'colors', 'white');
  assert.equal(formProblem(f), 'Two colors have the same name');
  assert.equal(formProblem(setStock(named(), null, null, 'x')), 'Stock has to be a whole number');
});
