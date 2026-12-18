import { changePassword, getFirebaseIdToken, getFirebasePasswordStatus, signOutFirebase } from './firebase';
import type { TeacherProfile } from './types';
import { clearTeacherDataCaches } from './lib/workspaceCache';
import { clearLegacySessionToken, withCsrfHeader } from './lib/session';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const PROFILE_CACHE_KEY = 'primequiz_teacher_session_v1';

export interface CachedTeacherSession {
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
}

// The worker session JWT lives only in a Secure HttpOnly cookie set by
// the Worker (see lib/session.ts). It is never stored in localStorage or
// sessionStorage; any copy persisted by an older build is deleted here
// on load and never reused.
clearLegacySessionToken(
  typeof localStorage !== 'undefined' ? localStorage : null,
  typeof sessionStorage !== 'undefined' ? sessionStorage : null
);

let unauthorizedHandler: (() => void) | null = null;

/** Register the app-level handler invoked on any authenticated 401. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

const AUTH_PATHS_EXEMPT_FROM_401_HANDLER = [
  // App handles sync failures itself (error + retry / verification on
  // the Login screen); the central handler would sign Firebase out
  // before that flow could run.
  '/api/teacher/sync-profile',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/request-reset',
  '/api/auth/reset-password',
  '/api/auth/change-password',
  '/api/auth/logout',
  // Session probe on boot: App handles a 401 (no cookie session) itself.
  '/api/auth/me',
];

function handleUnauthorized(path: string) {
  if (AUTH_PATHS_EXEMPT_FROM_401_HANDLER.some((p) => path.startsWith(p))) return;
  clearLegacySessionToken(localStorage, sessionStorage);
  // Do not clear the cached session here. A single 401 during cold boot
  // (Firebase still restoring, cross-site cookie not sent) used to wipe
  // the cache and sign Firebase out permanently. The app-level handler
  // revalidates the session first and only logs out on a definitive
  // failure from sync-profile / auth/me.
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

export async function uploadMediaBlob(blob: Blob, filename = 'diagram.webp'): Promise<{ url: string }> {
  const form = new FormData();
  form.append('file', blob, filename);
  return apiRequest<{ url: string }>('/api/teacher/media/upload', {
    method: 'POST',
    body: form,
  });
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
        studentAppUrl: parsed.studentAppUrl,
        studentAppUrlConfigured: parsed.studentAppUrlConfigured,
      };
    }
  } catch {
    // Ignore corrupted cache
  }
  return null;
}

export async function clearAllAuthSessions(): Promise<void> {
  clearLegacySessionToken(localStorage, sessionStorage);
  setCachedTeacherSession(null);
  // Best-effort: ask the Worker to clear the HttpOnly session cookie.
  // Local sign-out proceeds even if this fails (offline, already gone).
  try {
    await fetch(`${API_BASE}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: withCsrfHeader(new Headers(), 'POST'),
    });
  } catch {
    // Ignore: the cookie expires on its own and Firebase sign-out below
    // is the visible part of logging out.
  }
  // Cached dashboard/results data must not linger after logout or be
  // visible to the next account on this device. (Notification read-state
  // is per-teacher and intentionally kept.)
  clearTeacherDataCaches();
  await signOutFirebase();
}

async function resolveBearerToken(): Promise<string | null> {
  // Firebase ID token when signed in with Firebase. Otherwise no Bearer
  // header is sent and the HttpOnly session cookie authenticates the
  // request (credentials: 'include' below).
  return getFirebaseIdToken();
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const token = await resolveBearerToken();
  const headers = withCsrfHeader(new Headers(options.headers), options.method);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  const timeout = options.timeoutMs ?? 60_000;
  const timer = setTimeout(() => controller.abort(), timeout);
  // Respect a caller-supplied AbortSignal instead of overwriting it:
  // abort our controller when either the timeout or the caller fires.
  const callerSignal = options.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    let res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });

    // One retry on 401 with a force-refreshed Firebase ID token: a token
    // that expired (or was minted before a profile claim landed) must not
    // sign the teacher out or leave the dashboard empty.
    if (res.status === 401 && !callerSignal?.aborted) {
      const fresh = await getFirebaseIdToken(true);
      if (fresh && fresh !== token) {
        const retryHeaders = new Headers(headers);
        retryHeaders.set('Authorization', `Bearer ${fresh}`);
        res = await fetch(`${API_BASE}${path}`, {
          ...options,
          headers: retryHeaders,
          credentials: 'include',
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
      const err = new Error(msg) as Error & { status?: number; code?: string };
      err.status = res.status;
      if (typeof payload === 'object' && payload && 'code' in payload) {
        err.code = String((payload as { code: unknown }).code);
      }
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
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
}> {
  const res = await apiRequest<{
    teacher: TeacherProfile;
    botUsername: string;
    appShortName: string;
    studentAppUrl?: string;
    studentAppUrlConfigured?: boolean;
  }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  // Session cookie was set by the Worker response; nothing to store.
  setCachedTeacherSession({
    teacher: res.teacher,
    botUsername: res.botUsername,
    appShortName: res.appShortName,
    studentAppUrl: res.studentAppUrl,
    studentAppUrlConfigured: res.studentAppUrlConfigured,
  });
  return res;
}

export async function apiLogin(payload: {
  email: string;
  password: string;
}): Promise<{
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
}> {
  const res = await apiRequest<{
    teacher: TeacherProfile;
    botUsername: string;
    appShortName: string;
    studentAppUrl?: string;
    studentAppUrlConfigured?: boolean;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  // Session cookie was set by the Worker response; nothing to store.
  setCachedTeacherSession({
    teacher: res.teacher,
    botUsername: res.botUsername,
    appShortName: res.appShortName,
    studentAppUrl: res.studentAppUrl,
    studentAppUrlConfigured: res.studentAppUrlConfigured,
  });
  return res;
}

export async function apiDownloadCsv(
  path: string,
  filename: string,
  timeoutMs = 60_000
): Promise<{ truncated: boolean; returnedCount: number | null }> {
  const token = await resolveBearerToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
    if (res.status === 401) {
      const fresh = await getFirebaseIdToken(true);
      if (fresh && fresh !== token) {
        const retryHeaders = new Headers(headers);
        retryHeaders.set('Authorization', `Bearer ${fresh}`);
        res = await fetch(`${API_BASE}${path}`, {
          headers: retryHeaders,
          credentials: 'include',
          signal: controller.signal,
        });
      }
    }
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
  const truncated = res.headers.get('X-Results-Truncated') === 'true';
  const returnedHeader = res.headers.get('X-Results-Returned');
  const returnedCount =
    returnedHeader !== null && /^\d+$/.test(returnedHeader) ? Number(returnedHeader) : null;
  const rawBlob = await res.blob();
  // UTF-8 BOM so Excel reads non-Latin (e.g. Bengali) names correctly.
  const blob =
    rawBlob.type.includes('csv') || filename.endsWith('.csv')
      ? new Blob(['\uFEFF', rawBlob], { type: 'text/csv;charset=utf-8' })
      : rawBlob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { truncated, returnedCount };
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
  const status = await getFirebasePasswordStatus();
  if (status.hasFirebaseUser) {
    if (status.isGoogleOnly) {
      throw new Error(
        'This account signs in with Google. Use "Send password setup email" below to set a password.'
      );
    }
    await changePassword(email, params.currentPassword, params.newPassword);
    return;
  }
  await apiRequest<{ ok: boolean }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

