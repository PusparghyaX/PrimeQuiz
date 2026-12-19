import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyQuestionDifficulty,
  computeBatchComparison,
  computePassRate,
  computeScoreBuckets,
  findMostWrongOption,
} from './analytics.ts';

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

test('classifyQuestionDifficulty categorizes accuracy bands and ignores zero attempts', () => {
  assert.equal(classifyQuestionDifficulty(85, 10), 'easy');
  assert.equal(classifyQuestionDifficulty(70, 1), 'easy');
  assert.equal(classifyQuestionDifficulty(55, 4), 'medium');
  assert.equal(classifyQuestionDifficulty(40, 2), 'medium');
  assert.equal(classifyQuestionDifficulty(39.9, 5), 'hard');
  assert.equal(classifyQuestionDifficulty(0, 0), null);
  assert.equal(classifyQuestionDifficulty(100, -1), null);
});

test('findMostWrongOption selects highest non-correct option count', () => {
  assert.deepEqual(
    findMostWrongOption({ A: 5, B: 3, C: 1, D: 1 }, 'A', 10),
    { option: 'B', count: 3, pct: 30 }
  );
  assert.equal(findMostWrongOption({ A: 10, B: 0, C: 0, D: 0 }, 'A', 10), null);
  assert.equal(findMostWrongOption({ A: 0, B: 2, C: 0, D: 0 }, 'A', 0), null);
});

test('computeBatchComparison aggregates and sorts batches by average percentage descending', () => {
  const rows = computeBatchComparison([
    { batchId: 'b1', batchName: 'Batch A', examCount: 2, submissionPercentages: [40, 60] },
    { batchId: 'b2', batchName: 'Batch B', examCount: 1, submissionPercentages: [80, 90] },
    { batchId: 'b3', batchName: 'Batch C', examCount: 3, submissionPercentages: [] },
  ]);
  assert.deepEqual(
    rows.map((r) => ({ name: r.batchName, avg: r.avgPct, pass: r.passRate, subs: r.submissionCount })),
    [
      { name: 'Batch B', avg: 85, pass: 100, subs: 2 },
      { name: 'Batch A', avg: 50, pass: 100, subs: 2 },
      { name: 'Batch C', avg: null, pass: null, subs: 0 },
    ]
  );
});

