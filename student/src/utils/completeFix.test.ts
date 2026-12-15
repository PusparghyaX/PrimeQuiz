import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeRemainingSecondsFromDeadline,
  mergeResumeAnswers,
  resolveInitialRemainingSeconds,
} from './examLogic.ts';
import {
  clearScopedAttemptSnapshot,
  hasUnsyncedAttemptChanges,
  listScopedAttemptSnapshots,
  loadScopedAttemptSnapshot,
  readScopedAttemptTokens,
  readScopedResults,
  saveScopedAttemptSnapshot,
  syncActiveStudentIdentity,
  writeScopedResults,
} from './studentStorage.ts';
import type { AttemptResultRecord, LocalAttemptState } from '../types.ts';

function makeMemoryStorage() {
  const store = new Map<string, string>();
  const storage = {
    get length() {
      return store.size;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
  };
  return { store, storage };
}

function makeSnapshot(overrides: Partial<LocalAttemptState> = {}): LocalAttemptState {
  const now = Date.now();
  return {
    examId: 'ex-1',
    examCode: 'PHY101',
    examTitle: 'Physics Mock',
    attemptId: 'att-1',
    attemptToken: 'tok-secret-1',
    attemptMode: 'ranked',
    ownerIdentity: 'tg:111',
    answers: { q1: 'A', q2: 'C' },
    clearedQuestionIds: [],
    markedForReview: [],
    currentIndex: 1,
    remainingSeconds: 600,
    startedAt: now - 10_000,
    expiresAt: now + 600_000,
    updatedAt: now,
    hasUnsyncedChanges: false,
    ...overrides,
  };
}

function makeResult(overrides: Partial<AttemptResultRecord> = {}): AttemptResultRecord {
  return {
    attemptId: 'att-1',
    attemptToken: 'tok-secret-1',
    examId: 'ex-1',
    examCode: 'PHY101',
    examTitle: 'Physics Mock',
    subject: 'Physics',
    attemptMode: 'ranked',
    score: 16,
    maxScore: 20,
    percentage: 80,
    accuracy: 80,
    correct: 4,
    wrong: 0,
    unattempted: 1,
    timeTakenSeconds: 420,
    submittedAt: 1_750_000_600_000,
    rank: 1,
    totalStudents: 25,
    showSolutions: true,
    reviewItems: [],
    ...overrides,
  };
}

test('Issue 2: offline cleared answer stays cleared after reload when local snapshot is newer or tied', () => {
  const merged = mergeResumeAnswers({
    serverAnswers: { q1: 'B', q2: 'D' },
    localAnswers: { q1: 'B' },
    clearedQuestionIds: ['q2'],
    serverSeq: 2,
    localSeq: 3,
  });
  assert.equal(merged.q1, 'B');
  assert.equal(merged.q2, undefined, 'offline clear tombstone must prevent resurrection');

  // If server seq is strictly newer than local seq, server answer wins
  const serverNewer = mergeResumeAnswers({
    serverAnswers: { q1: 'B', q2: 'D' },
    localAnswers: { q1: 'B' },
    clearedQuestionIds: ['q2'],
    serverSeq: 5,
    localSeq: 3,
  });
  assert.equal(serverNewer.q2, 'D');
});

test('Issue 4: identity switch isolates results, attempt tokens, and attempt snapshots on shared devices', () => {
  const { store, storage } = makeMemoryStorage();

  // Legacy unscoped data left on shared device
  store.set('qb_student_results_v2', JSON.stringify([makeResult({ attemptId: 'legacy-1' })]));
  store.set('qb_attempt_v2_old1', JSON.stringify(makeSnapshot({ attemptId: 'legacy-att' })));

  // User A logs in and stores results + snapshot
  syncActiveStudentIdentity('tg:1001', storage);
  assert.equal(store.has('qb_student_results_v2'), false, 'legacy unscoped results must be purged');
  assert.equal(store.has('qb_attempt_v2_old1'), false, 'legacy unscoped snapshot must be purged');

  writeScopedResults(
    'tg:1001',
    [makeResult({ attemptId: 'att-user-a', attemptToken: 'secret-a' })],
    storage
  );
  saveScopedAttemptSnapshot(
    'tg:1001',
    makeSnapshot({ attemptId: 'att-a-live', examCode: 'EXAM_A', ownerIdentity: 'tg:1001' }),
    storage
  );

  // Verify attemptToken is separated out of the general results JSON payload
  const rawResults = store.get('qb_student_results_v3:tg:1001') || '';
  assert.ok(!rawResults.includes('secret-a'), 'attemptToken must not be stored in shared results cache');
  assert.equal(readScopedAttemptTokens('tg:1001', storage)['att-user-a'], 'secret-a');

  // User B logs in on same device
  const { switched } = syncActiveStudentIdentity('tg:2002', storage);
  assert.equal(switched, true);
  assert.deepEqual(readScopedResults('tg:2002', storage), []);
  assert.equal(readScopedAttemptTokens('tg:2002', storage)['att-user-a'], undefined);
  assert.equal(loadScopedAttemptSnapshot('tg:2002', 'EXAM_A', storage), null);

  // User A's snapshots and tokens were purged on switch
  assert.equal(loadScopedAttemptSnapshot('tg:1001', 'EXAM_A', storage), null);
  assert.equal(readScopedAttemptTokens('tg:1001', storage)['att-user-a'], undefined);
});

test('Issue 7: expired ranked attempt with unsynced changes is preserved for reconciliation instead of dropped', () => {
  const { storage } = makeMemoryStorage();
  syncActiveStudentIdentity('tg:3003', storage);

  const now = Date.now();
  const expiredUnsynced = makeSnapshot({
    attemptId: 'att-expired-unsynced',
    examCode: 'MATH99',
    attemptMode: 'ranked',
    ownerIdentity: 'tg:3003',
    answers: { q1: 'C' },
    expiresAt: now - 30_000,
    remainingSeconds: 0,
    hasUnsyncedChanges: true,
  });
  saveScopedAttemptSnapshot('tg:3003', expiredUnsynced, storage);

  assert.equal(hasUnsyncedAttemptChanges(expiredUnsynced), true);

  // loadScopedAttemptSnapshot must NOT delete it when unsynced changes exist
  assert.equal(loadScopedAttemptSnapshot('tg:3003', 'MATH99', storage, now), null);
  const preserved = loadScopedAttemptSnapshot('tg:3003', 'MATH99', storage, now, {
    includeExpiredPending: true,
  });
  assert.ok(preserved, 'expired ranked snapshot with unsynced answers must be preserved');
  assert.equal(preserved?.attemptId, 'att-expired-unsynced');

  // listScopedAttemptSnapshots classifies it under pendingReconciliation
  const listed = listScopedAttemptSnapshots('tg:3003', storage, now);
  assert.equal(listed.active.length, 0);
  assert.equal(listed.pendingReconciliation.length, 1);
  assert.equal(listed.pendingReconciliation[0].attemptId, 'att-expired-unsynced');

  // Only cleared after terminal reconciliation
  clearScopedAttemptSnapshot('tg:3003', 'MATH99', storage);
  assert.equal(listScopedAttemptSnapshots('tg:3003', storage, now).pendingReconciliation.length, 0);
});

test('Issue 18: practice resume with cleared localStorage restores serverRemainingSeconds instead of auto-submitting at 0', () => {
  const now = 1_750_000_900_000;
  // Nominal expiresAt is already in the past, local snapshot is missing (browser cleared),
  // but server still has 740s remaining for this practice attempt.
  const restored = resolveInitialRemainingSeconds({
    isPractice: true,
    restoredRemainingSeconds: null,
    serverRemainingSeconds: 740,
    deadlineSeconds: 0,
    durationSeconds: 1800,
  });
  assert.equal(restored, 740);

  // Ranked attempts still strictly follow the deadline
  const rankedExpired = resolveInitialRemainingSeconds({
    isPractice: false,
    restoredRemainingSeconds: 500,
    serverRemainingSeconds: 740,
    deadlineSeconds: 0,
    durationSeconds: 1800,
  });
  assert.equal(rankedExpired, 0);
  assert.equal(computeRemainingSecondsFromDeadline(now + 45_000, 0, now), 45);
});
