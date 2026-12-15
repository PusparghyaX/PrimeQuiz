// Cache-first (stale-while-revalidate) student feed: on open, render the
// last saved batches/exams instantly, then refresh in the background and
// swap in fresh data (Instagram-feed style). No boot loading screen when
// a cache exists.
//
// Safety: keyed by student identity (Telegram user id, else website
// client id) so a different student on this device never sees the
// previous feed, versioned, size-capped, cleared on data reset, and
// never contains tokens/secrets - only feed payloads already displayed.

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const STUDENT_FEED_CACHE_KEY = 'qb_student_feed_cache_v1';
const CACHE_VERSION = 1;
export const MAX_FEED_CACHE_BYTES = 1_500_000;

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export interface StudentFeedCache<TFeed> {
  identity: string;
  savedAt: number;
  feed: TFeed;
}

export function saveStudentFeedCache<TFeed>(
  identity: string,
  feed: TFeed,
  storage: KeyValueStorage | null = defaultStorage()
): boolean {
  if (!identity || !storage) return false;
  try {
    const raw = JSON.stringify({
      v: CACHE_VERSION,
      identity,
      savedAt: Date.now(),
      feed,
    });
    if (raw.length > MAX_FEED_CACHE_BYTES) return false;
    storage.setItem(STUDENT_FEED_CACHE_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function loadStudentFeedCache<TFeed>(
  identity: string,
  storage: KeyValueStorage | null = defaultStorage()
): StudentFeedCache<TFeed> | null {
  if (!identity || !storage) return null;
  try {
    const raw = storage.getItem(STUDENT_FEED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      v?: unknown;
      identity?: unknown;
      savedAt?: unknown;
      feed?: TFeed;
    };
    if (parsed?.v !== CACHE_VERSION) return null;
    // Account switch: another student's feed is never rendered.
    if (parsed.identity !== identity) return null;
    if (!parsed.feed || typeof parsed.feed !== 'object') return null;
    return {
      identity,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
      feed: parsed.feed,
    };
  } catch {
    return null;
  }
}

export function clearStudentFeedCache(
  storage: KeyValueStorage | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(STUDENT_FEED_CACHE_KEY);
  } catch {
    // ignore restricted storage
  }
}
