import type { WorkerEnv } from '../types.ts';

// Fixed-window rate limiting backed by D1 (Workers are stateless across
// isolates, so in-memory counters would not be shared). Keys are hashed so
// raw IPs / emails are not stored. Fails open only if the rate_limits table
// does not exist yet (migration 0003 not applied), so a deploy that lands
// before the migration cannot take auth down.

async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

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
        .bind(windowStart - windowMs)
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

/** Prunes expired rate-limit windows older than 2 hours (called from Worker cron). */
export async function pruneExpiredRateLimits(
  db: WorkerEnv['DB'],
  nowMs: number = Date.now()
): Promise<void> {
  await db
    .prepare('DELETE FROM rate_limits WHERE window_start < ?')
    .bind(nowMs - 2 * 60 * 60 * 1000)
    .run()
    .catch(() => undefined);
}

/** Returns a 429 Response when any of the given limits is exceeded, else null. */
export async function rateLimitResponse(
  db: WorkerEnv['DB'],
  checks: Array<{ key: string; limit: number; windowSec: number }>
): Promise<Response | null> {
  for (const check of checks) {
    const result = await checkRateLimit(db, check.key, check.limit, check.windowSec);
    if (!result.allowed) {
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
  }
  return null;
}
