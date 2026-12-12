import { getFirebaseIdToken, signOutFirebase } from './firebase';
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

async function resolveBearerToken(): Promise<string | null> {
  const fbToken = await getFirebaseIdToken();
  if (fbToken) return fbToken;
  return getSessionToken();
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const token = await resolveBearerToken();
  const headers = new Headers(options.headers);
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
  const externalSignal = options.signal;
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timeout = options.timeoutMs ?? 60_000;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? await res.json().catch(() => ({})) : await res.text();

    if (!res.ok) {
      const msg =
        typeof payload === 'object' && payload && 'error' in payload
          ? String((payload as { error: unknown }).error)
          : `Request failed (${res.status})`;
      const err = new Error(msg) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    return payload as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut) {
        throw new Error('Request timed out. Please try again.');
      }
      throw err;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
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

export async function apiDownloadCsv(path: string, filename: string): Promise<void> {
  const token = await resolveBearerToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, { headers });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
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
  const res = await apiRequest<{ ok: boolean; token?: string }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (res.token) setSessionToken(res.token);
}

