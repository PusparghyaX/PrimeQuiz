import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import {
  apiRequest,
  clearAllAuthSessions,
  getCachedTeacherSession,
  setCachedTeacherSession,
  setUnauthorizedHandler,
} from './api';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { Login, type AuthSyncError } from './components/Login';
import { NotifyHost } from './components/NotifyHost';
import { ExamReviewSkeleton, HomeSkeleton } from './components/ui/Skeletons';
import {
  clearPendingProfile,
  getFirebaseIdToken,
  isFirebaseConfigured,
  readPendingProfile,
  subscribeFirebaseAuth,
} from './firebase';
import { isTransientAuthError, retryTransient } from './lib/authSync';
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
  loadExamReviewPage,
  prefetchAllRoutesOnIdle,
  prefetchRoute,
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
const ExamReviewPage = lazy(loadExamReviewPage);

// Route chunks are prefetched on nav hover/idle, so this almost never
// shows; when it does, a quiet delayed spinner beats a generic skeleton
// that doesn't match the destination page (fake-skeleton flash).
function PageFallback() {
  return (
    <div className="min-h-[40vh] flex flex-col items-center justify-center py-20" role="status" aria-label="Loading">
      <span className="w-7 h-7 rounded-full border-[2.5px] border-[var(--accent)]/25 border-t-[var(--accent)] animate-spin" />
    </div>
  );
}

function ReviewRouteFallback() {
  return (
    <div className="min-h-dvh bg-[var(--bg-grouped)]">
      <div className="max-w-3xl mx-auto px-3 py-3 sm:py-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display font-bold text-[var(--ink)]">
            <img src="/icon.svg" alt="" className="w-8 h-8 rounded-[8px]" /> PrimeQuiz
          </div>
          <div className="skeleton-bar h-[40px] w-24 rounded-[8px]" />
        </div>
        <ExamReviewSkeleton label="Loading review" />
      </div>
    </div>
  );
}

// Session-restore screen: calm launch screen matching index.html #pq-boot.
function BootScreen() {
  return (
    <div
      className="min-h-dvh bg-[var(--canvas)] flex flex-col items-center justify-center px-4"
      role="status"
      aria-busy="true"
      aria-label="Loading PrimeQuiz"
    >
      <img
        src="/icon.svg"
        alt=""
        className="w-14 h-14 rounded-[14px] shadow-[var(--shadow-md)] ring-1 ring-black/5 dark:ring-white/10"
        draggable={false}
      />
      <p className="mt-[14px] font-[family-name:var(--font-display)] text-[19px] font-bold tracking-[-0.03em] text-[var(--ink)]">
        PrimeQuiz
      </p>
      <span
        aria-hidden="true"
        className="mt-[22px] w-[30px] h-[30px] rounded-full border-[2.5px] border-[var(--accent)]/22 border-t-[var(--accent)] animate-spin"
      />
    </div>
  );
}
import type { Batch, Exam, OverviewResponse, TeacherProfile } from './types';

function AuthenticatedWorkspace({
  teacher,
  botUsername,
  appShortName,
  studentAppUrl,
  studentAppUrlConfigured,
  onTeacherChange,
  onLogout,
}: {
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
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
  // the in-flight first full load - batches/exams stayed [] ("No exams")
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
  const location = useLocation();

  return (
    <DashboardLayout
      teacher={teacher}
      batches={batches}
      exams={exams}
      activeBatchId={activeBatchId}
      onSelectBatch={setActiveBatchId}
      recentAttempts={overviewForBatch?.recentAttempts || []}
      onLogout={onLogout}
    >
      {loadError && !loading ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-[11px] border border-[var(--crimson)]/25 bg-[var(--crimson-tint)] px-4 py-3.5 text-[13.5px] text-[var(--crimson)]">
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
      {/* Home gets its real skeleton immediately if its chunk is still
          loading, so the sign-in handover is never a blank panel. */}
      <Suspense fallback={location.pathname === '/' ? <HomeSkeleton /> : <PageFallback />}>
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
              studentAppUrl={studentAppUrl}
              studentAppUrlConfigured={studentAppUrlConfigured}
              timezone={teacher.timezone}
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
              teacherId={teacher.id}
              loading={loading}
              exams={exams}
              batches={batches}
              activeBatchId={activeBatchId}
              botUsername={botUsername}
              appShortName={appShortName}
              studentAppUrl={studentAppUrl}
              studentAppUrlConfigured={studentAppUrlConfigured}
              timezone={teacher.timezone}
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
              timezone={teacher.timezone}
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
  // Cache is cleared on logout/401, so a cached teacher means "was signed
  // in on this device": render the workspace immediately and validate in
  // the background instead of flashing a skeleton/login on every refresh.
  // The worker session cookie is HttpOnly, so its presence cannot be
  // checked here; without a cache we boot-probe the session instead.
  const initialCache = getCachedTeacherSession();
  // Show the login form immediately when there is no cached session;
  // the session probe runs in the background and swaps to the
  // workspace if it finds a live session. Blocking on the probe
  // left slow networks staring at a splash for many seconds.
  const [booting, setBooting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Profile-sync failure after a successful Firebase sign-in. Surfaced
  // on the Login screen (with retry / verification actions) instead of
  // leaving it busy forever or showing a previous teacher's workspace.
  const [authSyncError, setAuthSyncError] = useState<AuthSyncError | null>(null);
  // Profile sync in flight after a Firebase sign-in (or a restored
  // session). Login shows its loading state for this leg too, instead
  // of sitting static while the workspace is fetched.
  const [authSyncing, setAuthSyncing] = useState(false);
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);
  const [teacher, setTeacher] = useState<TeacherProfile | null>(initialCache?.teacher ?? null);
  const [botUsername, setBotUsername] = useState(initialCache?.botUsername ?? 'PrimeQuiz_Bot');
  const [appShortName, setAppShortName] = useState(initialCache?.appShortName ?? 'app');
  const [studentAppUrl, setStudentAppUrl] = useState<string | undefined>(
    initialCache?.studentAppUrl
  );
  const [studentAppUrlConfigured, setStudentAppUrlConfigured] = useState<boolean | undefined>(
    initialCache?.studentAppUrlConfigured
  );

  useEffect(() => {
    initTheme();
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrateExistingSession() {
      // No Firebase user: the HttpOnly worker session cookie (if any) is
      // the only credential left, so probe it. A 401 simply means there
      // is no cookie session and the Login screen should show.
      try {
        const res = await retryTransient(
          () =>
            apiRequest<{
              teacher: TeacherProfile;
              botUsername?: string;
              appShortName?: string;
              studentAppUrl?: string;
              studentAppUrlConfigured?: boolean;
            }>('/api/auth/me'),
          { onRetry: async () => void (await getFirebaseIdToken(true)) }
        );
        const nextBot = res.botUsername || 'PrimeQuiz_Bot';
        const nextShort = res.appShortName || 'app';
        setCachedTeacherSession({
          teacher: res.teacher,
          botUsername: nextBot,
          appShortName: nextShort,
          studentAppUrl: res.studentAppUrl,
          studentAppUrlConfigured: res.studentAppUrlConfigured,
        });
        if (active) {
          setTeacher(res.teacher);
          setBotUsername(nextBot);
          setAppShortName(nextShort);
          setStudentAppUrl(res.studentAppUrl);
          setStudentAppUrlConfigured(res.studentAppUrlConfigured);
        }
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 401 || status === 404) {
          // No live cookie session: drop any stale cached workspace so a
          // previous teacher is never shown to the next person here.
          setCachedTeacherSession(null);
          if (active) setTeacher(null);
        } else if (active && !getCachedTeacherSession()) {
          // Transient error with no cached profile: show sign-in fallback.
          // The cookie itself is untouched and may work on retry.
          setTeacher(null);
        }
      } finally {
        if (active) setBooting(false);
      }
    }

    if (isFirebaseConfigured) {
      // Sync each Firebase identity once per sign-in; plain token
      // refreshes must not re-sync (it would overwrite profile edits made
      // in Settings with the Firebase displayName). The key includes the
      // linked providers, name, picture and verified state, so linking
      // Google or verifying the email does re-sync once.
      let syncedKey: string | null = null;
      let syncingKey: string | null = null;
      // Newest identity seen. Linking Google mid-sync starts a second
      // sync with a fresher token; the older sync finishing last must
      // not overwrite its result (or surface its now-stale error).
      let latestSyncKey: string | null = null;
      const unsub = subscribeFirebaseAuth(async (fbUser) => {
        if (!active) return;
        // The password-reset page handles its own flow; a signed-in
        // session must not yank the teacher into the workspace from there.
        if (window.location.pathname.startsWith('/auth-recovery')) {
          setBooting(false);
          setAuthSyncing(false);
          return;
        }
        if (!fbUser) {
          syncedKey = null;
          latestSyncKey = null;
          setAuthSyncing(false);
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
        const syncKey = [
          fbUser.uid,
          fbUser.emailVerified ? 'verified' : 'unverified',
          fbUser.displayName || '',
          fbUser.photoURL || '',
          fbUser.providerData.map((p) => p.providerId).sort().join(','),
        ].join('|');
        if (syncKey === syncedKey) {
          setBooting(false);
          setAuthSyncing(false);
          return;
        }
        if (syncKey === syncingKey) return;
        syncingKey = syncKey;
        latestSyncKey = syncKey;
        if (active) setAuthSyncing(true);
        // Warm the dashboard chunk during the sync wait so the
        // workspace (or its skeleton) paints the moment sync lands.
        prefetchRoute('/');
        const email = fbUser.email || '';
        const pending = email ? readPendingProfile(email) : null;
        try {
          // Cold reopen / resume from recent apps: the first sync often
          // races a waking network or a transient Worker/D1 503 ("Could
          // not load your account"). Retry silently with backoff,
          // force-refreshing the Firebase token before each retry, so a
          // stale token or hiccup never surfaces on the Login screen.
          const synced = await retryTransient(
            () =>
              apiRequest<{
                teacher: TeacherProfile;
                botUsername?: string;
                appShortName?: string;
                studentAppUrl?: string;
                studentAppUrlConfigured?: boolean;
              }>('/api/teacher/sync-profile', {
                method: 'POST',
                body: JSON.stringify({
                  // Only a pending registration may set the name. On an
                  // ordinary login send no name at all, so the name saved
                  // in Settings (D1) is never overwritten by the Firebase
                  // displayName or, when that is empty, the email prefix.
                  name: pending?.name || undefined,
                  name_source: pending?.name ? 'registration' : undefined,
                  // Only send institute when registration provided one, so
                  // an existing institute is never blanked on re-login.
                  institute_name: pending?.instituteName || undefined,
                }),
              }),
            { onRetry: async () => void (await getFirebaseIdToken(true)) }
          );
          if (syncKey !== latestSyncKey) return;
          syncedKey = syncKey;
          if (active) setAuthSyncError(null);
          if (email) clearPendingProfile(email);
          const nextBot = synced.botUsername || 'PrimeQuiz_Bot';
          const nextShort = synced.appShortName || 'app';
          setCachedTeacherSession({
            teacher: synced.teacher,
            botUsername: nextBot,
            appShortName: nextShort,
            studentAppUrl: synced.studentAppUrl,
            studentAppUrlConfigured: synced.studentAppUrlConfigured,
          });
          if (active) {
            setTeacher(synced.teacher);
            setBotUsername(nextBot);
            setAppShortName(nextShort);
            setStudentAppUrl(synced.studentAppUrl);
            setStudentAppUrlConfigured(synced.studentAppUrlConfigured);
          }
        } catch (err) {
          if (syncKey !== latestSyncKey) return;
          const status = (err as { status?: number })?.status;
          const code = (err as { code?: string })?.code;
          const message =
            err instanceof Error ? err.message : 'Could not finish signing in. Please try again.';
          if (isTransientAuthError(err)) {
            // Retries exhausted but this is still just a hiccup (offline,
            // 503): keep the Firebase session AND any same-teacher cached
            // workspace, and let the online/visibility resume handler (or
            // Try again) re-sync. Wiping the cache here is what turned a
            // momentary failure on reopen into a Login-screen error.
            const cachedNow = getCachedTeacherSession();
            const sameTeacher =
              cachedNow && email && cachedNow.teacher.email.toLowerCase() === email.toLowerCase();
            if (active && sameTeacher) {
              // Keep the cached workspace on screen; sync again on resume.
              setTeacher(cachedNow.teacher);
              setAuthSyncError(null);
            } else if (active) {
              setTeacher(null);
              setAuthSyncError({ message, code, email });
            }
          } else {
            if (active) {
              // Definitive failure: never keep a (possibly previous
              // teacher's) workspace up, and always tell Login why.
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
          }
        } finally {
          if (syncingKey === syncKey) syncingKey = null;
          if (active && syncKey === latestSyncKey) {
            setBooting(false);
            setAuthSyncing(false);
          }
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

  // Resume recovery: reopening from recent apps / regaining connectivity
  // after a failed session restore re-runs the sync silently instead of
  // leaving the teacher on the Login error. Throttled so focus/visibility
  // flapping cannot hammer the API.
  const authSyncErrorRef = useRef(authSyncError);
  authSyncErrorRef.current = authSyncError;
  const lastResumeRetryRef = useRef(0);
  useEffect(() => {
    const maybeRetry = () => {
      if (!authSyncErrorRef.current) return;
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastResumeRetryRef.current < 5000) return;
      lastResumeRetryRef.current = now;
      setAuthSyncError(null);
      setSyncRetryNonce((n) => n + 1);
    };
    document.addEventListener('visibilitychange', maybeRetry);
    window.addEventListener('focus', maybeRetry);
    window.addEventListener('online', maybeRetry);
    return () => {
      document.removeEventListener('visibilitychange', maybeRetry);
      window.removeEventListener('focus', maybeRetry);
      window.removeEventListener('online', maybeRetry);
    };
  }, []);

  const handleTeacherChange = useCallback(
    (nextTeacher: TeacherProfile) => {
      setTeacher(nextTeacher);
      setCachedTeacherSession({
        teacher: nextTeacher,
        botUsername,
        appShortName,
        studentAppUrl,
        studentAppUrlConfigured,
      });
    },
    [botUsername, appShortName, studentAppUrl, studentAppUrlConfigured]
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

  // Central 401 handling: an authenticated API call returning 401 must
  // not immediately sign the teacher out. On cold reopen the workspace
  // renders from cache and fires API calls while Firebase is still
  // restoring, and the cross-site session cookie may not be sent, so a
  // boot-time 401 is often transient. Revalidate instead: re-running
  // the auth subscription re-syncs the Firebase user (or probes the
  // cookie via /api/auth/me), and only a definitive failure there
  // clears the session and shows Login. Throttled so a burst of 401s
  // from parallel workspace calls triggers one revalidation.
  const lastUnauthorizedRetryRef = useRef(0);
  useEffect(() => {
    setUnauthorizedHandler(() => {
      const now = Date.now();
      if (now - lastUnauthorizedRetryRef.current < 10_000) return;
      lastUnauthorizedRetryRef.current = now;
      setSyncRetryNonce((n) => n + 1);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const isReviewPath =
    typeof window !== 'undefined' &&
    (window.location.pathname.startsWith('/review/') ||
      window.location.pathname.startsWith('/telegram/review'));

  return (
    <BrowserRouter>
        <NotifyHost />
        <Suspense fallback={isReviewPath ? <ReviewRouteFallback /> : <BootScreen />}>
        <Routes>
          <Route path="/privacy" element={<PublicInfoPage kind="privacy" />} />
          <Route path="/terms" element={<PublicInfoPage kind="terms" />} />
          <Route path="/contact" element={<PublicInfoPage kind="contact" />} />
          <Route path="/auth-recovery" element={<AuthRecoveryPage />} />
          <Route path="/telegram/review" element={<TelegramReviewPage />} />
          <Route path="/review/:token" element={<ExamReviewPage />} />
          <Route
            path="/*"
            element={
              booting && !teacher ? (
                <div key="boot" className="animate-auth-in">
                  <BootScreen />
                </div>
              ) : teacher ? (
                <div key="app" className={`animate-workspace-in ${leaving ? 'auth-leaving' : 'auth-present'}`}>
                <AuthenticatedWorkspace
                  key={teacher.id}
                  teacher={teacher}
                  botUsername={botUsername}
                  appShortName={appShortName}
                  studentAppUrl={studentAppUrl}
                  studentAppUrlConfigured={studentAppUrlConfigured}
                  onTeacherChange={handleTeacherChange}
                  onLogout={stableLogout}
                />
                </div>
              ) : (
                <div key="login" className="animate-auth-in">
                <Login
                  syncError={authSyncError}
                  syncing={authSyncing}
                  onRetrySync={() => {
                    setAuthSyncError(null);
                    setSyncRetryNonce((n) => n + 1);
                  }}
                  onAuthenticated={(t, bot, shortName) => {
                    const cachedAfterAuth = getCachedTeacherSession();
                    const nextBot = bot || botUsername;
                    const nextShort = shortName || appShortName;
                    const nextStudentUrl = cachedAfterAuth?.studentAppUrl ?? studentAppUrl;
                    const nextStudentConfigured =
                      cachedAfterAuth?.studentAppUrlConfigured ?? studentAppUrlConfigured;
                    setTeacher(t);
                    setBotUsername(nextBot);
                    setAppShortName(nextShort);
                    setStudentAppUrl(nextStudentUrl);
                    setStudentAppUrlConfigured(nextStudentConfigured);
                    setCachedTeacherSession({
                      teacher: t,
                      botUsername: nextBot,
                      appShortName: nextShort,
                      studentAppUrl: nextStudentUrl,
                      studentAppUrlConfigured: nextStudentConfigured,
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
