import { getMediaStore } from './mediaStore.ts';
import type { MediaCleanupOutboxRow, WorkerEnv } from '../types.ts';

export const DIAGRAM_URL_COLUMNS = [
  'question_diagram_url',
  'option_a_diagram_url',
  'option_b_diagram_url',
  'option_c_diagram_url',
  'option_d_diagram_url',
] as const;

export function mediaKeyFromUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  const marker = '/api/media/';
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return null;
  let key = '';
  try {
    key = decodeURIComponent(trimmed.slice(idx + marker.length).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  return key.startsWith('diagrams/') && !key.includes('..') ? key : null;
}

export function safeTeacherMediaPrefix(teacherId: string): string {
  const safe = teacherId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'teacher';
  return `diagrams/${safe}/`;
}

export function validateDiagramUrlForTeacher(
  url: string | null | undefined,
  teacherId: string
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (!url || typeof url !== 'string') return { ok: true, value: null };
  const trimmed = url.trim();
  if (!trimmed) return { ok: true, value: null };

  if (trimmed.startsWith('/api/media/') || trimmed.includes('/api/media/')) {
    const key = mediaKeyFromUrl(trimmed);
    if (!key) {
      return { ok: false, error: 'Invalid diagram media URL.' };
    }
    const prefix = safeTeacherMediaPrefix(teacherId);
    if (!key.startsWith(prefix)) {
      return {
        ok: false,
        error: 'Diagram media URL belongs to another teacher account and cannot be attached to this exam.',
      };
    }
    return { ok: true, value: trimmed.slice(0, 500) };
  }

  if (trimmed.startsWith('https://')) {
    return { ok: true, value: trimmed.slice(0, 500) };
  }

  return { ok: true, value: null };
}

/**
 * Returns the subset of candidate keys still referenced by ANY question
 * across ALL teachers, so deleting one teacher's exam or account can
 * never break another teacher's existing reference.
 *
 * Each candidate is checked with indexed point/range lookups on the
 * diagram-key expression indexes (migration 0009): one statement per
 * candidate key per diagram column, batched into a single round trip
 * per chunk. This replaces the old full scan that materialized every
 * diagram URL in the questions table in Worker memory. URL forms
 * covered: canonical relative paths, absolute URLs containing the
 * /api/media/ marker, percent-encoded keys, and trailing query or
 * fragment suffixes (matched as an indexed key-prefix range).
 */
export async function findReferencedMediaKeys(
  db: WorkerEnv['DB'],
  candidateKeys: Iterable<string>
): Promise<Set<string>> {
  const candidates = [...new Set(candidateKeys)];
  const referenced = new Set<string>();
  if (candidates.length === 0) return referenced;

  const statements: Array<{ key: string; stmt: ReturnType<WorkerEnv['DB']['prepare']> }> = [];
  for (const key of candidates) {
    const fullyEncoded = encodeURIComponent(key);
    const variants = [
      ...new Set([
        key,
        fullyEncoded,
        // Percent-encoding hex digits may be stored lower-case.
        fullyEncoded.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()),
        key.split('/').map(encodeURIComponent).join('/'),
      ]),
    ];
    for (const col of DIAGRAM_URL_COLUMNS) {
      const expr = `substr(${col}, instr(${col}, '/api/media/') + 11)`;
      const inPlaceholders = variants.map(() => '?').join(', ');
      const rangeConds: string[] = [];
      const params: string[] = [...variants];
      for (const variant of variants) {
        // Suffix ranges: strings starting with variant + '?' lie in
        // [variant + '?', variant + '@'), and variant + '#' in
        // [variant + '#', variant + '$'), so both stay index ranges.
        rangeConds.push(`(${expr} >= ? AND ${expr} < ?)`);
        params.push(`${variant}?`, `${variant}@`);
        rangeConds.push(`(${expr} >= ? AND ${expr} < ?)`);
        params.push(`${variant}#`, `${variant}$`);
      }
      statements.push({
        key,
        stmt: db
          .prepare(
            `SELECT 1 AS found FROM questions
             WHERE instr(${col}, '/api/media/') > 0
               AND (${expr} IN (${inPlaceholders}) OR ${rangeConds.join(' OR ')})
             LIMIT 1`
          )
          .bind(...params),
      });
    }
  }

  const STATEMENT_CHUNK = 25;
  for (let i = 0; i < statements.length; i += STATEMENT_CHUNK) {
    const chunk = statements.slice(i, i + STATEMENT_CHUNK);
    const results = await db.batch(chunk.map((entry) => entry.stmt));
    results.forEach((res, idx) => {
      if ((res.results ?? []).length > 0) referenced.add(chunk[idx].key);
    });
  }
  return referenced;
}

export interface MediaDeleteSummary {
  deletedCount: number;
  failedKeys: string[];
  /**
   * Keys whose delete failed AND whose retry could not be enqueued.
   * No retry is scheduled for these, so callers must surface them
   * distinctly from ordinary pending cleanup.
   */
  enqueueFailedKeys: string[];
  cleanupPending: boolean;
}

const RETRY_BASE_MS = 5 * 60 * 1000;
const RETRY_MAX_MS = 24 * 60 * 60 * 1000;

async function enqueueMediaCleanup(
  db: WorkerEnv['DB'],
  key: string,
  teacherId: string,
  errorMsg: string,
  now: number
): Promise<boolean> {
  const nextRetryAt = now + RETRY_BASE_MS;
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO media_cleanup_outbox (key, teacher_id, attempts, last_error, created_at, next_retry_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(key, teacherId, 1, errorMsg.slice(0, 500), now, nextRetryAt)
      .run();
    return true;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'media_cleanup_outbox_enqueue_failed',
        key,
        teacherId,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return false;
  }
}

/**
 * Deletes unreferenced diagram files under the caller's own prefix,
 * checking references globally across ALL teachers. Any failed delete
 * is persisted to media_cleanup_outbox for cron retry instead of being
 * silently swallowed.
 */
export async function deleteMediaKeys(
  env: WorkerEnv,
  teacherId: string,
  keys: Iterable<string>,
  now: number = Date.now()
): Promise<MediaDeleteSummary> {
  const prefix = safeTeacherMediaPrefix(teacherId);
  const candidates = [...new Set(keys)].filter((key) => key.startsWith(prefix));
  if (candidates.length === 0) {
    return { deletedCount: 0, failedKeys: [], enqueueFailedKeys: [], cleanupPending: false };
  }

  const referenced = await findReferencedMediaKeys(env.DB, candidates);
  const toDelete = candidates.filter((key) => !referenced.has(key));
  if (toDelete.length === 0) {
    return { deletedCount: 0, failedKeys: [], enqueueFailedKeys: [], cleanupPending: false };
  }

  const store = getMediaStore(env);
  let deletedCount = 0;
  const failedKeys: string[] = [];
  const enqueueFailedKeys: string[] = [];

  for (const key of toDelete) {
    try {
      await store.delete(key);
      deletedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failedKeys.push(key);
      console.error(
        JSON.stringify({
          event: 'media_delete_failed',
          key,
          teacherId,
          error: msg,
        })
      );
      const enqueued = await enqueueMediaCleanup(env.DB, key, teacherId, msg, now);
      if (!enqueued) {
        // Delete failed and no retry record exists: this object would
        // otherwise be orphaned silently, so report it distinctly.
        enqueueFailedKeys.push(key);
        console.error(
          JSON.stringify({
            event: 'media_cleanup_retry_lost',
            key,
            teacherId,
            error: msg,
          })
        );
      }
    }
  }

  return {
    deletedCount,
    failedKeys,
    enqueueFailedKeys,
    cleanupPending: failedKeys.length > 0,
  };
}

export interface ProcessOutboxResult {
  processed: number;
  deleted: number;
  skippedReferenced: number;
  failed: number;
}

/**
 * Retries pending media deletions from media_cleanup_outbox (run from cron).
 * Re-checks global references before deleting so re-attached diagrams are safe.
 */
export async function processMediaCleanupOutbox(
  env: WorkerEnv,
  options: { now?: number; limit?: number } = {}
): Promise<ProcessOutboxResult> {
  const now = options.now ?? Date.now();
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));
  const result: ProcessOutboxResult = {
    processed: 0,
    deleted: 0,
    skippedReferenced: 0,
    failed: 0,
  };

  let dueRows: MediaCleanupOutboxRow[] = [];
  try {
    const res = await env.DB.prepare(
      'SELECT key, teacher_id, attempts, last_error, created_at, next_retry_at FROM media_cleanup_outbox WHERE next_retry_at <= ? ORDER BY next_retry_at ASC LIMIT ?'
    )
      .bind(now, limit)
      .all<MediaCleanupOutboxRow>();
    dueRows = res.results ?? [];
  } catch (err) {
    // Gracefully handle environments before migration 0008 is applied.
    console.warn(
      JSON.stringify({
        event: 'media_cleanup_outbox_query_skipped',
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return result;
  }

  if (dueRows.length === 0) return result;

  const referenced = await findReferencedMediaKeys(
    env.DB,
    dueRows.map((row) => row.key)
  );
  const store = getMediaStore(env);

  for (const row of dueRows) {
    result.processed += 1;
    if (referenced.has(row.key)) {
      await env.DB.prepare('DELETE FROM media_cleanup_outbox WHERE key = ?')
        .bind(row.key)
        .run();
      result.skippedReferenced += 1;
      continue;
    }

    try {
      await store.delete(row.key);
      await env.DB.prepare('DELETE FROM media_cleanup_outbox WHERE key = ?')
        .bind(row.key)
        .run();
      result.deleted += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextAttempts = (row.attempts || 0) + 1;
      const delayMs = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(nextAttempts, 8));
      await env.DB.prepare(
        'UPDATE media_cleanup_outbox SET attempts = ?, last_error = ?, next_retry_at = ? WHERE key = ?'
      )
        .bind(nextAttempts, msg.slice(0, 500), now + delayMs, row.key)
        .run();
      result.failed += 1;
      console.error(
        JSON.stringify({
          event: 'media_cleanup_outbox_retry_failed',
          key: row.key,
          attempts: nextAttempts,
          error: msg,
        })
      );
    }
  }

  console.info(
    JSON.stringify({
      event: 'cron_media_cleanup_outbox',
      ...result,
    })
  );
  return result;
}
