import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  getActiveGuestStudent,
  getTelegramContext,
  setWebStudentUid,
  signInAsGuest,
  signOutGuest,
  syncBrowserStudentIdentity,
  syncStudentAccount,
  type TelegramWebAppWindow,
} from '../api';
import { signOutFirebase, subscribeFirebaseAuth } from '../firebase';
import type { GuestStudentUser, TelegramUser, WebStudentUser } from '../types';

export interface UseStudentAuthOptions {
  onIdentitySwitch: (shouldRefreshFeeds: boolean) => void;
}

export function useStudentAuth({ onIdentitySwitch }: UseStudentAuthOptions) {
  const [isTelegramMode] = useState(() => getTelegramContext().isInsideTelegram);
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(
    () => getTelegramContext().user
  );
  const [hasTelegramInitData, setHasTelegramInitData] = useState(() =>
    Boolean(getTelegramContext().initData)
  );
  const [telegramApiAuthFailed, setTelegramApiAuthFailed] = useState(false);

  const [webUser, setWebUser] = useState<WebStudentUser | null>(null);
  const [guestUser, setGuestUser] = useState<GuestStudentUser | null>(() =>
    getTelegramContext().isInsideTelegram ? null : getActiveGuestStudent()
  );
  const [authChecked, setAuthChecked] = useState(isTelegramMode);
  const [authActionError, setAuthActionError] = useState<string | null>(null);
  const [enteredFromLogin, setEnteredFromLogin] = useState(false);

  const syncedAccountUidRef = useRef<string | null>(null);
  const onIdentitySwitchRef = useRef(onIdentitySwitch);
  onIdentitySwitchRef.current = onIdentitySwitch;

  const authReady =
    isTelegramMode || Boolean(webUser?.emailVerified) || Boolean(guestUser);
  const prevAuthReadyRef = useRef(authReady);

  useEffect(() => {
    if (authReady && !prevAuthReadyRef.current && !isTelegramMode) {
      setEnteredFromLogin(true);
    }
    prevAuthReadyRef.current = authReady;
  }, [authReady, isTelegramMode]);

  // Web student auth. Never subscribed inside Telegram.
  useEffect(() => {
    if (isTelegramMode) return;
    return subscribeFirebaseAuth((user) => {
      setAuthActionError(null);
      setWebUser(user);
      setAuthChecked(true);
      if (user) {
        signOutGuest();
        setGuestUser(null);
      }
      if (!user) syncedAccountUidRef.current = null;
      const { switched } = setWebStudentUid(user?.uid ?? null);
      if (switched) {
        onIdentitySwitchRef.current(Boolean(user?.emailVerified));
      }
    });
  }, [isTelegramMode]);

  // Create or link Worker student account once per verified uid, and sync authoritative profile fields.
  useEffect(() => {
    if (isTelegramMode || !webUser?.emailVerified) return;
    if (syncedAccountUidRef.current === webUser.uid) return;
    const expectedUid = webUser.uid;
    syncedAccountUidRef.current = expectedUid;
    syncStudentAccount()
      .then((profile) => {
        if (!profile) return;
        setWebUser((prev) => {
          if (!prev || prev.uid !== expectedUid) return prev;
          const nextName = profile.name?.trim() || prev.name;
          const nextPic = profile.picture ?? prev.picture;
          if (nextName === prev.name && nextPic === prev.picture) return prev;
          return { ...prev, name: nextName, picture: nextPic };
        });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.code === 'EMAIL_VERIFICATION_REQUIRED') {
          syncedAccountUidRef.current = null;
          setWebUser((prev) => (prev ? { ...prev, emailVerified: false } : prev));
        }
      });
  }, [isTelegramMode, webUser]);

  const refreshTelegramContext = useCallback(() => {
    const tgWin = (window as unknown as TelegramWebAppWindow).Telegram?.WebApp;
    try {
      tgWin?.ready?.();
      tgWin?.expand?.();
    } catch {
      // ignore if outside Telegram
    }
    const freshCtx = getTelegramContext();
    if (freshCtx.user) setTelegramUser(freshCtx.user);
    const hasInit = Boolean(freshCtx.initData);
    setHasTelegramInitData(hasInit);
    if (hasInit) setTelegramApiAuthFailed(false);
    const { switched } = syncBrowserStudentIdentity();
    if (switched) {
      onIdentitySwitchRef.current(true);
    }
    return freshCtx;
  }, []);

  useEffect(() => {
    if (!isTelegramMode) return;
    const onSdkReady = () => {
      refreshTelegramContext();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshTelegramContext();
    };
    window.addEventListener('primequiz:telegram-sdk-ready', onSdkReady);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onSdkReady);
    return () => {
      window.removeEventListener('primequiz:telegram-sdk-ready', onSdkReady);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onSdkReady);
    };
  }, [isTelegramMode, refreshTelegramContext]);

  const handleWebSignOut = useCallback(() => {
    setAuthActionError(null);
    void signOutFirebase().catch((err) => {
      setAuthActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not sign out right now. Please try again.'
      );
    });
  }, []);

  const handleWebVerified = useCallback((user: WebStudentUser) => {
    setAuthActionError(null);
    signOutGuest();
    setGuestUser(null);
    setWebUser(user);
    setAuthChecked(true);
    setWebStudentUid(user.uid);
  }, []);

  const handleGuestLogin = useCallback((name: string) => {
    setAuthActionError(null);
    const { guest } = signInAsGuest(name);
    setGuestUser(guest);
    onIdentitySwitchRef.current(true);
  }, []);

  const handleGuestSignOut = useCallback(() => {
    setAuthActionError(null);
    signOutGuest();
    setGuestUser(null);
    onIdentitySwitchRef.current(false);
  }, []);

  const reportTelegramAuthFailure = useCallback(() => {
    if (isTelegramMode) {
      setTelegramApiAuthFailed(true);
    }
  }, [isTelegramMode]);

  const clearGuestStateForReset = useCallback(() => {
    setGuestUser(null);
  }, []);

  const telegramIdentityUnavailable =
    isTelegramMode && (!hasTelegramInitData || telegramApiAuthFailed);

  return {
    isTelegramMode,
    telegramUser,
    setTelegramUser,
    hasTelegramInitData,
    setHasTelegramInitData,
    telegramIdentityUnavailable,
    reportTelegramAuthFailure,
    refreshTelegramContext,
    webUser,
    guestUser,
    clearGuestStateForReset,
    authChecked,
    authReady,
    enteredFromLogin,
    authActionError,
    clearAuthActionError: () => setAuthActionError(null),
    handleWebSignOut,
    handleWebVerified,
    handleGuestLogin,
    handleGuestSignOut,
  };
}
