import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEBSITE_TABS, websiteTab, websiteTabOf, websiteTabCounts, websiteTabSummary } from './websiteTabs.js';

const sellers = new Map([
  ['s1', { id: 's1', name: 'Sunny spot', code: 'SUN' }],
  ['s2', { id: 's2', name: 'Aina', code: 'AN' }],
]);

test('the four tabs, in the order asked for', () => {
  assert.deepEqual(WEBSITE_TABS.map((t) => t.label), ['Equator', 'Florain', 'Sunny Spot', 'Other species']);
  assert.equal(websiteTab('florain').label, 'Florain');
  assert.equal(websiteTab('all'), null);
});

test('plants sort themselves by supplier or seller', () => {
  assert.equal(websiteTabOf({ source: 'Florain' }, sellers), 'florain');
  assert.equal(websiteTabOf({ source: 'Florian' }, sellers), 'florain');   // the other spelling on its orders
  assert.equal(websiteTabOf({ sellerId: 's1' }, sellers), 'sunnyspot');
  assert.equal(websiteTabOf({ source: 'Equator nursery' }, sellers), 'equator');
  assert.equal(websiteTabOf({ source: 'Brighten TC' }, sellers), 'other');
  assert.equal(websiteTabOf({ sellerId: 's2', source: null }, sellers), 'other');
  assert.equal(websiteTabOf({}, undefined), 'other');
});

test('a name that only sounds like a supplier does not sort a plant', () => {
  const aina = { sellerId: 's2', name: 'Aina\'s plant', listingDetails: { title: 'Drogon x Hucci by Wondrousfloraina' } };
  assert.equal(websiteTabOf(aina, sellers), 'other');
});

test('a tab picked by hand wins; one that does not exist is ignored', () => {
  assert.equal(websiteTabOf({ source: 'Florain', listingDetails: { websiteTab: 'equator' } }, sellers), 'equator');
  assert.equal(websiteTabOf({ source: 'Florain', listingDetails: { websiteTab: 'other' } }, sellers), 'other');
  assert.equal(websiteTabOf({ source: 'Florain', listingDetails: { websiteTab: 'gone' } }, sellers), 'florain');
});

test('counts and the summary line', () => {
  const items = [{ source: 'Florain' }, { source: 'Florian' }, { sellerId: 's1' }, {}, {}, {}];
  assert.deepEqual([...websiteTabCounts(items, sellers)], [['equator', 0], ['florain', 2], ['sunnyspot', 1], ['other', 3]]);
  assert.equal(websiteTabSummary(items, sellers), 'Florain 2 · Sunny Spot 1 · Other species 3');
  assert.equal(websiteTabSummary([], sellers), '');
});
