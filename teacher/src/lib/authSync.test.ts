import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientAuthError, retryTransient } from './authSync';

function httpError(status: number, code?: string) {
  const err = new Error(`HTTP ${status}`) as Error & { status?: number; code?: string };
  err.status = status;
  if (code) err.code = code;
  return err;
}

const noSleep = async () => undefined;

test('transient classification: 503/network/timeout retry, 401/403 do not', () => {
  assert.equal(isTransientAuthError(httpError(503)), true);
  assert.equal(isTransientAuthError(httpError(502)), true);
  assert.equal(isTransientAuthError(httpError(429)), true);
  assert.equal(isTransientAuthError(new TypeError('Failed to fetch')), true);
  assert.equal(isTransientAuthError(new Error('Request timed out. Please try again.')), true);
  assert.equal(isTransientAuthError(httpError(401)), false);
  assert.equal(isTransientAuthError(httpError(403, 'EMAIL_VERIFICATION_REQUIRED')), false);
  assert.equal(isTransientAuthError(httpError(400)), false);
});

test('stale-session reopen: 503s then success recovers silently', async () => {
  let calls = 0;
  let refreshes = 0;
  const result = await retryTransient(
    async () => {
      calls += 1;
      if (calls < 3) throw httpError(503);
      return 'synced';
    },
    { sleep: noSleep, onRetry: async () => void (refreshes += 1) }
  );
  assert.equal(result, 'synced');
  assert.equal(calls, 3);
  assert.equal(refreshes, 2); // token force-refreshed before each retry
});

test('network failure on resume retries, then succeeds', async () => {
  let calls = 0;
  const result = await retryTransient(
    async () => {
      calls += 1;
      if (calls === 1) throw new TypeError('Failed to fetch');
      return 'ok';
    },
    { sleep: noSleep }
  );
  assert.equal(result, 'ok');
  assert.equal(calls, 2);
});

test('definitive 401 is not retried', async () => {
  let calls = 0;
  await assert.rejects(
    retryTransient(
      async () => {
        calls += 1;
        throw httpError(401);
      },
      { sleep: noSleep }
    ),
    /HTTP 401/
  );
  assert.equal(calls, 1);
});

test('persistent 503 exhausts attempts and surfaces last error', async () => {
  let calls = 0;
  await assert.rejects(
    retryTransient(
      async () => {
        calls += 1;
        throw httpError(503);
      },
      { attempts: 4, sleep: noSleep }
    ),
    /HTTP 503/
  );
  assert.equal(calls, 4);
});
