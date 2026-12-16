import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  LEGACY_SESSION_KEY,
  clearLegacySessionToken,
  isMutatingMethod,
  withCsrfHeader,
} from './session.ts';

test('CSRF header is added to mutating requests only', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    assert.equal(isMutatingMethod(method), true);
    const headers = withCsrfHeader(new Headers(), method);
    assert.equal(headers.get(CSRF_HEADER_NAME), CSRF_HEADER_VALUE);
  }
  for (const method of ['GET', 'HEAD', 'OPTIONS', undefined]) {
    assert.equal(isMutatingMethod(method), false);
    const headers = withCsrfHeader(new Headers(), method);
    assert.equal(headers.get(CSRF_HEADER_NAME), null);
  }
  // An explicit header is never overwritten.
  const preset = new Headers({ [CSRF_HEADER_NAME]: 'custom' });
  assert.equal(withCsrfHeader(preset, 'POST').get(CSRF_HEADER_NAME), 'custom');
});

test('legacy session JWT is cleared from both storages and never kept', () => {
  const removed: string[] = [];
  const storage = {
    removeItem: (key: string) => {
      removed.push(key);
    },
  };
  clearLegacySessionToken(storage, storage);
  assert.deepEqual(removed, [LEGACY_SESSION_KEY, LEGACY_SESSION_KEY]);
  // Restricted storage contexts must not throw.
  const throwing = {
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  clearLegacySessionToken(throwing, null);
  clearLegacySessionToken(undefined, undefined);
});
