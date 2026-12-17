import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearAllScopedStudentStorage,
  clearScopedStudentIdentityData,
  isValidStudentClientId,
  normalizeGuestName,
  readGuestIdentity,
  readScopedBatches,
  readScopedResults,
  readScopedSavedIdentity,
  resolveGuestSignIn,
  resolveStudentStorageIdentity,
  syncActiveStudentIdentity,
  writeGuestIdentity,
  writeScopedBatches,
  writeScopedResults,
  writeScopedSavedIdentity,
} from './studentStorage.ts';
import type { AttemptResultRecord } from '../types.ts';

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

function makeResult(attemptId: string, ownerIdentity: string): AttemptResultRecord {
  return {
    attemptId,
    examCode: 'PHY101',
    examTitle: 'Physics Mock',
    subject: 'Physics',
    candidateName: 'Student',
    rollNumber: '1',
    isPractice: false,
    attemptMode: 'ranked',
    countsForLeaderboard: true,
    submittedAt: 1000,
    timeTakenSeconds: 60,
    durationSeconds: 3600,
    score: 10,
    maxScore: 40,
    percentage: 25,
    accuracy: 50,
    correctCount: 3,
    incorrectCount: 3,
    unansweredCount: 4,
    rank: null,
    totalParticipants: 0,
    reviewItems: [],
    ownerIdentity,
  };
}

let generatedCount = 0;
const generateClientId = () => `web_generated${++generatedCount}guest`;

test('guest identity persists with a stable client id across sign out', () => {
  const { storage } = makeMemoryStorage();
  const first = resolveGuestSignIn({
    name: '  Aarav   Sharma ',
    existing: null,
    existingClientId: null,
    generateClientId,
  });
  assert.equal(first.guest.name, 'Aarav Sharma');
  assert.equal(first.guest.active, true);
  assert.equal(first.replacedGuest, null);
  writeGuestIdentity(first.guest, storage);

  // Reload: the same guest session is still active on this device.
  assert.deepEqual(readGuestIdentity(storage), first.guest);

  // Sign out keeps the identity for a later return.
  writeGuestIdentity({ ...first.guest, active: false }, storage);
  const stored = readGuestIdentity(storage);
  assert.equal(stored?.active, false);
  assert.equal(stored?.clientId, first.guest.clientId);

  // Same name, any case or spacing, restores the same client id.
  const returning = resolveGuestSignIn({
    name: 'aarav sharma',
    existing: stored,
    existingClientId: 'web_someotherclient1',
    generateClientId,
  });
  assert.equal(returning.guest.clientId, first.guest.clientId);
  assert.equal(returning.guest.active, true);
  assert.equal(returning.replacedGuest, null);
});

test('first guest sign in reuses the existing device client id', () => {
  const { guest, replacedGuest } = resolveGuestSignIn({
    name: 'Meera',
    existing: null,
    existingClientId: 'web_deviceclient123',
    generateClientId,
  });
  assert.equal(guest.clientId, 'web_deviceclient123');
  assert.equal(replacedGuest, null);
});

test('a different guest name gets a fresh client id and clears the old guest data', () => {
  const { storage } = makeMemoryStorage();
  const oldGuest = { name: 'Aarav Sharma', clientId: 'web_oldguestclient1', active: false };
  writeGuestIdentity(oldGuest, storage);
  const oldIdentity = resolveStudentStorageIdentity(null, oldGuest.clientId, null);
  writeScopedResults(oldIdentity, [makeResult('att-old', oldIdentity)], storage);
  writeScopedBatches(
    oldIdentity,
    [{ enrollmentId: 'e1', joinCode: 'ABC123', batchId: 'b1', batchName: 'Batch', enrolledAt: 1 }],
    storage
  );
  writeScopedSavedIdentity(oldIdentity, { name: 'Aarav Sharma', rollNumber: '7' }, storage);

  const { guest, replacedGuest } = resolveGuestSignIn({
    name: 'Meera Das',
    existing: readGuestIdentity(storage),
    existingClientId: oldGuest.clientId,
    generateClientId,
  });
  assert.notEqual(guest.clientId, oldGuest.clientId);
  assert.deepEqual(replacedGuest, oldGuest);

  clearScopedStudentIdentityData(oldIdentity, storage);
  writeGuestIdentity(guest, storage);
  const newIdentity = resolveStudentStorageIdentity(null, guest.clientId, null);
  assert.deepEqual(readScopedResults(newIdentity, storage), []);
  assert.deepEqual(readScopedBatches(newIdentity, storage), []);
  assert.deepEqual(readScopedSavedIdentity(newIdentity, storage), { name: '', rollNumber: '' });
  // The previous guest local data is gone, not just hidden.
  assert.deepEqual(readScopedResults(oldIdentity, storage), []);
  assert.deepEqual(readScopedBatches(oldIdentity, storage), []);
});

test('guest and real account scopes never leak results, batches or roll', () => {
  const { storage } = makeMemoryStorage();
  const guestIdentity = resolveStudentStorageIdentity(null, 'web_guestclient123', null);
  const accountIdentity = resolveStudentStorageIdentity(null, 'web_guestclient123', 'uid-42');
  assert.equal(guestIdentity, 'web:web_guestclient123');
  assert.equal(accountIdentity, 'fb:uid-42');

  syncActiveStudentIdentity(guestIdentity, storage);
  writeScopedResults(guestIdentity, [makeResult('att-guest', guestIdentity)], storage);
  writeScopedSavedIdentity(guestIdentity, { name: 'Guest Name', rollNumber: 'G-1' }, storage);

  // Guest signs out, real account signs in on the same device.
  const toAccount = syncActiveStudentIdentity(accountIdentity, storage);
  assert.equal(toAccount.switched, true);
  assert.deepEqual(readScopedResults(accountIdentity, storage), []);
  assert.deepEqual(readScopedSavedIdentity(accountIdentity, storage), {
    name: '',
    rollNumber: '',
  });
  writeScopedResults(accountIdentity, [makeResult('att-account', accountIdentity)], storage);
  writeScopedSavedIdentity(accountIdentity, { name: 'Account Name', rollNumber: 'A-9' }, storage);

  // Real account signs out, the same guest returns and sees only their own.
  const backToGuest = syncActiveStudentIdentity(guestIdentity, storage);
  assert.equal(backToGuest.switched, true);
  assert.deepEqual(
    readScopedResults(guestIdentity, storage).map((r) => r.attemptId),
    ['att-guest']
  );
  assert.deepEqual(readScopedSavedIdentity(guestIdentity, storage), {
    name: 'Guest Name',
    rollNumber: 'G-1',
  });
  // The account data is still intact for its next sign in.
  assert.deepEqual(
    readScopedResults(accountIdentity, storage).map((r) => r.attemptId),
    ['att-account']
  );
});

test('forged account client ids are never accepted as guest ids', () => {
  assert.equal(isValidStudentClientId('web_guestclient123'), true);
  assert.equal(isValidStudentClientId('fb_uid42forged123'), false);
  assert.equal(isValidStudentClientId('FB_uid42forged123'), false);
  assert.equal(isValidStudentClientId('short'), false);

  const { storage } = makeMemoryStorage();
  writeGuestIdentity(
    { name: 'Forged Guest', clientId: 'fb_uid42forged123', active: true },
    storage
  );
  assert.equal(readGuestIdentity(storage), null);

  const { guest } = resolveGuestSignIn({
    name: 'Real Guest',
    existing: null,
    existingClientId: 'fb_uid42forged123',
    generateClientId,
  });
  assert.notEqual(guest.clientId, 'fb_uid42forged123');
  assert.equal(isValidStudentClientId(guest.clientId), true);
});

test('guest name normalization and data reset clearing the guest record', () => {
  assert.equal(normalizeGuestName('  Meera   Das  '), 'Meera Das');
  const { storage } = makeMemoryStorage();
  writeGuestIdentity(
    { name: 'Meera Das', clientId: 'web_guestclient456', active: true },
    storage
  );
  assert.ok(readGuestIdentity(storage));
  clearAllScopedStudentStorage(storage);
  assert.equal(readGuestIdentity(storage), null);
});
