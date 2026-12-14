import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearTeacherDataCaches,
  loadCachedExamResults,
  loadWorkspaceCache,
  saveCachedExamResults,
  saveWorkspaceCache,
  WORKSPACE_CACHE_KEY,
} from './workspaceCache';
import type { KeyValueStorage } from './notifications';
import type { Batch, Exam, OverviewResponse } from '../types';

function fakeStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const batches = [{ id: 'b1', name: 'Class 11' }] as unknown as Batch[];
const exams = [{ id: 'e1', title: 'Test' }] as unknown as Exam[];
const overview = {
  metrics: { totalBatches: 1 },
  recentAttempts: [{ id: 'a1' }],
  students: [{ key: 's1' }],
} as unknown as OverviewResponse;

test('workspace cache round-trips for the same teacher', () => {
  const storage = fakeStorage();
  assert.equal(
    saveWorkspaceCache(
      { teacherId: 't1', batches, exams, overview, overviewBatchId: '' },
      storage
    ),
    true
  );
  const loaded = loadWorkspaceCache('t1', storage);
  assert.equal(loaded?.batches[0].id, 'b1');
  assert.equal(loaded?.exams[0].id, 'e1');
  assert.equal(loaded?.overview?.recentAttempts[0].id, 'a1');
});

test('another teacher never gets the cached workspace', () => {
  const storage = fakeStorage();
  saveWorkspaceCache(
    { teacherId: 't1', batches, exams, overview, overviewBatchId: '' },
    storage
  );
  assert.equal(loadWorkspaceCache('t2', storage), null);
});

test('version mismatch / corrupt cache is ignored', () => {
  const storage = fakeStorage();
  storage.setItem(WORKSPACE_CACHE_KEY, JSON.stringify({ v: 99, teacherId: 't1' }));
  assert.equal(loadWorkspaceCache('t1', storage), null);
  storage.setItem(WORKSPACE_CACHE_KEY, '{broken');
  assert.equal(loadWorkspaceCache('t1', storage), null);
});

test('oversized overview is trimmed instead of dropped entirely', () => {
  const storage = fakeStorage();
  const huge = {
    ...overview,
    students: Array.from({ length: 2000 }, (_, i) => ({
      key: `s${i}`,
      student_name: 'x'.repeat(1000),
    })),
  } as unknown as OverviewResponse;
  assert.equal(
    saveWorkspaceCache(
      { teacherId: 't1', batches, exams, overview: huge, overviewBatchId: '' },
      storage
    ),
    true
  );
  const loaded = loadWorkspaceCache('t1', storage);
  assert.deepEqual(loaded?.overview?.students, []);
  assert.equal(loaded?.exams[0].id, 'e1');
});

test('exam results cache is per teacher + exam and cleared on logout', () => {
  const storage = fakeStorage();
  saveWorkspaceCache(
    { teacherId: 't1', batches, exams, overview, overviewBatchId: '' },
    storage
  );
  saveCachedExamResults(
    't1',
    'e1',
    { results: [{ id: 'a1' }] as never, analytics: null },
    storage
  );
  assert.equal(loadCachedExamResults('t1', 'e1', storage)?.results[0].id, 'a1');
  assert.equal(loadCachedExamResults('t1', 'e2', storage), null);
  assert.equal(loadCachedExamResults('t2', 'e1', storage), null);

  clearTeacherDataCaches(storage);
  assert.equal(loadWorkspaceCache('t1', storage), null);
  assert.equal(loadCachedExamResults('t1', 'e1', storage), null);
});
