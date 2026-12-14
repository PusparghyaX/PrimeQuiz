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
import { Login, type AuthSyncError } from './components/Login';
import { NotifyHost } from './components/NotifyHost';
import {
  clearPendingProfile,
  isFirebaseConfigured,
  readPendingProfile,
  subscribeFirebaseAuth,
} from './firebase';
import { toastError } from './lib/notify';
import { loadWorkspaceCache, saveWorkspaceCache } from './lib/workspaceCache';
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
    <div className="min-h-dvh bg-pq-paper dark:bg-pq-dark-paper flex flex-col items-center justify-center px-4" role="status" aria-busy="true" aria-label="Loading PrimeQuiz">
      <img src="/icon.svg" alt="" className="animate-fade-in w-12 h-12 rounded-xl ring-1 ring-stone-200 dark:ring-stone-800" draggable={false} />
      <p className="mt-4 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
        Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
      </p>
      <span
        aria-hidden="true"
        className="loading-delayed mt-6 w-5 h-5 rounded-full border-2 border-teal-700/30 dark:border-teal-500/30 border-t-teal-700 dark:border-t-teal-500 animate-spin"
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
  // Cache-first (stale-while-revalidate): render last saved data instantly
  // on open, refresh in the background below and swap in fresh data.
  // Cache is keyed by teacher id, so another account never sees it.
  const [initialCache] = useState(() => loadWorkspaceCache(teacher.id));
  const [batches, setBatches] = useState<Batch[]>(initialCache?.batches ?? []);
  const [exams, setExams] = useState<Exam[]>(initialCache?.exams ?? []);
  const [overview, setOverview] = useState<OverviewResponse | null>(
    initialCache?.overview ?? null
  );
  // Which batch the loaded overview belongs to: after a batch switch the
  // previous batch's analytics must not show under the new batch while
  // the refetch is in flight.
  const [overviewBatchId, setOverviewBatchId] = useState<string | null>(
    initialCache ? initialCache.overviewBatchId : null
  );
  const [activeBatchId, setActiveBatchId] = useState('');
  // Skeleton only on first-ever load; with a cache the old data shows.
  const [loading, setLoading] = useState(!initialCache);
  const [loadError, setLoadError] = useState('');
  // Latest callbacks in refs: loadWorkspace must keep a stable identity.
  // Previously a new onLogout prop on every App render recreated
  // loadWorkspace, the effect refired as an overview-only load and ABORTED
  // the in-flight first full load — batches/exams stayed [] ("No exams")
  // while the overview arrived. That was the intermittent empty dashboard.
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;
  const batchesRef = useRef(batches);
  batchesRef.current = batches;
  const examsRef = useRef(exams);
  examsRef.current = exams;

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const hasLoadedRef = useRef(Boolean(initialCache));
  const loadWorkspace = useCallback(async (overviewOnly = false) => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    // Skeleton only on the very first load; refreshes/batch switches keep
    // the current screen visible and swap data in place (no flash/jank).
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const qs = activeBatchId ? `?batchId=${encodeURIComponent(activeBatchId)}` : '';
      if (overviewOnly && hasLoadedRef.current) {
        // Only the overview is batch-scoped; batches/exams don't change.
        const overviewRes = await apiRequest<OverviewResponse>(`/api/teacher/overview${qs}`, {
          signal: controller.signal,
        });
        if (seq !== loadSeqRef.current) return;
        setOverview(overviewRes);
        setOverviewBatchId(activeBatchId);
        setLoadError('');
        saveWorkspaceCache({
          teacherId: teacher.id,
          batches: batchesRef.current,
          exams: examsRef.current,
          overview: overviewRes,
          overviewBatchId: activeBatchId,
        });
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
      if (seq !== loadSeqRef.current) return; // superseded by a newer load
      const nextBatches = batchesRes.batches || [];
      setBatches(nextBatches);
      setExams(examsRes.exams || []);
      setOverview(overviewRes);
      setOverviewBatchId(activeBatchId);
      setLoadError('');
      hasLoadedRef.current = true;
      saveWorkspaceCache({
        teacherId: teacher.id,
        batches: nextBatches,
        exams: examsRes.exams || [],
        overview: overviewRes,
        overviewBatchId: activeBatchId,
      });
      // A stale batch filter (deleted batch / other account) must not hide
      // every exam behind an empty list.
      if (activeBatchId && !nextBatches.some((b) => b.id === activeBatchId)) {
        setActiveBatchId('');
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        onLogoutRef.current();
        return;
      }
      // Never present a failed fetch as "No exams": keep an explicit
      // error state with retry until a load succeeds.
      const message = err instanceof Error ? err.message : 'Failed to load dashboard';
      // Background refresh failed but cached/previous data is on screen:
      // keep showing it (never fake-empty), just toast. The error banner
      // with Retry is only for when there is nothing to show.
      if (hasLoadedRef.current) {
        toastError(message);
      } else {
        setLoadError(message);
        toastError(message);
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [activeBatchId, teacher.id]);

  useEffect(() => {
    prefetchAllRoutesOnIdle();
  }, []);

  const firstLoadRef = useRef(true);
  useEffect(() => {
    if (firstLoadRef.current) {
      firstLoadRef.current = false;
      void loadWorkspace();
    } else {
      void loadWorkspace(true);
    }
  }, [loadWorkspace]);

  const overviewForBatch = overviewBatchId === activeBatchId ? overview : null;

  return (
    <DashboardLayout
      teacher={teacher}
      batches={batches}
      activeBatchId={activeBatchId}
      onSelectBatch={setActiveBatchId}
      recentAttempts={overviewForBatch?.recentAttempts || []}
      onLogout={onLogout}
    >
      {loadError && !loading ? (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300">
          <span>Could not load your data. {loadError}</span>
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="shrink-0 font-semibold underline underline-offset-2 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : null}
      <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route
          path="/"
          element={
            <HomePage
              overview={overviewForBatch}
              loading={loading || overviewForBatch === null}
              batches={batches}
              exams={exams}
              botUsername={botUsername}
              appShortName={appShortName}
              activeBatchId={activeBatchId}
              onSelectBatch={setActiveBatchId}
              onRefresh={() => void loadWorkspace()}
            />
          }
        />
        <Route
          path="/exams"
          element={
            <ExamsPage
              loading={loading}
              exams={exams}
              batches={batches}
              activeBatchId={activeBatchId}
              botUsername={botUsername}
              appShortName={appShortName}
              onRefresh={() => void loadWorkspace()}
            />
          }
        />
        <Route
          path="/results"
          element={
            <ResultsPage
              teacherId={teacher.id}
              loading={loading}
              exams={exams}
              activeBatchId={activeBatchId}
              onRefresh={() => void loadWorkspace()}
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
  // Profile-sync failure after a successful Firebase sign-in. Surfaced
  // on the Login screen (with retry / verification actions) instead of
  // leaving it busy forever or showing a previous teacher's workspace.
  const [authSyncError, setAuthSyncError] = useState<AuthSyncError | null>(null);
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);
  const [teacher, setTeacher] = useState<TeacherProfile | null>(initialCache?.teacher ?? null);
  const [botUsername, setBotUsername] = useState(initialCache?.botUsername ?? 'PrimeQuiz_Bot');
  const [appShortName, setAppShortName] = useState(initialCache?.appShortName ?? 'app');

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
      let syncedUid: string | null = null;
      const unsub = subscribeFirebaseAuth(async (fbUser) => {
        if (!active) return;
        // The password-reset page handles its own flow; a signed-in
        // session must not yank the teacher into the workspace from there.
        if (window.location.pathname.startsWith('/auth-recovery')) {
          setBooting(false);
          return;
        }
        if (!fbUser) {
          syncedUid = null;
          await hydrateExistingSession();
          return;
        }
        // A different teacher signing in on this device must never see
        // the previous teacher's cached workspace while syncing (or if
        // sync fails). Same-email cache stays for instant refresh.
        const cached = getCachedTeacherSession();
        if (
          cached &&
          fbUser.email &&
          cached.teacher.email.toLowerCase() !== fbUser.email.toLowerCase()
        ) {
          setCachedTeacherSession(null);
          if (active) setTeacher(null);
        }
        if (fbUser.uid === syncedUid) {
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
              // Only a pending registration may set the name. On an
              // ordinary login send no name at all, so the name saved in
              // Settings (D1) is never overwritten by the Firebase
              // displayName or, when that is empty, the email prefix.
              name: pending?.name || undefined,
              name_source: pending?.name ? 'registration' : undefined,
              // Only send institute when registration provided one, so an
              // existing teacher's institute is never blanked on re-login.
              institute_name: pending?.instituteName || undefined,
            }),
          });
          syncedUid = fbUser.uid;
          if (active) setAuthSyncError(null);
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
          const code = (err as { code?: string })?.code;
          const message =
            err instanceof Error ? err.message : 'Could not finish signing in. Please try again.';
          if (active) {
            // Never keep a (possibly previous teacher's) workspace up
            // after a failed sync, and always tell Login why.
            setTeacher(null);
            setAuthSyncError({
              message:
                code === 'EMAIL_VERIFICATION_REQUIRED'
                  ? 'Verify your email to continue. We need to confirm this email belongs to you before linking your existing PrimeQuiz data.'
                  : message,
              code,
              email,
            });
          }
          setCachedTeacherSession(null);
          if (status === 401 && code !== 'EMAIL_VERIFICATION_REQUIRED') {
            await clearAllAuthSessions();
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
    // syncRetryNonce: manual retry from Login re-runs the subscription,
    // which re-syncs the still-signed-in Firebase user.
  }, [syncRetryNonce]);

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
    setAuthSyncError(null);
    setLeaving(true);
    const started = Date.now();
    await clearAllAuthSessions();
    // Let the fade-out finish (180ms) before swapping screens so logout
    // doesn't jump-cut; clearing is usually faster than the transition.
    const wait = 180 - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    setTeacher(null);
    setLeaving(false);
  }, []);

  const stableLogout = useCallback(() => {
    void handleLogout();
  }, [handleLogout]);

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
                  key={teacher.id}
                  teacher={teacher}
                  botUsername={botUsername}
                  appShortName={appShortName}
                  onTeacherChange={handleTeacherChange}
                  onLogout={stableLogout}
                />
                </div>
              ) : (
                <div key="login" className="animate-auth-in">
                <Login
                  syncError={authSyncError}
                  onRetrySync={() => {
                    setAuthSyncError(null);
                    setSyncRetryNonce((n) => n + 1);
                  }}
                  onAuthenticated={(t, bot, shortName) => {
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
                  }}
                />
                </div>
              )
            }
          />
        </Routes>
        </Suspense>
    </BrowserRouter>
  );
}
