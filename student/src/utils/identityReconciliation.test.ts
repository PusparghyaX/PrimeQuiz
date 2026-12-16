import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acknowledgeOfflineUnsyncedResult,
  diffOfflineUnsyncedChanges,
  OFFLINE_UNSYNCED_PENDING_WARNING,
  OFFLINE_UNSYNCED_WARNING,
} from './reconciliation.ts';
import {
  acknowledgeScopedAttemptSnapshot,
  captureStudentIdentity,
  clearAllScopedStudentStorage,
  isStudentIdentityCaptureCurrent,
  listScopedAttemptSnapshots,
  loadScopedAttemptSnapshot,
  markScopedAttemptSnapshotAwaitingAcknowledgement,
  resolveStudentStorageIdentity,
  saveScopedAttemptSnapshot,
  syncActiveStudentIdentity,
} from './studentStorage.ts';
import type { AttemptResultRecord, LocalAttemptState } from '../types.ts';
import { validateCandidateIdentity } from './examLogic.ts';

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
    attemptId: 'att-expired-1',
    sessionToken: 'tok-1',
    ownerIdentity: 'tg:9101',
    examCode: 'PHY101',
    examTitle: 'Physics Mock',
    isPractice: false,
    attemptMode: 'ranked',
    countsForLeaderboard: true,
    candidateName: 'Student A',
    rollNumber: '1',
    startedAt: now - 3_600_000,
    expiresAt: now - 60_000,
    windowEndsAt: null,
    durationSeconds: 3600,
    remainingSeconds: 0,
    currentIndex: 1,
    answers: { q1: 'B', q2: 'C' },
    clearedQuestionIds: ['q3'],
    hasUnsyncedChanges: true,
    markedIds: [],
    visitedIds: ['q1', 'q2', 'q3'],
    lastSyncedAt: now - 600_000,
    answersSeq: 4,
    ...overrides,
  };
}

test('identity capture is immutable and a switch invalidates in-flight work', () => {
  const { storage } = makeMemoryStorage();
  syncActiveStudentIdentity('tg:9001', storage);
  const capture = captureStudentIdentity('tg:9001');
  assert.equal(Object.isFrozen(capture), true);
  assert.equal(isStudentIdentityCaptureCurrent(capture, 'tg:9001'), true);

  // Account switches while the request is in flight.
  syncActiveStudentIdentity('tg:9002', storage);
  assert.equal(isStudentIdentityCaptureCurrent(capture, 'tg:9002'), false);

  // Switching back does not revive the old capture.
  syncActiveStudentIdentity('tg:9001', storage);
  assert.equal(isStudentIdentityCaptureCurrent(capture, 'tg:9001'), false);

  // New work for the current account captures the new generation.
  const fresh = captureStudentIdentity('tg:9001');
  assert.notEqual(fresh.generation, capture.generation);
  assert.equal(isStudentIdentityCaptureCurrent(fresh, 'tg:9001'), true);
});

test('data reset invalidates identity captures', () => {
  const { storage } = makeMemoryStorage();
  syncActiveStudentIdentity('tg:9003', storage);
  const capture = captureStudentIdentity('tg:9003');
  clearAllScopedStudentStorage(storage);
  assert.equal(isStudentIdentityCaptureCurrent(capture, 'tg:9003'), false);
});

test('reconciled snapshot is retained until acknowledged, not reconciled again', () => {
  const { storage } = makeMemoryStorage();
  syncActiveStudentIdentity('tg:9101', storage);
  const snapshot = makeSnapshot();
  saveScopedAttemptSnapshot('tg:9101', snapshot, storage);

  let listed = listScopedAttemptSnapshots('tg:9101', storage);
  assert.equal(listed.pendingReconciliation.length, 1);
  assert.equal(listed.awaitingAcknowledgement.length, 0);

  assert.equal(
    markScopedAttemptSnapshotAwaitingAcknowledgement(
      'tg:9101',
      snapshot,
      'graded',
      storage
    ),
    true
  );

  listed = listScopedAttemptSnapshots('tg:9101', storage);
  assert.equal(listed.active.length, 0);
  assert.equal(listed.pendingReconciliation.length, 0);
  assert.equal(listed.awaitingAcknowledgement.length, 1);
  assert.equal(listed.awaitingAcknowledgement[0].attemptId, 'att-expired-1');

  // Not resumable, but available for inspection.
  assert.equal(loadScopedAttemptSnapshot('tg:9101', 'PHY101', storage), null);
  assert.equal(
    loadScopedAttemptSnapshot('tg:9101', 'PHY101', storage, Date.now(), {
      includeExpiredPending: true,
    })?.attemptId,
    'att-expired-1'
  );

  // Wrong attempt or wrong identity cannot clear the retained copy.
  assert.equal(
    acknowledgeScopedAttemptSnapshot('tg:9101', 'PHY101', 'att-other', storage),
    false
  );
  assert.equal(
    acknowledgeScopedAttemptSnapshot('tg:9999', 'PHY101', 'att-expired-1', storage),
    false
  );
  assert.equal(
    listScopedAttemptSnapshots('tg:9101', storage).awaitingAcknowledgement.length,
    1
  );

  assert.equal(
    acknowledgeScopedAttemptSnapshot('tg:9101', 'PHY101', 'att-expired-1', storage),
    true
  );
  assert.equal(
    listScopedAttemptSnapshots('tg:9101', storage).awaitingAcknowledgement.length,
    0
  );
});

test('rejected reconciliation keeps the unsynced copy for acknowledgement', () => {
  const { storage } = makeMemoryStorage();
  syncActiveStudentIdentity('tg:9102', storage);
  const snapshot = makeSnapshot({
    attemptId: 'att-rejected-1',
    examCode: 'CHEM101',
    ownerIdentity: 'tg:9102',
  });
  saveScopedAttemptSnapshot('tg:9102', snapshot, storage);
  assert.equal(
    markScopedAttemptSnapshotAwaitingAcknowledgement(
      'tg:9102',
      snapshot,
      'rejected',
      storage
    ),
    true
  );
  const listed = listScopedAttemptSnapshots('tg:9102', storage);
  assert.equal(listed.pendingReconciliation.length, 0);
  assert.equal(listed.awaitingAcknowledgement.length, 1);
  assert.equal(listed.awaitingAcknowledgement[0].reconciliationOutcome, 'rejected');
  assert.deepEqual(listed.awaitingAcknowledgement[0].answers, { q1: 'B', q2: 'C' });
});

test('identity switch still purges the previous account retained snapshot', () => {
  const { storage } = makeMemoryStorage();
  syncActiveStudentIdentity('tg:9103', storage);
  const snapshot = makeSnapshot({
    attemptId: 'att-private-1',
    examCode: 'MATH101',
    ownerIdentity: 'tg:9103',
  });
  saveScopedAttemptSnapshot('tg:9103', snapshot, storage);
  markScopedAttemptSnapshotAwaitingAcknowledgement(
    'tg:9103',
    snapshot,
    'graded',
    storage
  );

  syncActiveStudentIdentity('tg:9104', storage);
  assert.equal(
    listScopedAttemptSnapshots('tg:9104', storage).awaitingAcknowledgement.length,
    0
  );
  assert.equal(
    loadScopedAttemptSnapshot('tg:9103', 'MATH101', storage, Date.now(), {
      includeExpiredPending: true,
    }),
    null
  );
});

test('offline diff keeps only changes the graded answers do not reflect', () => {
  const copy = diffOfflineUnsyncedChanges({
    answers: { q1: 'B', q2: 'C', q4: 'A' },
    clearedQuestionIds: ['q3', 'q5'],
    gradedAnswers: { q1: 'A', q2: 'C', q3: 'D', q4: 'A', q5: null },
  });
  assert.deepEqual(copy.answers, { q1: 'B' });
  assert.deepEqual(copy.clearedQuestionIds, ['q3']);
  assert.equal(copy.hasUnsyncedChanges, true);

  const counted = diffOfflineUnsyncedChanges({
    answers: { q1: 'A' },
    clearedQuestionIds: ['q2'],
    gradedAnswers: { q1: 'A', q2: null },
  });
  assert.equal(counted.hasUnsyncedChanges, false);
});

test('unknown graded answers preserve the whole unsynced copy', () => {
  const copy = diffOfflineUnsyncedChanges({
    answers: { q1: 'B' },
    clearedQuestionIds: ['q2'],
    gradedAnswers: null,
  });
  assert.deepEqual(copy.answers, { q1: 'B' });
  assert.deepEqual(copy.clearedQuestionIds, ['q2']);
  assert.equal(copy.hasUnsyncedChanges, true);
});

test('acknowledging a result removes its preserved unsynced copy', () => {
  const record = {
    attemptId: 'att-1',
    offlineUnsyncedChangesDidNotCount: true,
    unsyncedAnswers: { q1: 'B' },
    unsyncedClearedQuestionIds: ['q2'],
  } as AttemptResultRecord;
  const updated = acknowledgeOfflineUnsyncedResult(record);
  assert.equal(updated.offlineUnsyncedChangesDidNotCount, undefined);
  assert.equal(updated.unsyncedAnswers, undefined);
  assert.equal(updated.unsyncedClearedQuestionIds, undefined);
});

test('deadline policy warning is explicit and has no em dashes', () => {
  for (const text of [OFFLINE_UNSYNCED_WARNING, OFFLINE_UNSYNCED_PENDING_WARNING]) {
    assert.match(text, /last saved on the server/);
    assert.match(text, /did not sync/);
    assert.equal(text.includes('\u2014'), false);
    assert.equal(text.includes('\u2013'), false);
  }
});


test('storage identity precedence: Telegram, then web account, then guest', () => {
  assert.equal(resolveStudentStorageIdentity(123, 'web_abc', 'uid-1'), 'tg:123');
  assert.equal(resolveStudentStorageIdentity(null, 'web_abc', 'uid-1'), 'fb:uid-1');
  assert.equal(resolveStudentStorageIdentity(null, 'web_abc', null), 'web:web_abc');
  assert.equal(resolveStudentStorageIdentity(null, null, '  uid-2  '), 'fb:uid-2');
  assert.equal(resolveStudentStorageIdentity(null, null, null), '');
  // Account and guest identities never share a storage scope.
  assert.notEqual(
    resolveStudentStorageIdentity(null, 'web_abc', 'uid-1'),
    resolveStudentStorageIdentity(null, 'web_abc', null)
  );
});

test('web account name validates without typing, roll rules still apply', () => {
  assert.deepEqual(
    validateCandidateIdentity({
      name: '',
      rollNumber: '',
      requireRoll: false,
      isTelegramAuthenticated: false,
      hasAccountName: true,
    }),
    { valid: true, nameError: null, rollError: null }
  );
  const missingRoll = validateCandidateIdentity({
    name: '',
    rollNumber: '',
    requireRoll: true,
    isTelegramAuthenticated: false,
    hasAccountName: true,
  });
  assert.equal(missingRoll.valid, false);
  assert.equal(missingRoll.nameError, null);
  assert.ok(missingRoll.rollError);
});
