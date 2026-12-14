import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearStudentFeedCache,
  loadStudentFeedCache,
  saveStudentFeedCache,
  STUDENT_FEED_CACHE_KEY,
  type KeyValueStorage,
} from './feedCache';

function fakeStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const feed = { batches: [{ batch: { id: 'b1' }, exams: [{ id: 'e1' }] }], attemptedExams: [] };

test('feed cache round-trips for the same student', () => {
  const storage = fakeStorage();
  assert.equal(saveStudentFeedCache('tg:123', feed, storage), true);
  assert.deepEqual(loadStudentFeedCache('tg:123', storage)?.feed, feed);
});

test('another student never gets the cached feed', () => {
  const storage = fakeStorage();
  saveStudentFeedCache('tg:123', feed, storage);
  assert.equal(loadStudentFeedCache('tg:456', storage), null);
  assert.equal(loadStudentFeedCache('web:abc', storage), null);
});

test('version mismatch / corrupt cache is ignored and clear works', () => {
  const storage = fakeStorage();
  storage.setItem(STUDENT_FEED_CACHE_KEY, JSON.stringify({ v: 99, identity: 'tg:123', feed }));
  assert.equal(loadStudentFeedCache('tg:123', storage), null);
  storage.setItem(STUDENT_FEED_CACHE_KEY, '{broken');
  assert.equal(loadStudentFeedCache('tg:123', storage), null);

  saveStudentFeedCache('tg:123', feed, storage);
  clearStudentFeedCache(storage);
  assert.equal(loadStudentFeedCache('tg:123', storage), null);
});
