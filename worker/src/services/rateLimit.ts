import { sha256Hex } from '../lib/encoding.ts';
import type { WorkerEnv } from '../types.ts';

// Fixed-window rate limiting backed by D1 (Workers are stateless across
// isolates, so in-memory counters would not be shared). Keys are hashed so
// raw IPs / emails are not stored. Fails open only if the rate_limits table
// does not exist yet (migration 0003 not applied), so a deploy that lands
// before the migration cannot take auth down.

async function hashKey(key: string): Promise<string> {
  return sha256Hex(key);
}

/** Longest window any caller uses (daily quotas). Cleanup must never
 *  delete a counter whose window may still be live: a daily window_start
 *  can be almost 24h old while still current, so pruning relative to a
 *  short (e.g. 60s) window would reset daily/hourly quotas. Only rows
 *  older than two longest-windows are guaranteed expired. */
export const MAX_RATE_LIMIT_WINDOW_SEC = 86400;
export const RATE_LIMIT_RETENTION_MS = 2 * MAX_RATE_LIMIT_WINDOW_SEC * 1000;

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSec: number;
}

export async function checkRateLimit(
  db: WorkerEnv['DB'],
  key: string,
  limit: number,
  windowSec: number,
  nowMs: number = Date.now()
): Promise<RateLimitResult> {
  const windowMs = windowSec * 1000;
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  const retryAfterSec = Math.max(1, Math.ceil((windowStart + windowMs - nowMs) / 1000));
  try {
    const hashed = await hashKey(key);
    const row = await db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
         RETURNING count`
      )
      .bind(hashed, windowStart)
      .first<{ count: number }>();
    const count = row?.count ?? 1;
    // Sampled cleanup (~2% of calls) avoids doubling D1 writes on every read;
    // full cleanup also runs in the 5-minute scheduled cron.
    if (Math.random() < 0.02) {
      await db
        .prepare('DELETE FROM rate_limits WHERE window_start < ?')
        .bind(nowMs - RATE_LIMIT_RETENTION_MS)
        .run()
        .catch(() => undefined);
    }
    return { allowed: count <= limit, count, limit, retryAfterSec };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(msg)) {
      return { allowed: true, count: 0, limit, retryAfterSec };
    }
    throw err;
  }
}

/** Prunes rate-limit windows that are guaranteed expired (older than two
 *  longest windows, so live daily/hourly counters are never reset). */
export async function pruneExpiredRateLimits(
  db: WorkerEnv['DB'],
  nowMs: number = Date.now()
): Promise<void> {
  await db
    .prepare('DELETE FROM rate_limits WHERE window_start < ?')
    .bind(nowMs - RATE_LIMIT_RETENTION_MS)
    .run()
    .catch(() => undefined);
}

/** Returns a 429 Response when any of the given limits is exceeded, else null. */
export async function rateLimitResponse(
  db: WorkerEnv['DB'],
  checks: Array<{ key: string; limit: number; windowSec: number }>,
  nowMs: number = Date.now()
): Promise<Response | null> {
  const consumed: Array<{ key: string; windowSec: number }> = [];
  for (const check of checks) {
    const result = await checkRateLimit(db, check.key, check.limit, check.windowSec, nowMs);
    if (!result.allowed) {
      // Refund any earlier checks that passed in the same guard so a blocked
      // multi-bucket request doesn't burn the remaining buckets.
      if (consumed.length > 0) {
        await refundRateLimits(db, consumed, nowMs);
      }
      return new Response(
        JSON.stringify({ error: 'Too many requests. Please try again later.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(result.retryAfterSec),
          },
        }
      );
    }
    consumed.push({ key: check.key, windowSec: check.windowSec });
  }
  return null;
}

/** Decrements rate-limit counters for the active windows when upstream work fails. */
export async function refundRateLimits(
  db: WorkerEnv['DB'],
  checks: Array<{ key: string; windowSec: number }>,
  nowMs: number = Date.now()
): Promise<void> {
  for (const check of checks) {
    const windowMs = check.windowSec * 1000;
    const windowStart = Math.floor(nowMs / windowMs) * windowMs;
    try {
      const hashed = await hashKey(check.key);
      await db
        .prepare(
          'UPDATE rate_limits SET count = count - 1 WHERE key = ? AND window_start = ? AND count > 0'
        )
        .bind(hashed, windowStart)
        .run();
    } catch {
      // Non-fatal: do not throw during error-path cleanup.
    }
  }
}
