import type { GuestStudentUser, TelegramUser } from '../types';
import { clearStudentFeedCache } from '../utils/feedCache';
import {
  captureStudentIdentity as captureIdentity,
  clearAllScopedStudentStorage,
  clearScopedStudentIdentityData,
  isStudentIdentityCaptureCurrent as isCaptureCurrent,
  isValidStudentClientId,
  normalizeGuestName,
  readGuestIdentity,
  readScopedSavedIdentity,
  resolveGuestSignIn,
  resolveStudentStorageIdentity,
  syncActiveStudentIdentity,
  writeGuestIdentity,
  writeScopedSavedIdentity,
  type StudentIdentityCapture,
} from '../utils/studentStorage';

export type { StudentIdentityCapture };

export const APP_CONFIG = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? '').trim(),
  tgBotUsername: (import.meta.env.VITE_TG_BOT_USERNAME || 'PrimeQuiz_Bot')
    .replace(/^@/, '')
    .trim(),
  tgAppName: (import.meta.env.VITE_TG_APP_NAME || 'app')
    .replace(/^\/+|\/+$/g, '')
    .trim(),
};

export class ApiError extends Error {
  status: number;
  code?: string;
  startsAt?: number | null;
  endsAt?: number | null;
  tgLink?: string;
  attemptId?: string;

  constructor(
    message: string,
    status: number,
    extra?: {
      code?: string;
      startsAt?: number | null;
      endsAt?: number | null;
      tgLink?: string;
      attemptId?: string;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extra?.code;
    this.startsAt = extra?.startsAt;
    this.endsAt = extra?.endsAt;
    this.tgLink = extra?.tgLink;
    this.attemptId = extra?.attemptId;
  }
}

export interface TelegramWebAppWindow {
  Telegram?: {
    WebApp?: {
      initData?: string;
      platform?: string;
      initDataUnsafe?: {
        user?: TelegramUser;
        start_param?: string;
      };
      ready?: () => void;
      expand?: () => void;
      BackButton?: {
        show: () => void;
        hide: () => void;
        onClick: (callback: () => void) => void;
        offClick: (callback: () => void) => void;
      };
      enableClosingConfirmation?: () => void;
      disableClosingConfirmation?: () => void;
      disableVerticalSwipes?: () => void;
      enableVerticalSwipes?: () => void;
    };
  };
}

export function getTelegramContext(): {
  initData: string;
  user: TelegramUser | null;
  startParam: string | null;
  isInsideTelegram: boolean;
} {
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as Window & TelegramWebAppWindow)
      : undefined;
  const tg = win?.Telegram?.WebApp;
  const initData = tg?.initData ?? '';
  const user = tg?.initDataUnsafe?.user ?? null;
  const startParam = tg?.initDataUnsafe?.start_param ?? null;
  const hasTgSignal = Boolean(
    win &&
      (/#tgWebAppData=/i.test(win.location?.hash || '') ||
        /[?&]tgWebApp/i.test(win.location?.search || '') ||
        /Telegram/i.test(win.navigator?.userAgent || '') ||
        'TelegramWebviewProxy' in win)
  );
  const platform = tg?.platform;
  const isInsideTelegram = Boolean(
    initData || user || (platform && platform !== 'unknown') || hasTgSignal
  );
  return {
    initData,
    user,
    startParam,
    isInsideTelegram,
  };
}

const CLIENT_ID_STORAGE_KEY = 'qb_student_client_id_v1';
const WEB_UID_STORAGE_KEY = 'qb_student_web_uid_v1';

let inMemoryClientId: string | null = null;
// Signed-in web student uid, set by the App auth subscription.
let inMemoryWebUid: string | null | undefined;

function generateStudentClientId(): string {
  const rawUuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `web_${rawUuid}`;
}

export function getOrCreateStudentClientId(): string {
  if (inMemoryClientId) return inMemoryClientId;
  try {
    const stored = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (isValidStudentClientId(stored)) {
      inMemoryClientId = stored;
      return stored;
    }
  } catch {
    // ignore storage errors
  }

  const generated = generateStudentClientId();
  inMemoryClientId = generated;
  try {
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
  } catch {
    // ignore storage errors
  }
  return generated;
}

export function clearStudentClientId(): void {
  inMemoryClientId = null;
  inMemoryWebUid = null;
  try {
    localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    localStorage.removeItem(WEB_UID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  clearAllScopedStudentStorage();
  clearStudentFeedCache();
}

export function peekStudentClientId(): string | null {
  const activeGuest = readGuestIdentity();
  if (activeGuest?.active && isValidStudentClientId(activeGuest.clientId)) {
    return activeGuest.clientId;
  }
  if (inMemoryClientId) return inMemoryClientId;
  try {
    const stored = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (isValidStudentClientId(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function peekWebStudentUid(): string | null {
  if (inMemoryWebUid !== undefined) return inMemoryWebUid;
  // An explicitly active guest session must never be shadowed by a leftover
  // Firebase uid hint from an earlier browser session.
  const activeGuest = readGuestIdentity();
  if (activeGuest?.active) {
    try {
      localStorage.removeItem(WEB_UID_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    return null;
  }
  try {
    const stored = localStorage.getItem(WEB_UID_STORAGE_KEY);
    if (stored && /^[a-zA-Z0-9_-]{1,128}$/.test(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function setWebStudentUid(uid: string | null): {
  identity: string;
  switched: boolean;
} {
  inMemoryWebUid = uid;
  try {
    if (uid) localStorage.setItem(WEB_UID_STORAGE_KEY, uid);
    else localStorage.removeItem(WEB_UID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return syncBrowserStudentIdentity();
}

export function getWebStudentUid(): string | null {
  return peekWebStudentUid();
}

export function getStoredGuestStudent(): GuestStudentUser | null {
  const guest = readGuestIdentity();
  return guest ? { name: guest.name, clientId: guest.clientId } : null;
}

export function getActiveGuestStudent(): GuestStudentUser | null {
  const guest = readGuestIdentity();
  return guest?.active ? { name: guest.name, clientId: guest.clientId } : null;
}

export function signInAsGuest(name: string): {
  guest: GuestStudentUser;
  switched: boolean;
} {
  const cleanName = normalizeGuestName(name);
  if (cleanName.length < 2) {
    throw new Error('Please enter your full name.');
  }
  if (peekWebStudentUid()) {
    throw new Error('Sign out of your account first to continue as guest.');
  }
  const { guest, replacedGuest } = resolveGuestSignIn({
    name: cleanName,
    existing: readGuestIdentity(),
    existingClientId: peekStudentClientId(),
    generateClientId: generateStudentClientId,
  });
  if (replacedGuest) {
    clearScopedStudentIdentityData(
      resolveStudentStorageIdentity(null, replacedGuest.clientId, null)
    );
  }
  inMemoryClientId = guest.clientId;
  inMemoryWebUid = null;
  try {
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, guest.clientId);
    localStorage.removeItem(WEB_UID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  writeGuestIdentity(guest);
  const identity = resolveStudentStorageIdentity(null, guest.clientId, null);
  const { switched } = syncActiveStudentIdentity(identity);
  const saved = readScopedSavedIdentity(identity);
  writeScopedSavedIdentity(identity, { name: guest.name, rollNumber: saved.rollNumber });
  return { guest: { name: guest.name, clientId: guest.clientId }, switched };
}

export function signOutGuest(): void {
  const guest = readGuestIdentity();
  if (guest?.active) {
    writeGuestIdentity({ ...guest, active: false });
  }
}

export function getCurrentStudentStorageIdentity(): string {
  const tgUser = getTelegramContext().user;
  return resolveStudentStorageIdentity(
    tgUser?.id ?? null,
    peekStudentClientId(),
    peekWebStudentUid()
  );
}

export function syncBrowserStudentIdentity(): { identity: string; switched: boolean } {
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return { identity: '', switched: false };
  return syncActiveStudentIdentity(identity);
}

export function ensureStudentStorageIdentity(): string {
  const tgUser = getTelegramContext().user;
  const webUid = tgUser?.id ? null : peekWebStudentUid();
  const identity = resolveStudentStorageIdentity(
    tgUser?.id ?? null,
    tgUser?.id || webUid ? null : getOrCreateStudentClientId(),
    webUid
  );
  if (identity) {
    syncActiveStudentIdentity(identity);
  }
  return identity;
}

export function captureCurrentStudentIdentity(): StudentIdentityCapture {
  return captureIdentity(ensureStudentStorageIdentity());
}

export function isCurrentStudentIdentityCapture(
  capture: StudentIdentityCapture | null | undefined
): boolean {
  return isCaptureCurrent(capture, getCurrentStudentStorageIdentity());
}

export function isStaleStudentIdentityError(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'IDENTITY_CHANGED';
}

export function staleStudentIdentityError(): ApiError {
  return new ApiError(
    'Account changed while loading. Please try again for the current account.',
    0,
    { code: 'IDENTITY_CHANGED' }
  );
}

export function assertCaptureCurrent(capture: StudentIdentityCapture): void {
  if (!isCurrentStudentIdentityCapture(capture)) {
    throw staleStudentIdentityError();
  }
}

export function captureAtStart(expectedIdentity?: string): StudentIdentityCapture {
  const current = ensureStudentStorageIdentity();
  if (expectedIdentity && expectedIdentity !== current) {
    return Object.freeze({ identity: expectedIdentity, generation: -1 });
  }
  return captureIdentity(current);
}

export function isTelegramAuthFailureError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.code === 'TELEGRAM_AUTH_FAILED') return true;
  const tgCtx = getTelegramContext();
  if (!tgCtx.isInsideTelegram) return false;
  return (
    (err.status === 401 || err.status === 403) &&
    /telegram|init\s*data|signature/i.test(err.message)
  );
}
