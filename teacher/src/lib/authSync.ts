// Session-restore resilience: reopening the teacher site (cold boot or
// resume from recent apps) often fires the profile sync while the
// network/radio is still waking up, or hits a transient Worker/D1 503.
// Those failures must retry silently — never dump a signed-in teacher
// on the Login screen or wipe their cached session.

export interface AuthSyncFailure {
  status?: number;
  code?: string;
  message?: string;
}

/**
 * True when a profile-sync failure is worth retrying silently:
 * network errors (fetch TypeError, no status), our request timeout,
 * and retryable gateway/server statuses. Definitive answers — 401
 * (invalid/revoked token, already retried once with a force-refreshed
 * Firebase token in apiRequest), 403 email-verification, other 4xx —
 * are NOT transient and must surface immediately.
 */
export function isTransientAuthError(err: unknown): boolean {
  const failure = (err ?? {}) as AuthSyncFailure;
  if (failure.code === 'EMAIL_VERIFICATION_REQUIRED') return false;
  const status = failure.status;
  if (typeof status === 'number') {
    return status === 408 || status === 429 || status >= 500;
  }
  // No HTTP status: fetch never completed (offline, radio waking,
  // DNS/TLS hiccup) or our own timeout fired. Both are transient.
  return true;
}

export interface RetryOptions {
  /** Total attempts including the first. */
  attempts?: number;
  /** Delay before each retry; last value repeats if attempts exceed it. */
  delaysMs?: number[];
  shouldRetry?: (err: unknown) => boolean;
  /** Runs before each retry (e.g. force-refresh the Firebase token). */
  onRetry?: (err: unknown, attempt: number) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Run `fn`, retrying transient failures with backoff. */
export async function retryTransient<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 4);
  const delays = opts.delaysMs?.length ? opts.delaysMs : [600, 1500, 3000];
  const shouldRetry = opts.shouldRetry ?? isTransientAuthError;
  const sleep = opts.sleep ?? defaultSleep;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= attempts || !shouldRetry(err)) throw err;
      await opts.onRetry?.(err, attempt);
      await sleep(delays[Math.min(attempt - 1, delays.length - 1)]);
    }
  }
  throw lastErr;
}
