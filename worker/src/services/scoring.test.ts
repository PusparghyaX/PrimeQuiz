import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTelegramExamLink,
  calculateExamScore,
  escapeCsvCell,
  padNormalizedBox,
  rankSubmittedAttempts,
} from './scoring.ts';

test('calculateExamScore handles positive, negative, skipped, and per-question overrides', () => {
  const questions = [
    {
      id: 'q1',
      order_index: 1,
      correct_option: 'B' as const,
      marks_override: null,
      negative_override: null,
    },
    {
      id: 'q2',
      order_index: 2,
      correct_option: 'A' as const,
      marks_override: 6,
      negative_override: 2,
    },
    {
      id: 'q3',
      order_index: 3,
      correct_option: 'D' as const,
      marks_override: null,
      negative_override: null,
    },
  ];

  const res = calculateExamScore(
    { positive_marks: 4, negative_marks: 1 },
    questions,
    { q1: 'b', q2: 'C' }
  );

  assert.equal(res.score, 2); // +4 - 2 + 0
  assert.equal(res.maxScore, 14); // 4 + 6 + 4
  assert.equal(res.correctCount, 1);
  assert.equal(res.wrongCount, 1);
  assert.equal(res.skippedCount, 1);
  assert.equal(res.percentage, 14.3);
});

test('rankSubmittedAttempts sorts by score DESC, time ASC, submitted_at ASC', () => {
  const ranked = rankSubmittedAttempts([
    { id: 'a', score: 8, time_taken_seconds: 500, submitted_at: 2000 },
    { id: 'b', score: 12, time_taken_seconds: 600, submitted_at: 3000 },
    { id: 'c', score: 8, time_taken_seconds: 400, submitted_at: 4000 },
    { id: 'd', score: 8, time_taken_seconds: 400, submitted_at: 1000 },
  ]);

  assert.deepEqual(
    ranked.map((r) => [r.id, r.rank]),
    [
      ['b', 1],
      ['d', 2],
      ['c', 3],
      ['a', 4],
    ]
  );
});

test('escapeCsvCell neutralizes spreadsheet formula injection and quotes commas', () => {
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell('+1+1'), `'+1+1`);
  assert.equal(escapeCsvCell('-cmd'), `'-cmd`);
  assert.equal(escapeCsvCell('@SUM(A1)'), `'@SUM(A1)`);
  assert.equal(escapeCsvCell('Roy, Pusparghya'), `"Roy, Pusparghya"`);
});

test('padNormalizedBox applies +3% padding clamped within 0..1000', () => {
  assert.deepEqual(padNormalizedBox([100, 200, 300, 400], 30), [70, 170, 330, 430]);
  assert.deepEqual(padNormalizedBox([10, 5, 990, 995], 30), [0, 0, 1000, 1000]);
});

test('buildTelegramExamLink formats bot and short name cleanly', () => {
  assert.equal(
    buildTelegramExamLink('@PrimeQuiz_Bot', '/app/', 'PHY26M01'),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY26M01'
  );
});
