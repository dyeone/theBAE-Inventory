import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANTHURIUM_TABS, PLANT_TABS, anthuriumSummary, isAnthurium, brandOf, isInTab, plantTabOf, speciesOf, websiteTab, websiteTabCounts, websiteTabOf, websiteTabSummary,
} from './websiteTabs.js';

const sellers = new Map([
  ['s1', { id: 's1', name: 'Sunny spot', code: 'SUN' }],
  ['s2', { id: 's2', name: 'Aina', code: 'AN' }],
  ['s3', { id: 's3', name: 'Nigel Con' }],
  ['s4', { id: 's4', name: 'Nigel' }],
]);
const ant = (over = {}) => ({ variety: 'Anthurium', ...over });
const at = (item) => websiteTabOf(item, sellers).label;

test('the tabs, in the order asked for', () => {
  assert.deepEqual(PLANT_TABS.map((t) => t.label), ['Anthurium', 'Begonia', 'Philodendron', 'Monstera', 'Alocasia', 'Other plants']);
  assert.deepEqual(ANTHURIUM_TABS.map((t) => t.label), ['Equator', 'Florain', 'Sunny Spot', 'BoyGardening', 'Others']);
});

test('the type of plant decides the top tab; one without a tab is in Other plants', () => {
  for (const [variety, tab] of [['Anthurium', 'anthurium'], ['Begonia', 'begonia'], ['Philodendron', 'philodendron'], ['Monstera', 'monstera'],
    [' monstera ', 'monstera'], ['Alocasia', 'alocasia'], ['Hoya', 'rest'], ['', 'rest'], [null, 'rest']]) assert.equal(plantTabOf({ variety }), tab, String(variety));
  assert.equal(plantTabOf(undefined), 'rest');
  assert.equal(isAnthurium(ant()), true);
  assert.equal(isAnthurium({ variety: 'Alocasia', name: 'Anthurium look-alike' }), false);
});

test('anthuriums sort themselves by supplier or seller', () => {
  assert.equal(at(ant({ source: 'Florain' })), 'Anthurium › Florain');
  assert.equal(at(ant({ source: 'Florian' })), 'Anthurium › Florain');   // the other spelling on its orders
  assert.equal(at(ant({ sellerId: 's1' })), 'Anthurium › Sunny Spot');
  assert.equal(at(ant({ source: 'Equator nursery' })), 'Anthurium › Equator');
  assert.equal(at(ant({ source: 'Boy Gardening' })), 'Anthurium › BoyGardening');
  assert.equal(at(ant({ sellerId: 's3' })), 'Anthurium › BoyGardening');
  assert.equal(at(ant({ sellerId: 's3', listingDetails: { websiteTab: 'other' } })), 'Anthurium › Others');
  assert.equal(at(ant({ sellerId: 's4' })), 'Anthurium › Others');   // a different seller
  assert.equal(at(ant({ source: 'Brighten TC' })), 'Anthurium › Others');
  assert.equal(at(ant({ sellerId: 's2', source: null })), 'Anthurium › Others');
  assert.equal(websiteTabOf(ant(), undefined).label, 'Anthurium › Others');
});

test('only anthuriums have tabs under theirs', () => {
  assert.deepEqual(websiteTabOf({ variety: 'Begonia', source: 'Florain', listingDetails: { websiteTab: 'equator' } }, sellers), { plant: 'begonia', sub: null, label: 'Begonia' });
  assert.equal(websiteTab('begonia', 'equator').label, 'Begonia');
  assert.equal(websiteTab('anthurium', 'all').label, 'Anthurium');
  assert.equal(websiteTab('all'), null);
});

test('a name that only sounds like a supplier does not sort a plant', () => {
  assert.equal(at(ant({ sellerId: 's2', name: 'Aina\'s plant', listingDetails: { title: 'Drogon x Hucci by Wondrousfloraina' } })), 'Anthurium › Others');
});

test('a tab picked by hand wins; one that does not exist is ignored', () => {
  assert.equal(at(ant({ source: 'Florain', listingDetails: { websiteTab: 'equator' } })), 'Anthurium › Equator');
  assert.equal(at(ant({ source: 'Florain', listingDetails: { websiteTab: 'other' } })), 'Anthurium › Others');
  assert.equal(at(ant({ source: 'Florain', listingDetails: { websiteTab: 'gone' } })), 'Anthurium › Florain');
});

const mixed = [ant({ source: 'Florain' }), ant({ source: 'Florian' }), ant({ sellerId: 's1' }), ant(), { variety: 'Begonia' }, { variety: 'Monstera' }, { variety: 'Monstera' }, { variety: 'Hoya' }];

test('what shows in each tab: Anthurium has all of its own, and every plant is in one place', () => {
  const shown = (...tab) => mixed.filter((i) => isInTab(i, websiteTab(...tab), sellers)).length;
  assert.equal(shown('all'), 8);
  assert.equal(shown('anthurium'), 4);
  assert.deepEqual(ANTHURIUM_TABS.map((t) => shown('anthurium', t.id)), [0, 2, 1, 0, 1]);
  assert.deepEqual(PLANT_TABS.map((t) => shown(t.id)), [4, 1, 0, 2, 0, 1]);
  const n = websiteTabCounts(mixed, sellers);
  for (const t of PLANT_TABS) assert.equal(n.get(t.id), shown(t.id), t.id);
  for (const t of ANTHURIUM_TABS) assert.equal(n.get(t.id), shown('anthurium', t.id), t.id);
});

test('the summary lines', () => {
  assert.equal(websiteTabSummary(mixed, sellers), 'Anthurium › Florain 2, Sunny Spot 1, Others 1 · Begonia 1 · Monstera 2 · Other plants 1');
  assert.equal(websiteTabSummary([{ variety: 'Begonia' }], sellers), 'Begonia 1');
  assert.equal(anthuriumSummary(mixed, sellers), 'Florain 2 · Sunny Spot 1 · Others 1');
  assert.equal(websiteTabSummary([], sellers), '');
});

test('species is the type of plant; brand is the group, theBAE for Others', () => {
  const both = (i) => [speciesOf(i), brandOf(i, sellers)];
  assert.deepEqual(both(ant({ listingDetails: { websiteTab: 'equator' } })), ['Anthurium', 'Equator']);
  assert.deepEqual(both(ant({ source: 'Florian' })), ['Anthurium', 'Florain']);
  assert.deepEqual(both(ant({ sellerId: 's1' })), ['Anthurium', 'Sunnyspot']);
  assert.deepEqual(both(ant({ listingDetails: { websiteTab: 'boygardening' } })), ['Anthurium', 'BoyGardening']);
  assert.deepEqual(both(ant()), ['Anthurium', 'theBAE']);
  assert.deepEqual(both(ant({ source: 'Florain', listingDetails: { websiteTab: 'other' } })), ['Anthurium', 'theBAE']);
  assert.deepEqual(both({ variety: 'Begonia' }), ['Begonia', 'theBAE']);
  assert.deepEqual(both({ variety: 'Alocasia', source: 'Florain' }), ['Alocasia', 'Florain']);
  assert.deepEqual(both({ variety: 'Hoya' }), ['Hoya', 'theBAE']);
  assert.deepEqual(both({ variety: '' }), ['', 'theBAE']);
});
