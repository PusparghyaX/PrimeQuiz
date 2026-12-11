import assert from 'node:assert/strict';
import test from 'node:test';
import { computePassRate, computeScoreBuckets } from './analytics.ts';

test('computeScoreBuckets places scores into 5 bands accurately', () => {
  const buckets = computeScoreBuckets([15, 39.9, 40, 55, 68, 82, 90, 100]);
  assert.equal(buckets.length, 5);
  assert.deepEqual(
    buckets.map((b) => b.count),
    [2, 2, 1, 1, 2]
  );
  assert.equal(buckets[4].pct, 25);
});

test('computeScoreBuckets handles empty input cleanly', () => {
  const buckets = computeScoreBuckets([]);
  assert.deepEqual(
    buckets.map((b) => b.count),
    [0, 0, 0, 0, 0]
  );
  assert.deepEqual(
    buckets.map((b) => b.pct),
    [0, 0, 0, 0, 0]
  );
});

test('computePassRate calculates pass percentage correctly', () => {
  assert.equal(computePassRate([]), 0);
  assert.equal(computePassRate([20, 40, 75, 95]), 75);
  assert.equal(computePassRate([10, 20], 50), 0);
});
