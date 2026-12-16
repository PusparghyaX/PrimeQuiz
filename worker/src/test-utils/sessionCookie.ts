import assert from 'node:assert/strict';
import { SESSION_COOKIE_NAME } from '../auth/session.ts';

/**
 * Test-only: extracts the session JWT from the Set-Cookie header so
 * existing tests can keep using it as a Bearer credential. In a real
 * browser the cookie is HttpOnly and page JavaScript cannot read it;
 * the JSON body deliberately contains no token.
 */
export function sessionTokenFromResponse(res: Response): string {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  assert.ok(match, `expected ${SESSION_COOKIE_NAME} Set-Cookie header, got: ${setCookie}`);
  return decodeURIComponent(match[1]);
}

export function sessionCookieHeader(token: string): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}
