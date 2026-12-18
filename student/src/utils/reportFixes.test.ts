import test from 'node:test';
import assert from 'node:assert/strict';
import { getExamAvailabilityState } from './examLogic.ts';
import {
  ATTEMPT_TOKEN_TTL_MS,
  clearScopedAttemptSnapshot,
  listScopedAttemptSnapshots,
  readScopedAttemptTokens,
  resolveStudentStorageIdentity,
  saveScopedAttemptSnapshot,
  writeScopedAttemptToken,
  type StorageLike,
} from './studentStorage.ts';
import {
  classifySubmitFailure,
  MAX_AUTO_SUBMIT_RETRIES,
  TERMINAL_SUBMIT_STATUSES,
} from './submitState.ts';
import { tokenizeMath } from './mathTokens.ts';
import type { LocalAttemptState } from '../types.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

function makeSnapshot(overrides: Partial<LocalAttemptState> = {}): LocalAttemptState {
  return {
    attemptId: 'att-1',
    examCode: 'PHY101',
    attemptMode: 'ranked',
    isPractice: false,
    studentName: 'Aarav',
    rollNumber: '12',
    startedAt: 1_000,
    expiresAt: 61_000,
    durationSeconds: 60,
    remainingSeconds: 60,
    answers: { q1: 'A' },
    answersSeq: 1,
    clearedQuestionIds: [],
    markedIds: [],
    visitedIds: ['q1'],
    currentIndex: 0,
    lastSyncedAt: null,
    hasUnsyncedChanges: true,
    ownerIdentity: 'web:guest-1',
    ...overrides,
  };
}

test('BUG-H04 / M06 / M07: getExamAvailabilityState blocks closed pre-start practice, expired windows, and can_start=false', () => {
  const closedEarly = getExamAvailabilityState(
    {
      status: 'ended',
      effective_status: 'ENDED',
      starts_at: 10_000,
      ends_at: 20_000,
      duration_minutes: 30,
      created_at: 1_000,
      allow_practice_after_close: true,
    },
    5_000
  );
  assert.equal(closedEarly.status, 'ended');
  assert.equal(closedEarly.canStart, false);
  assert.equal(closedEarly.startMode, null);

  const expiredScheduled = getExamAvailabilityState(
    {
      status: 'live',
      effective_status: 'SCHEDULED',
      starts_at: 1_000,
      ends_at: 10_000,
      duration_minutes: 30,
      created_at: 500,
      allow_practice_after_close: true,
    },
    15_000
  );
  assert.equal(expiredScheduled.status, 'ended');
  assert.equal(expiredScheduled.canStart, true);
  assert.equal(expiredScheduled.startMode, 'practice');

  const gatedExam = getExamAvailabilityState(
    {
      status: 'live',
      effective_status: 'LIVE',
      starts_at: 1_000,
      ends_at: 20_000,
      duration_minutes: 30,
      created_at: 500,
      allow_practice_after_close: true,
      can_start: false,
      can_start_reason: 'Telegram Mini App required.',
    },
    5_000
  );
  assert.equal(gatedExam.canStart, false);
  assert.equal(gatedExam.detail, 'Telegram Mini App required.');
});

test('BUG-H09: classifySubmitFailure stops immediately on terminal statuses and caps retries at MAX_AUTO_SUBMIT_RETRIES', () => {
  for (const status of TERMINAL_SUBMIT_STATUSES) {
    const err = Object.assign(new Error('Terminal reject'), { status });
    const res = classifySubmitFailure({
      err,
      autoSubmitted: true,
      attemptsSoFar: 0,
    });
    assert.equal(res.terminal, true);
    assert.equal(res.shouldScheduleRetry, false);
  }

  const delays: number[] = [];
  for (let attempt = 0; attempt < MAX_AUTO_SUBMIT_RETRIES; attempt += 1) {
    const res = classifySubmitFailure({
      err: new Error('Network timeout'),
      autoSubmitted: true,
      attemptsSoFar: attempt,
    });
    assert.equal(res.terminal, false);
    assert.equal(res.shouldScheduleRetry, true);
    delays.push(res.delayMs);
  }
  assert.deepEqual(delays, [3_000, 6_000, 12_000, 24_000, 30_000, 30_000, 30_000, 30_000]);

  const capped = classifySubmitFailure({
    err: new Error('Network timeout'),
    autoSubmitted: true,
    attemptsSoFar: MAX_AUTO_SUBMIT_RETRIES,
  });
  assert.equal(capped.terminal, true);
  assert.equal(capped.shouldScheduleRetry, false);
});

test('BUG-H16: pending/unacknowledged snapshots survive a newer attempt and explicit attemptId clear', () => {
  const storage = createMemoryStorage();
  const identity = 'web:guest-1';

  const oldUnsynced = makeSnapshot({
    attemptId: 'att-old',
    startedAt: 1_000,
    expiresAt: 2_000,
    hasUnsyncedChanges: true,
  });
  assert.equal(saveScopedAttemptSnapshot(identity, oldUnsynced, storage), true);

  const newerAttempt = makeSnapshot({
    attemptId: 'att-new',
    startedAt: 5_000,
    expiresAt: 95_000,
    isPractice: true,
    attemptMode: 'practice',
    hasUnsyncedChanges: false,
    lastSyncedAt: 5_000,
  });
  assert.equal(saveScopedAttemptSnapshot(identity, newerAttempt, storage), true);

  // Clearing the newer attempt must NOT delete the archived pending att-old snapshot.
  clearScopedAttemptSnapshot(identity, 'PHY101', storage, 'att-new');
  const listed = listScopedAttemptSnapshots(identity, storage, 10_000);
  assert.equal(listed.active.length, 0);
  assert.equal(listed.pendingReconciliation.length, 1);
  assert.equal(listed.pendingReconciliation[0].attemptId, 'att-old');
});

test('BUG-M19 / M25: storage identity precedence and 14-day attempt token TTL expiry', () => {
  // Without passing firebaseUid, resolveStudentStorageIdentity ignores any unauthenticated web UID hint.
  assert.equal(resolveStudentStorageIdentity(null, 'guest-abc', null), 'web:guest-abc');
  assert.equal(resolveStudentStorageIdentity(null, 'guest-abc', 'uid-123'), 'fb:uid-123');
  assert.equal(resolveStudentStorageIdentity(999, 'guest-abc', 'uid-123'), 'tg:999');

  const storage = createMemoryStorage();
  const t0 = 1_000_000;
  writeScopedAttemptToken('web:guest-abc', 'att-fresh', 'tok-fresh', storage, t0);
  assert.deepEqual(readScopedAttemptTokens('web:guest-abc', storage, t0 + 1_000), {
    'att-fresh': 'tok-fresh',
  });
  assert.deepEqual(
    readScopedAttemptTokens('web:guest-abc', storage, t0 + ATTEMPT_TOKEN_TTL_MS + 1),
    {}
  );
});

test('BUG-L08: tokenizeMath preserves currency ranges as plain text while keeping formulas', () => {
  for (const prose of ['$5-$10', '$5 - $10', '$5, $10', '$5+$10', '$5 to $10']) {
    const tokens = tokenizeMath(`Fee is ${prose}.`);
    assert.equal(
      tokens.some((t) => t.type === 'math'),
      false,
      `Expected no math token in "${prose}"`
    );
  }
  const mixed = tokenizeMath('Cost is $5 and $x^2 + 1$.');
  assert.deepEqual(mixed, [
    { type: 'text', value: 'Cost is $5 and ' },
    { type: 'math', value: 'x^2 + 1', display: false },
    { type: 'text', value: '.' },
  ]);
});
