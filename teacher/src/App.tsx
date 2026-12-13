import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import {
  apiRequest,
  clearAllAuthSessions,
  getCachedTeacherSession,
  getSessionToken,
  setCachedTeacherSession,
  setUnauthorizedHandler,
  setSessionToken,
} from './api';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { Login } from './components/Login';
import { NotifyHost } from './components/NotifyHost';
import {
  clearPendingProfile,
  isFirebaseConfigured,
  readPendingProfile,
  subscribeFirebaseAuth,
} from './firebase';
import { toastError } from './lib/notify';
import { initTheme } from './lib/theme';
import {
  loadAuthRecoveryPage,
  loadExamsPage,
  loadHomePage,
  loadPublicInfoPage,
  loadResultsPage,
  loadSettingsPage,
  loadTelegramReviewPage,
  prefetchAllRoutesOnIdle,
} from './lib/preload';
// Route-level code splitting: each page (and its heavy deps like KaTeX via
// MathText) loads on demand; nav prefetches chunks so switches are instant.
const AuthRecoveryPage = lazy(loadAuthRecoveryPage);
const ExamsPage = lazy(loadExamsPage);
const HomePage = lazy(loadHomePage);
const PublicInfoPage = lazy(loadPublicInfoPage);
const ResultsPage = lazy(loadResultsPage);
const SettingsPage = lazy(loadSettingsPage);
const TelegramReviewPage = lazy(loadTelegramReviewPage);

// Route chunks are prefetched on nav hover/idle, so this almost never
// shows; when it does, a quiet delayed spinner beats a generic skeleton
// that doesn't match the destination page (fake-skeleton flash).
function PageFallback() {
  return (
    <div className="loading-delayed flex justify-center py-16" role="status" aria-label="Loading">
      <span className="w-6 h-6 rounded-full border-2 border-teal-700/30 dark:border-teal-500/30 border-t-teal-700 dark:border-t-teal-500 animate-spin" />
    </div>
  );
}

// Session-restore screen: branded and calm instead of a shimmering
// skeleton page. Only shown when there is no cached teacher to render.
function BootScreen() {
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center bg-[#FAF9F6] dark:bg-[#0B0D10] px-4">
      <img src="/icon.svg" alt="" className="w-14 h-14 rounded-2xl shadow-xs" draggable={false} />
      <p className="mt-3 text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
        Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
      </p>
      <span
        aria-hidden="true"
        className="loading-delayed mt-5 w-5 h-5 rounded-full border-2 border-teal-700/30 dark:border-teal-500/30 border-t-teal-700 dark:border-t-teal-500 animate-spin"
      />
    </div>
  );
}
import type { Batch, Exam, OverviewResponse, TeacherProfile } from './types';

function AuthenticatedWorkspace({
  teacher,
  botUsername,
  appShortName,
  onTeacherChange,
  onLogout,
}: {
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  onTeacherChange: (t: TeacherProfile) => void;
  onLogout: () => void;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [activeBatchId, setActiveBatchId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  // Track whether full workspace data (batches + exams + overview) has ever
  // completed so batch switches never abort or skip the initial full fetch.
  const hasCoreDataRef = useRef(false);

  const loadWorkspace = useCallback(async (overviewOnly = false) => {
    const fetchOverviewOnly = overviewOnly && hasCoreDataRef.current;
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    if (!hasCoreDataRef.current) setLoading(true);
    setLoadError(null);

    try {
      const qs = activeBatchId ? `?batchId=${encodeURIComponent(activeBatchId)}` : '';
      if (fetchOverviewOnly) {
        const overviewRes = await apiRequest<OverviewResponse>(`/api/teacher/overview${qs}`, {
          signal: controller.signal,
        });
        if (seq !== loadSeqRef.current) return;
        setOverview(overviewRes);
        return;
      }

      const [batchesRes, examsRes, overviewRes] = await Promise.all([
        apiRequest<{ batches: Batch[] }>('/api/teacher/batches', {
          signal: controller.signal,
        }),
        apiRequest<{ exams: Exam[] }>('/api/teacher/exams', { signal: controller.signal }),
        apiRequest<OverviewResponse>(`/api/teacher/overview${qs}`, {
          signal: controller.signal,
        }),
      ]);
      if (seq !== loadSeqRef.current) return;
      setBatches(batchesRes.batches || []);
      setExams(examsRes.exams || []);
      setOverview(overviewRes);
      hasCoreDataRef.current = true;
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        onLogoutRef.current();
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to load dashboard';
      setLoadError(message);
      toastError(message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [activeBatchId]);

  useEffect(() => {
    prefetchAllRoutesOnIdle();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    void loadWorkspace(hasCoreDataRef.current);
  }, [loadWorkspace]);

  const handleRefresh = useCallback(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  return (
    <DashboardLayout
      teacher={teacher}
      batches={batches}
      activeBatchId={activeBatchId}
      onSelectBatch={setActiveBatchId}
      recentAttempts={overview?.recentAttempts || []}
      onLogout={onLogout}
    >
      {loadError && (
        <div
          role="alert"
          className="mb-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/35 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
        >
          <span className="font-medium truncate">
            Could not load latest data: {loadError}
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            className="shrink-0 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-[#14171D] px-2.5 py-1 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
      <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route
          path="/"
          element={
            <HomePage
              overview={overview}
              loading={loading}
              batches={batches}
              exams={exams}
              botUsername={botUsername}
              appShortName={appShortName}
              activeBatchId={activeBatchId}
              onSelectBatch={setActiveBatchId}
              onRefresh={handleRefresh}
            />
          }
        />
        <Route
          path="/exams"
          element={
            <ExamsPage
              exams={exams}
              batches={batches}
              activeBatchId={activeBatchId}
              botUsername={botUsername}
              appShortName={appShortName}
              loading={loading}
              onRefresh={handleRefresh}
            />
          }
        />
        <Route
          path="/results"
          element={
            <ResultsPage
              exams={exams}
              activeBatchId={activeBatchId}
              workspaceLoading={loading}
              onRefresh={handleRefresh}
            />
          }
        />
        <Route
          path="/settings"
          element={
            <SettingsPage
              teacher={teacher}
              botUsername={botUsername}
              appShortName={appShortName}
              onProfileUpdated={onTeacherChange}
              onLogout={onLogout}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </DashboardLayout>
  );
}

export default function App() {
  const initialToken = getSessionToken();
  // Cache is cleared on logout/401, so a cached teacher means "was signed
  // in on this device": render the workspace immediately and validate in
  // the background instead of flashing a skeleton/login on every refresh.
  // (Firebase sessions have no legacy token, so gating this on the token
  // forced the boot skeleton for every Firebase teacher.)
  const initialCache = getCachedTeacherSession();
  const [booting, setBooting] = useState(
    !initialCache && (Boolean(initialToken) || isFirebaseConfigured)
  );
  const [leaving, setLeaving] = useState(false);
  const [teacher, setTeacher] = useState<TeacherProfile | null>(initialCache?.teacher ?? null);
  const [botUsername, setBotUsername] = useState(initialCache?.botUsername ?? 'PrimeQuiz_Bot');
  const [appShortName, setAppShortName] = useState(initialCache?.appShortName ?? 'app');

  const syncedUidRef = useRef<string | null>(null);
  const logoutInFlightRef = useRef(false);

  useEffect(() => {
    initTheme();
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrateExistingSession() {
      const token = getSessionToken();
      if (!token) {
        if (active) {
          setTeacher(null);
          setBooting(false);
        }
        return;
      }
      try {
        const res = await apiRequest<{
          token?: string;
          teacher: TeacherProfile;
          botUsername?: string;
          appShortName?: string;
        }>('/api/auth/me');
        if (res.token) {
          setSessionToken(res.token);
        }
        const nextBot = res.botUsername || 'PrimeQuiz_Bot';
        const nextShort = res.appShortName || 'app';
        setCachedTeacherSession({
          teacher: res.teacher,
          botUsername: nextBot,
          appShortName: nextShort,
        });
        if (active) {
          setTeacher(res.teacher);
          setBotUsername(nextBot);
          setAppShortName(nextShort);
        }
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 401 || status === 404) {
          await clearAllAuthSessions();
          if (active) setTeacher(null);
        } else if (active && !getCachedTeacherSession()) {
          // Transient error with no cached profile — keep token intact and show sign-in fallback
          setTeacher(null);
        }
      } finally {
        if (active) setBooting(false);
      }
    }

    if (isFirebaseConfigured) {
      // Sync each Firebase user once per sign-in; token refreshes for the
      // same uid must not re-sync (it would overwrite profile edits made
      // in Settings with the Firebase displayName).
      const unsub = subscribeFirebaseAuth(async (fbUser) => {
        if (!active) return;
        // The password-reset page handles its own flow; a signed-in
        // session must not yank the teacher into the workspace from there.
        if (window.location.pathname.startsWith('/auth-recovery')) {
          setBooting(false);
          return;
        }
        if (!fbUser) {
          syncedUidRef.current = null;
          await hydrateExistingSession();
          return;
        }
        if (fbUser.uid === syncedUidRef.current) {
          setBooting(false);
          return;
        }
        const email = fbUser.email || '';
        const pending = email ? readPendingProfile(email) : null;
        try {
          const synced = await apiRequest<{
            teacher: TeacherProfile;
            botUsername?: string;
            appShortName?: string;
          }>('/api/teacher/sync-profile', {
            method: 'POST',
            body: JSON.stringify({
              name:
                pending?.name ||
                fbUser.displayName ||
                email.split('@')[0] ||
                'Teacher',
              // Only send institute when registration provided one, so an
              // existing teacher's institute is never blanked on re-login.
              institute_name: pending?.instituteName || undefined,
            }),
          });
          syncedUidRef.current = fbUser.uid;
          if (email) clearPendingProfile(email);
          const nextBot = synced.botUsername || 'PrimeQuiz_Bot';
          const nextShort = synced.appShortName || 'app';
          setCachedTeacherSession({
            teacher: synced.teacher,
            botUsername: nextBot,
            appShortName: nextShort,
          });
          if (active) {
            setTeacher(synced.teacher);
            setBotUsername(nextBot);
            setAppShortName(nextShort);
          }
        } catch (err) {
          const status = (err as { status?: number })?.status;
          if (status === 401) {
            syncedUidRef.current = null;
            await clearAllAuthSessions();
            if (active) setTeacher(null);
          } else if (active && !getCachedTeacherSession()) {
            // Surface backend sync failure when there is no cached workspace
            // to display instead of hanging silently.
            toastError(err instanceof Error ? err.message : 'Unable to sync teacher profile');
          }
        } finally {
          if (active) setBooting(false);
        }
      });
      return () => {
        active = false;
        unsub();
      };
    }

    void hydrateExistingSession();
    return () => {
      active = false;
    };
  }, []);

  const handleTeacherChange = useCallback(
    (nextTeacher: TeacherProfile) => {
      setTeacher(nextTeacher);
      setCachedTeacherSession({
        teacher: nextTeacher,
        botUsername,
        appShortName,
      });
    },
    [botUsername, appShortName]
  );

  const handleLogout = useCallback(async () => {
    if (logoutInFlightRef.current) return;
    logoutInFlightRef.current = true;
    syncedUidRef.current = null;
    setLeaving(true);
    const started = Date.now();
    try {
      await clearAllAuthSessions();
      // Let the fade-out finish (180ms) before swapping screens so logout
      // doesn't jump-cut; clearing is usually faster than the transition.
      const wait = 180 - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      setTeacher(null);
    } finally {
      setLeaving(false);
      logoutInFlightRef.current = false;
    }
  }, []);

  const handleLogoutClick = useCallback(() => {
    void handleLogout();
  }, [handleLogout]);

  const handleAuthenticated = useCallback(
    (t: TeacherProfile, bot?: string, shortName?: string, firebaseUid?: string) => {
      if (firebaseUid) {
        syncedUidRef.current = firebaseUid;
      }
      const nextBot = bot || botUsername;
      const nextShort = shortName || appShortName;
      setTeacher(t);
      setBotUsername(nextBot);
      setAppShortName(nextShort);
      setCachedTeacherSession({
        teacher: t,
        botUsername: nextBot,
        appShortName: nextShort,
      });
    },
    [botUsername, appShortName]
  );

  // Central 401 handling: any authenticated API call that returns 401
  // (expired/revoked session) signs the teacher out immediately.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void handleLogout();
    });
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  return (
    <BrowserRouter>
        <NotifyHost />
        <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/privacy" element={<PublicInfoPage kind="privacy" />} />
          <Route path="/terms" element={<PublicInfoPage kind="terms" />} />
          <Route path="/contact" element={<PublicInfoPage kind="contact" />} />
          <Route path="/auth-recovery" element={<AuthRecoveryPage />} />
          <Route path="/telegram/review" element={<TelegramReviewPage />} />
          <Route
            path="/*"
            element={
              booting && !teacher ? (
                <div key="boot" className="animate-auth-in">
                  <BootScreen />
                </div>
              ) : teacher ? (
                <div key="app" className={`animate-fade-in ${leaving ? 'auth-leaving' : 'auth-present'}`}>
                <AuthenticatedWorkspace
                  teacher={teacher}
                  botUsername={botUsername}
                  appShortName={appShortName}
                  onTeacherChange={handleTeacherChange}
                  onLogout={handleLogoutClick}
                />
                </div>
              ) : (
                <div key="login" className="animate-auth-in">
                <Login onAuthenticated={handleAuthenticated} />
                </div>
              )
            }
          />
        </Routes>
        </Suspense>
    </BrowserRouter>
  );
}
