import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FILTER_FNS_CACHE_LIMIT,
  getFilterFnsCacheSize,
  gradeRgb,
  parseColorFilter,
} from '../js/scene/sprite-bake.js';

test('parseColorFilter parses supported functions and reuses cached results', () => {
  const filter = 'hue-rotate(45deg) saturate(1.2) brightness(0.9) contrast(1.1)';
  const first = parseColorFilter(filter);
  assert.deepEqual(first, [
    { name: 'hue-rotate', value: 45 },
    { name: 'saturate', value: 1.2 },
    { name: 'brightness', value: 0.9 },
    { name: 'contrast', value: 1.1 },
  ]);
  const sizeAfterParse = getFilterFnsCacheSize();
  const second = parseColorFilter(filter);
  assert.equal(second, first, 'repeated filters reuse the cached function list');
  assert.equal(getFilterFnsCacheSize(), sizeAfterParse, 'cache hits do not mutate the cache');
  assert.equal(parseColorFilter(''), null);
  assert.deepEqual(parseColorFilter('blur(2px)'), []);
});

test('filter function cache stays bounded and evicts the oldest distinct slider filters', () => {
  assert.ok(FILTER_FNS_CACHE_LIMIT > 0 && FILTER_FNS_CACHE_LIMIT <= 256);
  const marker = 'brightness(0.77)';
  const markerRef = parseColorFilter(marker);
  const unique = Array.from(
    { length: FILTER_FNS_CACHE_LIMIT },
    (_, i) => `hue-rotate(${1000 + i}.5deg) saturate(${(1 + i / 1000).toFixed(3)})`,
  );
  for (const filter of unique) parseColorFilter(filter);
  assert.equal(getFilterFnsCacheSize(), FILTER_FNS_CACHE_LIMIT);
  assert.notEqual(parseColorFilter(marker), markerRef, 'oldest entry is evicted on overflow');
  assert.equal(getFilterFnsCacheSize(), FILTER_FNS_CACHE_LIMIT);

  for (let i = 0; i < 500; i += 1) {
    const filter = `hue-rotate(${i - 180}deg) saturate(${(0.6 + (i % 90) / 100).toFixed(2)})`;
    assert.equal(parseColorFilter(filter).length, 2);
    assert.ok(getFilterFnsCacheSize() <= FILTER_FNS_CACHE_LIMIT);
  }
  assert.equal(getFilterFnsCacheSize(), FILTER_FNS_CACHE_LIMIT);
});

test('gradeRgb remains correct after cache eviction churn', () => {
  assert.deepEqual(gradeRgb('brightness(0.5)', [200, 100, 50]), [100, 50, 25]);
  assert.deepEqual(gradeRgb('saturate(0)', [255, 0, 0]), [54, 54, 54]);
  for (let i = 0; i < FILTER_FNS_CACHE_LIMIT * 3; i += 1) {
    gradeRgb(`contrast(${(0.8 + i / 500).toFixed(3)})`, [100, 150, 200]);
  }
  assert.deepEqual(gradeRgb('brightness(0.5)', [200, 100, 50]), [100, 50, 25]);
  assert.deepEqual(gradeRgb('', [7, 8, 9]), [7, 8, 9]);
  assert.ok(getFilterFnsCacheSize() <= FILTER_FNS_CACHE_LIMIT);
});
