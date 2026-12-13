import { changePassword, getFirebaseIdToken, signOutFirebase } from './firebase';
import type { TeacherProfile } from './types';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const SESSION_KEY = 'primequiz_session_jwt';
const PROFILE_CACHE_KEY = 'primequiz_teacher_session_v1';

export interface CachedTeacherSession {
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
}

let memorySessionToken: string | null = null;

// NOTE (audit #2): the session JWT is persisted in localStorage so teachers
// stay signed in across tab/browser restarts. Moving it to an httpOnly
// cookie requires a backend change (cookie issuance + CSRF protection) and
// is tracked separately; the backend has shortened token TTL. Mitigations
// in place: no dangerouslySetInnerHTML sinks except KaTeX output rendered
// with trust:false, and central 401 handling below clears the session.
let unauthorizedHandler: (() => void) | null = null;

/** Register the app-level handler invoked on any authenticated 401. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

const AUTH_PATHS_EXEMPT_FROM_401_HANDLER = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/request-reset',
  '/api/auth/reset-password',
  '/api/auth/change-password',
  '/api/teacher/sync-profile',
];

function handleUnauthorized(path: string) {
  if (AUTH_PATHS_EXEMPT_FROM_401_HANDLER.some((p) => path.startsWith(p))) return;
  setSessionToken(null);
  setCachedTeacherSession(null);
  unauthorizedHandler?.();
}

export function getApiBase(): string {
  return API_BASE;
}

export function resolveMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  return `${API_BASE}${url}`;
}

export function setSessionToken(token: string | null) {
  memorySessionToken = token;
  try {
    if (token) {
      localStorage.setItem(SESSION_KEY, token);
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

export function getSessionToken(): string | null {
  if (memorySessionToken) return memorySessionToken;
  try {
    const stored = localStorage.getItem(SESSION_KEY);
    if (stored) {
      memorySessionToken = stored;
      return stored;
    }
    // Seamlessly migrate any legacy sessionStorage token from older builds
    const legacy = sessionStorage.getItem(SESSION_KEY);
    if (legacy) {
      memorySessionToken = legacy;
      localStorage.setItem(SESSION_KEY, legacy);
      sessionStorage.removeItem(SESSION_KEY);
      return legacy;
    }
  } catch {
    // Ignore
  }
  return null;
}

export function setCachedTeacherSession(session: CachedTeacherSession | null) {
  try {
    if (session) {
      localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(PROFILE_CACHE_KEY);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

export function getCachedTeacherSession(): CachedTeacherSession | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedTeacherSession>;
    if (parsed?.teacher?.id && parsed.teacher.email) {
      return {
        teacher: parsed.teacher,
        botUsername: parsed.botUsername || 'PrimeQuiz_Bot',
        appShortName: parsed.appShortName || 'app',
      };
    }
  } catch {
    // Ignore corrupted cache
  }
  return null;
}

export async function clearAllAuthSessions(): Promise<void> {
  setSessionToken(null);
  setCachedTeacherSession(null);
  await signOutFirebase();
}

async function resolveBearerToken(forceRefresh = false): Promise<string | null> {
  const fbToken = await getFirebaseIdToken(forceRefresh);
  if (fbToken) return fbToken;
  return getSessionToken();
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit & { timeoutMs?: number; skipAuthRetry?: boolean } = {}
): Promise<T> {
  const { timeoutMs, skipAuthRetry, ...fetchOptions } = options;
  const token = await resolveBearerToken(false);
  const headers = new Headers(fetchOptions.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (
    fetchOptions.body &&
    !(fetchOptions.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  const timeout = timeoutMs ?? 60_000;
  const timer = setTimeout(() => controller.abort(), timeout);
  // Respect a caller-supplied AbortSignal instead of overwriting it:
  // abort our controller when either the timeout or the caller fires.
  const callerSignal = fetchOptions.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    let res = await fetch(`${API_BASE}${path}`, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });

    // If a cached Firebase ID token was rejected (e.g. laptop woke from sleep
    // with a stale token), force-refresh once before treating it as 401.
    if (res.status === 401 && !skipAuthRetry && !callerSignal?.aborted) {
      const refreshedToken = await getFirebaseIdToken(true);
      if (refreshedToken && refreshedToken !== token) {
        const retryHeaders = new Headers(headers);
        retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
        res = await fetch(`${API_BASE}${path}`, {
          ...fetchOptions,
          headers: retryHeaders,
          signal: controller.signal,
        });
      }
    }

    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? await res.json().catch(() => ({})) : await res.text();

    if (!res.ok) {
      const msg =
        typeof payload === 'object' && payload && 'error' in payload
          ? String((payload as { error: unknown }).error)
          : `Request failed (${res.status})`;
      if (res.status === 401) handleUnauthorized(path);
      const err = new Error(msg) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    return payload as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      // Caller-initiated aborts (superseded requests) propagate as-is so
      // callers can ignore them; only our own timeout becomes an error.
      if (callerSignal?.aborted) throw err;
      throw new Error('Request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

export async function apiRegister(payload: {
  name: string;
  email: string;
  password: string;
  institute_name?: string;
}): Promise<{
  token: string;
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
}> {
  const res = await apiRequest<{
    token: string;
    teacher: TeacherProfile;
    botUsername: string;
    appShortName: string;
  }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setSessionToken(res.token);
  setCachedTeacherSession({
    teacher: res.teacher,
    botUsername: res.botUsername,
    appShortName: res.appShortName,
  });
  return res;
}

export async function apiLogin(payload: {
  email: string;
  password: string;
}): Promise<{
  token: string;
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
}> {
  const res = await apiRequest<{
    token: string;
    teacher: TeacherProfile;
    botUsername: string;
    appShortName: string;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setSessionToken(res.token);
  setCachedTeacherSession({
    teacher: res.teacher,
    botUsername: res.botUsername,
    appShortName: res.appShortName,
  });
  return res;
}

export async function apiDownloadCsv(
  path: string,
  filename: string,
  timeoutMs = 60_000
): Promise<void> {
  const token = await resolveBearerToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { headers, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Export timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    if (res.status === 401) handleUnauthorized(path);
    let message = `Export failed (${res.status})`;
    try {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const payload = (await res.json().catch(() => null)) as { error?: unknown } | null;
        if (payload?.error) message = String(payload.error);
      } else {
        const text = (await res.text()).trim();
        if (text) message = text.slice(0, 200);
      }
    } catch {
      // keep generic message
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function apiRequestPasswordReset(email: string): Promise<{ message: string }> {
  return apiRequest<{ ok: boolean; message: string }>('/api/auth/request-reset', {
    method: 'POST',
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      redirectOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    }),
  });
}

export async function apiResetPassword(params: {
  token: string;
  newPassword: string;
}): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function apiChangePassword(params: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const email = getCachedTeacherSession()?.teacher.email;
  if (!email) throw new Error('Please sign in again to change your password.');
  await changePassword(email, params.currentPassword, params.newPassword);
}

