// Persisted notification read-state (teacher portal).
//
// Notifications are recent student submissions (attempts). Attempt ids are
// stable server ids, so the read set is simply those ids, stored per
// teacher in localStorage: reopening the site must not resurrect already
// read notifications as unread, and only submissions whose id is not in
// the stored set count as unseen.

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const MAX_READ_NOTIFICATION_IDS = 200;
const READ_IDS_KEY_PREFIX = 'primequiz_teacher_notif_read_v1:';

export function notificationReadStorageKey(teacherId: string): string {
  return `${READ_IDS_KEY_PREFIX}${teacherId}`;
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Newest-first, de-duplicated, capped. */
export function normalizeReadIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_READ_NOTIFICATION_IDS) break;
  }
  return out;
}

export function loadReadNotificationIds(
  teacherId: string,
  storage: KeyValueStorage | null = defaultStorage()
): string[] {
  if (!teacherId || !storage) return [];
  try {
    const raw = storage.getItem(notificationReadStorageKey(teacherId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { v?: unknown; ids?: unknown } | unknown[];
    // Accept both the versioned envelope and a bare array.
    return normalizeReadIds(Array.isArray(parsed) ? parsed : parsed?.ids);
  } catch {
    return [];
  }
}

export function saveReadNotificationIds(
  teacherId: string,
  ids: string[],
  storage: KeyValueStorage | null = defaultStorage()
): string[] {
  const normalized = normalizeReadIds(ids);
  if (teacherId && storage) {
    try {
      storage.setItem(
        notificationReadStorageKey(teacherId),
        JSON.stringify({ v: 1, ids: normalized })
      );
    } catch {
      // Quota / restricted storage: read-state just won't persist.
    }
  }
  return normalized;
}

/**
 * Merge newly read ids (most recent first) into the stored set and persist.
 * Returns the merged set.
 */
export function markNotificationsRead(
  teacherId: string,
  currentReadIds: string[],
  newlyReadIds: string[],
  storage: KeyValueStorage | null = defaultStorage()
): string[] {
  return saveReadNotificationIds(
    teacherId,
    [...newlyReadIds, ...currentReadIds],
    storage
  );
}

/** Notifications whose id is not in the persisted read set are unseen. */
export function unseenNotifications<T extends { id: string }>(
  notifications: T[],
  readIds: string[]
): T[] {
  const read = new Set(readIds);
  return notifications.filter((n) => n.id && !read.has(n.id));
}

export function unseenNotificationCount<T extends { id: string }>(
  notifications: T[],
  readIds: string[]
): number {
  return unseenNotifications(notifications, readIds).length;
}
