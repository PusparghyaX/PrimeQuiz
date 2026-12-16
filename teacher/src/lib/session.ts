// The worker session JWT lives only in a Secure HttpOnly cookie set by
// the Worker. Page JavaScript never sees or stores it. Mutating requests
// carry this custom header so the Worker can tell a real teacher-site
// request from a cross-site form post riding the ambient cookie (CSRF).
export const CSRF_HEADER_NAME = 'X-PrimeQuiz-CSRF';
export const CSRF_HEADER_VALUE = '1';

export const LEGACY_SESSION_KEY = 'primequiz_session_jwt';

export function isMutatingMethod(method: string | undefined): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes((method || 'GET').toUpperCase());
}

/** Adds the CSRF header to mutating requests; reads are left untouched. */
export function withCsrfHeader(headers: Headers, method: string | undefined): Headers {
  if (isMutatingMethod(method) && !headers.has(CSRF_HEADER_NAME)) {
    headers.set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
  }
  return headers;
}

interface StorageLike {
  removeItem(key: string): void;
}

/**
 * Removes any session JWT persisted by older builds. The token must not
 * stay readable in localStorage/sessionStorage after the cookie move,
 * and it is never migrated or reused.
 */
export function clearLegacySessionToken(
  local: StorageLike | null | undefined,
  session: StorageLike | null | undefined
): void {
  try {
    local?.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // Ignore restricted storage contexts
  }
  try {
    session?.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // Ignore restricted storage contexts
  }
}
