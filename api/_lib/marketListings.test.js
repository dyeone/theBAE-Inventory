import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMarketListings, MARKET_MAX_LISTINGS } from './marketListings.js';

test('cleanMarketListings keeps good rows, rounds prices, drops bad ones', () => {
  const out = cleanMarketListings([
    ['Alocasia Venom', 'alocasia-venom-tissue-culture', 4.404, 5.05, 1],
    ['  Alocasia Loco  ', 'alocasia-loco', '2.10', '3.6', 0],
    ['No handle', '', 1, 2, 1],
    ['Bad handle', '../etc', 1, 2, 1],
    ['Free', 'free', 0, 0, 1],
    ['Backwards', 'backwards', 5, 2, 1],
    ['Huge', 'huge', 1, 1e9, 1],
    'not a row',
    ['Short', 'short', 1],
  ]);
  assert.deepEqual(out, [
    ['Alocasia Venom', 'alocasia-venom-tissue-culture', 4.4, 5.05, 1],
    ['Alocasia Loco', 'alocasia-loco', 2.1, 3.6, 0],
  ]);
});

test('cleanMarketListings refuses empty, all-bad and oversized lists', () => {
  assert.throws(() => cleanMarketListings([]), /non-empty/);
  assert.throws(() => cleanMarketListings(null), /non-empty/);
  assert.throws(() => cleanMarketListings([['x', '', 1, 2, 1]]), /No usable/);
  assert.throws(() => cleanMarketListings(new Array(MARKET_MAX_LISTINGS + 1).fill(['a', 'a', 1, 1, 1])), /Too many/);
});
