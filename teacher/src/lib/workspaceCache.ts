// Cache-first (stale-while-revalidate) workspace data for the teacher
// portal: on open, render the last saved batches/exams/overview/results
// instantly, then refresh from the server in the background and swap in
// fresh data (Instagram-feed style). No skeleton when a cache exists.
//
// Safety: keyed by teacher id (a different teacher on this device never
// sees the previous teacher's data), versioned, size-capped, cleared on
// logout, and never contains tokens/secrets — only API response payloads
// the dashboard already displays.

import type { KeyValueStorage } from './notifications';
import type {
  AttemptSummary,
  Batch,
  Exam,
  ExamAnalyticsResponse,
  OverviewResponse,
} from '../types';

export const WORKSPACE_CACHE_KEY = 'primequiz_teacher_workspace_cache_v1';
export const RESULTS_CACHE_KEY = 'primequiz_teacher_results_cache_v1';
const CACHE_VERSION = 1;
/** Stay well under the ~5MB localStorage quota shared with other keys. */
export const MAX_CACHE_BYTES = 1_500_000;
export const MAX_CACHED_RESULT_EXAMS = 10;

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function writeCapped(
  storage: KeyValueStorage,
  key: string,
  payload: unknown
): boolean {
  try {
    const raw = JSON.stringify(payload);
    if (raw.length > MAX_CACHE_BYTES) return false;
    storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export interface WorkspaceCache {
  teacherId: string;
  savedAt: number;
  batches: Batch[];
  exams: Exam[];
  overview: OverviewResponse | null;
  overviewBatchId: string;
}

export function saveWorkspaceCache(
  cache: Omit<WorkspaceCache, 'savedAt'> & { savedAt?: number },
  storage: KeyValueStorage | null = defaultStorage()
): boolean {
  if (!cache.teacherId || !storage) return false;
  const payload = { v: CACHE_VERSION, ...cache, savedAt: cache.savedAt ?? Date.now() };
  if (writeCapped(storage, WORKSPACE_CACHE_KEY, payload)) return true;
  // Too large (many students/attempts): retry with the heavy per-student
  // breakdown trimmed — metrics/recentAttempts still paint instantly.
  if (cache.overview) {
    const trimmed = {
      ...payload,
      overview: { ...cache.overview, students: [] },
    };
    return writeCapped(storage, WORKSPACE_CACHE_KEY, trimmed);
  }
  return false;
}

export function loadWorkspaceCache(
  teacherId: string,
  storage: KeyValueStorage | null = defaultStorage()
): WorkspaceCache | null {
  if (!teacherId || !storage) return null;
  try {
    const raw = storage.getItem(WORKSPACE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceCache> & { v?: unknown };
    if (parsed?.v !== CACHE_VERSION) return null;
    // Account switch: another teacher's cache is never rendered.
    if (parsed.teacherId !== teacherId) return null;
    if (!Array.isArray(parsed.batches) || !Array.isArray(parsed.exams)) return null;
    return {
      teacherId,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
      batches: parsed.batches,
      exams: parsed.exams,
      overview: parsed.overview ?? null,
      overviewBatchId:
        typeof parsed.overviewBatchId === 'string' ? parsed.overviewBatchId : '',
    };
  } catch {
    return null;
  }
}

export interface CachedExamResults {
  savedAt: number;
  results: AttemptSummary[];
  analytics: ExamAnalyticsResponse | null;
}

interface ResultsCacheFile {
  v: number;
  teacherId: string;
  byExam: Record<string, CachedExamResults>;
}

function loadResultsCacheFile(
  teacherId: string,
  storage: KeyValueStorage
): ResultsCacheFile {
  try {
    const raw = storage.getItem(RESULTS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ResultsCacheFile>;
      if (
        parsed?.v === CACHE_VERSION &&
        parsed.teacherId === teacherId &&
        parsed.byExam &&
        typeof parsed.byExam === 'object'
      ) {
        return { v: CACHE_VERSION, teacherId, byExam: parsed.byExam };
      }
    }
  } catch {
    // fall through to empty
  }
  return { v: CACHE_VERSION, teacherId, byExam: {} };
}

export function loadCachedExamResults(
  teacherId: string,
  examId: string,
  storage: KeyValueStorage | null = defaultStorage()
): CachedExamResults | null {
  if (!teacherId || !examId || !storage) return null;
  const entry = loadResultsCacheFile(teacherId, storage).byExam[examId];
  if (!entry || !Array.isArray(entry.results)) return null;
  return {
    savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : 0,
    results: entry.results,
    analytics: entry.analytics ?? null,
  };
}

export function saveCachedExamResults(
  teacherId: string,
  examId: string,
  entry: Omit<CachedExamResults, 'savedAt'> & { savedAt?: number },
  storage: KeyValueStorage | null = defaultStorage()
): boolean {
  if (!teacherId || !examId || !storage) return false;
  const file = loadResultsCacheFile(teacherId, storage);
  file.byExam[examId] = { ...entry, savedAt: entry.savedAt ?? Date.now() };
  // Keep only the most recently saved exams.
  const entries = Object.entries(file.byExam).sort(
    (a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0)
  );
  file.byExam = Object.fromEntries(entries.slice(0, MAX_CACHED_RESULT_EXAMS));
  if (writeCapped(storage, RESULTS_CACHE_KEY, file)) return true;
  // Oversized: keep just this exam, without analytics question stats.
  file.byExam = {
    [examId]: { ...file.byExam[examId], analytics: null },
  };
  return writeCapped(storage, RESULTS_CACHE_KEY, file);
}

/** Logout / account switch: cached dashboard data must not linger. */
export function clearTeacherDataCaches(
  storage: KeyValueStorage | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(WORKSPACE_CACHE_KEY);
    storage.removeItem(RESULTS_CACHE_KEY);
  } catch {
    // ignore restricted storage
  }
}
