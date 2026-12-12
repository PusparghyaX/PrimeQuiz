import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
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
import { isFirebaseConfigured, subscribeFirebaseAuth } from './firebase';
import { toastError } from './lib/notify';
import { initTheme } from './lib/theme';
// Route-level code splitting: each page (and its heavy deps like KaTeX via
// MathText) loads on demand instead of in the initial bundle.
const AuthRecoveryPage = lazy(() =>
  import('./pages/AuthRecovery').then((m) => ({ default: m.AuthRecoveryPage }))
);
const ExamsPage = lazy(() => import('./pages/Exams').then((m) => ({ default: m.ExamsPage })));
const HomePage = lazy(() => import('./pages/Home').then((m) => ({ default: m.HomePage })));
const PublicInfoPage = lazy(() =>
  import('./pages/PublicInfo').then((m) => ({ default: m.PublicInfoPage }))
);
const ResultsPage = lazy(() =>
  import('./pages/Results').then((m) => ({ default: m.ResultsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/Settings').then((m) => ({ default: m.SettingsPage }))
);
const TelegramReviewPage = lazy(() =>
  import('./pages/TelegramReview').then((m) => ({ default: m.TelegramReviewPage }))
);

function PageFallback() {
  return (
    <div className="flex items-center justify-center py-16">
      <div className="w-6 h-6 border-2 border-blue-600 dark:border-blue-500 border-t-transparent rounded-full animate-spin" />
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

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadWorkspace = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoading(true);
    try {
      const qs = activeBatchId ? `?batchId=${encodeURIComponent(activeBatchId)}` : '';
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
      setBatches(batchesRes.batches || []);
      setExams(examsRes.exams || []);
      setOverview(overviewRes);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        onLogout();
        return;
      }
      toastError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [activeBatchId, onLogout]);

  useEffect(() => {
    void loadWorkspace();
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
              onRefresh={() => void loadWorkspace()}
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
              onRefresh={() => void loadWorkspace()}
            />
          }
        />
        <Route
          path="/results"
          element={
            <ResultsPage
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
  const initialCache = initialToken ? getCachedTeacherSession() : null;

  // Always validate an existing token before rendering the dashboard so a
  // stale cached profile never flashes (e.g. another teacher on this device).
  const [booting, setBooting] = useState(Boolean(initialToken) || isFirebaseConfigured);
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
      const unsub = subscribeFirebaseAuth(async (fbUser) => {
        if (!active) return;
        if (!fbUser) {
          await hydrateExistingSession();
          return;
        }
        try {
          const synced = await apiRequest<{
            teacher: TeacherProfile;
            botUsername?: string;
            appShortName?: string;
          }>('/api/teacher/sync-profile', {
            method: 'POST',
            body: JSON.stringify({
              name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Teacher',
            }),
          });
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
            await clearAllAuthSessions();
            if (active) setTeacher(null);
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
    await clearAllAuthSessions();
    setTeacher(null);
  }, []);

  // Central 401 handling: any authenticated API call that returns 401
  // (expired/revoked session) signs the teacher out immediately.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void handleLogout();
    });
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  return (
    <MotionConfig reducedMotion="user">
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
              booting ? (
                <div className="min-h-dvh flex items-center justify-center bg-[#F5F6F8] dark:bg-[#0B0D10]">
                  <div className="w-7 h-7 border-2 border-blue-600 dark:border-blue-500 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : teacher ? (
                <AuthenticatedWorkspace
                  teacher={teacher}
                  botUsername={botUsername}
                  appShortName={appShortName}
                  onTeacherChange={handleTeacherChange}
                  onLogout={() => void handleLogout()}
                />
              ) : (
                <Login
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
              )
            }
          />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </MotionConfig>
  );
}
