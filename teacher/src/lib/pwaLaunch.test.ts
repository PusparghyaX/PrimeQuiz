import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshLaunchRedirectPath } from './pwaLaunch';

test('fresh standalone launch on a tab goes Home', () => {
  for (const pathname of ['/exams', '/results', '/settings']) {
    assert.equal(
      freshLaunchRedirectPath({ pathname, standalone: true, sessionStarted: false }),
      '/'
    );
  }
});

test('refresh and in-app session keep the current tab', () => {
  assert.equal(
    freshLaunchRedirectPath({ pathname: '/exams', standalone: true, sessionStarted: true }),
    null
  );
});

test('browser tab and deep links are untouched', () => {
  assert.equal(
    freshLaunchRedirectPath({ pathname: '/exams', standalone: false, sessionStarted: false }),
    null
  );
  for (const pathname of ['/', '/review/abc', '/telegram/review', '/privacy', '/auth-recovery']) {
    assert.equal(
      freshLaunchRedirectPath({ pathname, standalone: true, sessionStarted: false }),
      null
    );
  }
});
