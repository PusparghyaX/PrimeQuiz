import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canStudentStartExam,
  categorizeBatchExamForStudent,
  computeAttemptExpiresAt,
  isExamCompleted,
  isPracticeAfterCloseEnabled,
  isRankPublished,
  normalizeExamStatusInput,
  resolveEffectiveEndTime,
  resolveExamLifecycleStatus,
  rankPublishAt,
  validateExamSchedule,
} from './schedule.ts';

test('normalizeExamStatusInput accepts published, scheduled, closed, draft and defaults to published', () => {
  assert.equal(normalizeExamStatusInput('published'), 'published');
  assert.equal(normalizeExamStatusInput('scheduled'), 'scheduled');
  assert.equal(normalizeExamStatusInput('closed'), 'closed');
  assert.equal(normalizeExamStatusInput('draft'), 'draft');
  assert.equal(normalizeExamStatusInput(undefined), 'published');
});

test('validateExamSchedule requires starts_at for scheduled exams and enforces ends_at > starts_at', () => {
  assert.deepEqual(validateExamSchedule('published', null, null), { valid: true });
  assert.equal(validateExamSchedule('scheduled', null, null).valid, false);
  assert.deepEqual(validateExamSchedule('scheduled', 1_700_000_000_000, null), { valid: true });
  assert.equal(
    validateExamSchedule('scheduled', 1_700_000_500_000, 1_700_000_000_000).valid,
    false
  );
  assert.deepEqual(
    validateExamSchedule('scheduled', 1_700_000_000_000, 1_700_003_600_000),
    { valid: true }
  );
});

test('resolveExamLifecycleStatus transitions scheduled exam automatically from SCHEDULED -> LIVE -> ENDED', () => {
  const start = 1_700_001_000_000;
  const end = 1_700_004_600_000;
  const scheduled = { status: 'scheduled' as const, starts_at: start, ends_at: end };

  assert.equal(resolveExamLifecycleStatus(scheduled, start - 60_000), 'SCHEDULED');
  assert.equal(resolveExamLifecycleStatus(scheduled, start), 'LIVE');
  assert.equal(resolveExamLifecycleStatus(scheduled, end - 1), 'LIVE');
  assert.equal(resolveExamLifecycleStatus(scheduled, end), 'ENDED');
  assert.equal(resolveExamLifecycleStatus(scheduled, end + 1), 'ENDED');

  assert.equal(
    resolveExamLifecycleStatus({ status: 'closed', starts_at: start, ends_at: end }, start + 10),
    'ENDED'
  );
});

test('scheduled exam without explicit ends_at ends at starts_at + duration_minutes and switches to practice', () => {
  const start = 1_700_001_000_000;
  const durationMinutes = 45;
  const expectedEnd = start + durationMinutes * 60_000;
  const legacyScheduled = {
    status: 'scheduled' as const,
    starts_at: start,
    ends_at: null,
    duration_minutes: durationMinutes,
    allow_practice_after_close: 1,
  };

  assert.equal(resolveEffectiveEndTime(legacyScheduled), expectedEnd);
  assert.equal(resolveExamLifecycleStatus(legacyScheduled, start + 10_000), 'LIVE');
  assert.equal(isExamCompleted(legacyScheduled, expectedEnd - 1), false);
  assert.equal(isRankPublished(legacyScheduled, 'ranked', expectedEnd - 1), false);
  assert.equal(rankPublishAt(legacyScheduled, 'ranked', start + 10_000), expectedEnd);
  assert.equal(computeAttemptExpiresAt(legacyScheduled, 'ranked', expectedEnd - 5 * 60_000), expectedEnd);

  assert.equal(resolveExamLifecycleStatus(legacyScheduled, expectedEnd), 'ENDED');
  assert.equal(isExamCompleted(legacyScheduled, expectedEnd), true);
  assert.equal(isRankPublished(legacyScheduled, 'ranked', expectedEnd), true);
  assert.deepEqual(canStudentStartExam(legacyScheduled, expectedEnd), { ok: true, mode: 'practice' });
});

test('canStudentStartExam allows ranked inside window, practice after close by default, and blocks before start or when practice disabled', () => {
  const start = 1_700_001_000_000;
  const end = 1_700_004_600_000;

  // Default exam (practice after close enabled)
  const examDefault = {
    status: 'scheduled' as const,
    starts_at: start,
    ends_at: end,
    allow_practice_after_close: 1,
  };
  assert.equal(isPracticeAfterCloseEnabled({ allow_practice_after_close: undefined }), true);

  const before = canStudentStartExam(examDefault, start - 5_000);
  assert.equal(before.ok, false);
  if (!before.ok) assert.equal(before.code, 'NOT_STARTED');

  const during = canStudentStartExam(examDefault, start + 5_000);
  assert.deepEqual(during, { ok: true, mode: 'ranked' });

  const afterDefault = canStudentStartExam(examDefault, end + 5_000);
  assert.deepEqual(afterDefault, { ok: true, mode: 'practice' });

  // Closed exam with default practice enabled -> practice mode allowed
  const closedPractice = canStudentStartExam(
    { status: 'closed', starts_at: null, ends_at: null, allow_practice_after_close: 1 },
    start
  );
  assert.deepEqual(closedPractice, { ok: true, mode: 'practice' });

  // When teacher explicitly disables practice after close -> blocked after end or close
  const examNoPractice = { ...examDefault, allow_practice_after_close: 0 };
  const afterBlocked = canStudentStartExam(examNoPractice, end + 5_000);
  assert.equal(afterBlocked.ok, false);
  if (!afterBlocked.ok) assert.equal(afterBlocked.code, 'ENDED');

  const closedBlocked = canStudentStartExam(
    { status: 'closed', starts_at: null, ends_at: null, allow_practice_after_close: 0 },
    start
  );
  assert.equal(closedBlocked.ok, false);
  if (!closedBlocked.ok) assert.equal(closedBlocked.code, 'CLOSED');
});

test('computeAttemptExpiresAt enforces hard cutoff at ends_at for ranked attempts, full duration for practice', () => {
  const now = 1_700_004_000_000; // 10 minutes before end
  const endsAt = now + 10 * 60 * 1000;
  const exam = { duration_minutes: 30, ends_at: endsAt };

  // Ranked student joining 10 min before window ends is cut off at endsAt
  assert.equal(computeAttemptExpiresAt(exam, 'ranked', now), endsAt);

  // Ranked student joining 60 min before window ends gets full 30-min duration
  const earlier = endsAt - 60 * 60 * 1000;
  assert.equal(
    computeAttemptExpiresAt(exam, 'ranked', earlier),
    earlier + 30 * 60 * 1000
  );

  // Practice student after window closes gets full 30-min duration
  const afterClose = endsAt + 3_600_000;
  assert.equal(
    computeAttemptExpiresAt(exam, 'practice', afterClose),
    afterClose + 30 * 60 * 1000
  );
});

test('categorizeBatchExamForStudent buckets live, scheduled (locked), and past (practice) accurately', () => {
  const now = 1_700_005_000_000;

  const live = categorizeBatchExamForStudent(
    { status: 'published', starts_at: null, ends_at: null, allow_practice_after_close: 1 },
    now
  );
  assert.equal(live.bucket, 'live');
  assert.equal(live.can_start, true);
  assert.equal(live.attempt_mode_on_start, 'ranked');

  const scheduled = categorizeBatchExamForStudent(
    {
      status: 'scheduled',
      starts_at: now + 3_600_000,
      ends_at: now + 7_200_000,
      allow_practice_after_close: 1,
    },
    now
  );
  assert.equal(scheduled.bucket, 'scheduled');
  assert.equal(scheduled.can_start, false);
  assert.equal(scheduled.attempt_mode_on_start, null);

  const pastPractice = categorizeBatchExamForStudent(
    {
      status: 'scheduled',
      starts_at: now - 7_200_000,
      ends_at: now - 1_000,
      allow_practice_after_close: 1,
    },
    now
  );
  assert.equal(pastPractice.bucket, 'past');
  assert.equal(pastPractice.can_start, true);
  assert.equal(pastPractice.attempt_mode_on_start, 'practice');
});

test('rank gating: ranked rank publishes after completion, practice instantly', () => {
  const now = 1_700_005_000_000;
  const live = { status: 'published' as const, ends_at: now + 60_000 };
  const ended = { status: 'scheduled' as const, ends_at: now - 1 };
  const openEnded = { status: 'published' as const, ends_at: null };
  const closed = { status: 'closed' as const, ends_at: now + 60_000 };

  assert.equal(isExamCompleted(live, now), false);
  assert.equal(isExamCompleted(ended, now), true);
  assert.equal(isExamCompleted(openEnded, now), false);
  assert.equal(isExamCompleted(closed, now), true);

  assert.equal(isRankPublished(live, 'ranked', now), false);
  assert.equal(isRankPublished(live, 'practice', now), true);
  assert.equal(isRankPublished(ended, 'ranked', now), true);
  assert.equal(isRankPublished(openEnded, 'ranked', now), false);
  assert.equal(isRankPublished(closed, 'ranked', now), true);

  assert.equal(rankPublishAt(live, 'ranked', now), now + 60_000);
  assert.equal(rankPublishAt(openEnded, 'ranked', now), null);
  assert.equal(rankPublishAt(ended, 'ranked', now), null);
  assert.equal(rankPublishAt(live, 'practice', now), null);
});
