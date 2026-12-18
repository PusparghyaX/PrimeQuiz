import { getFirebaseIdToken } from '../firebase';
import {
  APP_CONFIG,
  ApiError,
  assertCaptureCurrent,
  getOrCreateStudentClientId,
  getTelegramContext,
  peekWebStudentUid,
  type StudentIdentityCapture,
} from './config';

export function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const { initData, isInsideTelegram } = getTelegramContext();
  if (initData) {
    headers['X-Telegram-Init-Data'] = initData;
    headers['X-Student-Client-Id'] = getOrCreateStudentClientId();
  } else if (isInsideTelegram) {
    // Inside Telegram without initData: never attach a guest client id header
    // as a silent fallback identity.
  } else if (!peekWebStudentUid()) {
    headers['X-Student-Client-Id'] = getOrCreateStudentClientId();
  }
  return headers;
}

export async function buildAuthHeadersAsync(path: string): Promise<Record<string, string>> {
  const headers = buildAuthHeaders();
  const { initData, isInsideTelegram } = getTelegramContext();
  const isAttemptMutation = /\/attempts\/[^/]+\/(save|submit)$/.test(path);
  if (isInsideTelegram && !initData && !isAttemptMutation) {
    throw new ApiError(
      'Telegram session could not be verified. Close and reopen PrimeQuiz from your Telegram bot chat.',
      401,
      { code: 'TELEGRAM_AUTH_FAILED' }
    );
  }
  if (initData || !peekWebStudentUid()) return headers;
  const token =
    (await getFirebaseIdToken().catch(() => null)) ||
    (await getFirebaseIdToken(true).catch(() => null));
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    return headers;
  }
  if (isAttemptMutation) return headers;
  throw new ApiError('Your session has expired. Please sign in again.', 401, {
    code: 'STUDENT_AUTH_REQUIRED',
  });
}

export function apiUrl(path: string): string {
  const base = APP_CONFIG.apiBaseUrl.replace(/\/+$/, '');
  return `${base}${path}`;
}

const FETCH_TIMEOUT_MS = 15_000;

export async function fetchWorkerJson<T>(
  path: string,
  init?: RequestInit,
  capture?: StudentIdentityCapture
): Promise<T> {
  if (capture) assertCaptureCurrent(capture);
  const callerSignal = init?.signal ?? null;
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);
  const forwardCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', forwardCallerAbort, { once: true });
    }
  }

  let res: Response;
  let payload: Record<string, unknown>;
  try {
    res = await fetch(apiUrl(path), {
      ...init,
      signal: controller.signal,
      headers: {
        ...(await buildAuthHeadersAsync(path)),
        ...((init?.headers as Record<string, string> | undefined) || {}),
      },
    });
    payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (timedOut) {
      throw new ApiError(
        'Request timed out. Please check your connection and try again.',
        0,
        { code: 'TIMEOUT' }
      );
    }
    if (callerSignal?.aborted) {
      throw err;
    }
    const detail = err instanceof Error && err.message ? `: ${err.message}` : '';
    throw new ApiError(
      `Network error. Please check your connection and try again${detail}`,
      0,
      { code: 'NETWORK_ERROR' }
    );
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', forwardCallerAbort);
    }
  }

  if (!res.ok) {
    const message =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed (HTTP ${res.status})`;
    throw new ApiError(message, res.status, {
      code: typeof payload.code === 'string' ? payload.code : undefined,
      startsAt: typeof payload.starts_at === 'number' ? payload.starts_at : null,
      endsAt: typeof payload.ends_at === 'number' ? payload.ends_at : null,
      tgLink: typeof payload.tgLink === 'string' ? payload.tgLink : undefined,
      attemptId: typeof payload.attemptId === 'string' ? payload.attemptId : undefined,
    });
  }
  return payload as T;
}
