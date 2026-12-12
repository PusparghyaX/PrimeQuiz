import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  ApiError,
  extendPracticeDeadline,
  getBookmarkedQuestionIds,
  getExamMeta,
  getTelegramContext,
  listExams,
  listStudentBatches,
  listStudentResults,
  startExamAttempt,
  submitExamAttempt,
  toggleBookmarkedQuestionId,
  type TelegramWebAppWindow,
} from './api';
import { BatchEnrollModal } from './components/BatchEnrollModal';
import { BootLoadingScreen } from './components/LoadingSkeleton';
import { Navigation } from './components/Navigation';
import { TelegramOnlyGate } from './components/TelegramOnlyGate';
import { ExamDetailsScreen } from './components/screens/ExamDetailsScreen';
import { HomeScreen } from './components/screens/HomeScreen';

const AnswersScreen = lazy(() =>
  import('./components/screens/AnswersScreen').then((m) => ({ default: m.AnswersScreen }))
);
const ExamReviewScreen = lazy(() =>
  import('./components/screens/ExamReviewScreen').then((m) => ({ default: m.ExamReviewScreen }))
);
const ExamsScreen = lazy(() =>
  import('./components/screens/ExamsScreen').then((m) => ({ default: m.ExamsScreen }))
);
const LeaderboardScreen = lazy(() =>
  import('./components/screens/LeaderboardScreen').then((m) => ({ default: m.LeaderboardScreen }))
);
const LiveExamScreen = lazy(() =>
  import('./components/screens/LiveExamScreen').then((m) => ({ default: m.LiveExamScreen }))
);
const ProfileScreen = lazy(() =>
  import('./components/screens/ProfileScreen').then((m) => ({ default: m.ProfileScreen }))
);
const ResultsScreen = lazy(() =>
  import('./components/screens/ResultsScreen').then((m) => ({ default: m.ResultsScreen }))
);

import {
  clearSavedAttempt,
  listAllSavedAttempts,
  loadSavedAttempt,
  useAttemptSync,
} from './hooks/useAttemptSync';
import type {
  ActiveAttemptSession,
  AppScreen,
  AttemptResultRecord,
  EnrolledBatchFeed,
  ExamMeta,
  KickoutReason,
  LocalAttemptState,
  NavigationTab,
  TelegramUser,
} from './types';
import { soundFx } from './utils/audio';
import {
  computeRemainingSecondsFromDeadline,
  parseDirectLinkTarget,
  shouldBlockWithTelegramGate,
} from './utils/examLogic';

const VALID_TABS: NavigationTab[] = ['home', 'exams', 'results', 'leaderboard', 'profile'];

function pushUrlSilently(path: string) {
  try {
    if (window.location.pathname + window.location.search !== path) {
      window.history.pushState({}, '', path);
    }
  } catch {
    // ignore history errors in sandboxed iframes
  }
}

function ScreenFallback() {
  return (
    <div className="min-h-[50dvh] flex items-center justify-center p-6">
      <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
        <span className="w-3.5 h-3.5 rounded-full border-2 border-teal-600 border-t-transparent animate-spin" />
        <span>Loading view...</span>
      </div>
    </div>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [bootStatus, setBootStatus] = useState('Preparing your assessments...');
  const [screen, setScreen] = useState<AppScreen>('home');
  const [activeTab, setActiveTab] = useState<NavigationTab>('home');
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);
  const [hasTelegramInitData, setHasTelegramInitData] = useState(false);
  const [forceTelegramGate, setForceTelegramGate] = useState(false);

  const [batches, setBatches] = useState<EnrolledBatchFeed[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [pendingBatchCode, setPendingBatchCode] = useState<string | null>(null);

  const [exams, setExams] = useState<ExamMeta[]>([]);
  const [results, setResults] = useState<AttemptResultRecord[]>([]);
  const [savedAttempts, setSavedAttempts] = useState<LocalAttemptState[]>([]);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => getBookmarkedQuestionIds());
  const [soundMuted, setSoundMuted] = useState<boolean>(() => soundFx.isMuted());

  const [selectedExam, setSelectedExam] = useState<ExamMeta | null>(null);
  const [examNotFoundCode, setExamNotFoundCode] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [isStartingExam, setIsStartingExam] = useState(false);
  const [isSubmittingExam, setIsSubmittingExam] = useState(false);

  const [activeSession, setActiveSession] = useState<ActiveAttemptSession | null>(null);
  const [restoredState, setRestoredState] = useState<LocalAttemptState | null>(null);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [leaderboardExamCode, setLeaderboardExamCode] = useState<string | null>(null);

  const refreshSavedAttempts = useCallback(() => {
    setSavedAttempts(listAllSavedAttempts());
  }, []);

  const refreshPortalFeeds = useCallback(async () => {
    const [freshBatches, freshResults] = await Promise.all([
      listStudentBatches(),
      listStudentResults(),
    ]);
    const freshExams = await listExams(freshBatches);
    setBatches(freshBatches);
    setExams(freshExams);
    setResults(freshResults);
    refreshSavedAttempts();
    return { freshBatches, freshExams, freshResults };
  }, [refreshSavedAttempts]);

  // Immediate server-side kickout handler when autosave detects expired timer or closed scheduled window
  const handleServerKickout = useCallback(
    async (result: AttemptResultRecord, _reason: KickoutReason) => {
      soundFx.submit();
      setActiveSession(null);
      setRestoredState(null);
      setSelectedResultId(result.attemptId);
      setActiveTab('results');
      setScreen('results');
      pushUrlSilently(`/?a=${result.attemptId}`);
      await refreshPortalFeeds();
    },
    [refreshPortalFeeds]
  );

  const attemptSync = useAttemptSync(activeSession, restoredState, handleServerKickout);

  // Initialize Telegram WebApp SDK + Direct Link Router (exams, batches, results)
  useEffect(() => {
    const tgWin = (window as unknown as TelegramWebAppWindow).Telegram?.WebApp;
    try {
      tgWin?.ready?.();
      tgWin?.expand?.();
    } catch {
      // ignore if outside Telegram
    }

    const tgCtx = getTelegramContext();
    setTelegramUser(tgCtx.user);
    setHasTelegramInitData(Boolean(tgCtx.initData));

    const target = parseDirectLinkTarget({
      startParam: tgCtx.startParam,
      pathname: window.location.pathname,
      search: window.location.search,
    });
    setForceTelegramGate(target.forceTelegramGate);
    if (target.examCode) {
      setBootStatus(`Loading exam ${target.examCode}...`);
    } else if (target.batchCode) {
      setBootStatus('Opening batch enrollment...');
    } else if (tgCtx.user) {
      setBootStatus(`Welcome back, ${tgCtx.user.first_name}...`);
    }

    let mounted = true;
    (async () => {
      try {
        const batchFeeds = await listStudentBatches();
        const [allExams, allResults] = await Promise.all([
          listExams(batchFeeds),
          listStudentResults(),
        ]);
        if (!mounted) return;
        setBatches(batchFeeds);
        setExams(allExams);
        setResults(allResults);
        setSavedAttempts(listAllSavedAttempts());

        if (target.batchCode) {
          const existing = batchFeeds.find(
            (b) => b.batch.join_code.toUpperCase() === target.batchCode?.toUpperCase()
          );
          if (existing) {
            setSelectedBatchId(existing.batch.id);
            setActiveTab('exams');
            setScreen('exams');
          } else {
            setPendingBatchCode(target.batchCode);
            setBatchModalOpen(true);
          }
        } else if (target.examCode) {
          const meta = await getExamMeta(target.examCode);
          if (!mounted) return;
          if (meta) {
            setSelectedExam(meta);
            setExamNotFoundCode(null);
            setScreen('exam-details');
          } else {
            setSelectedExam(null);
            setExamNotFoundCode(target.examCode);
            setScreen('exam-details');
          }
        } else if (target.attemptId) {
          const found = allResults.find((r) => r.attemptId === target.attemptId);
          if (found) {
            setSelectedResultId(found.attemptId);
            setActiveTab('results');
            setScreen('results');
          }
        }
      } finally {
        if (mounted) setBooting(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const homeBasePath =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/student')
      ? '/student'
      : '/';

  const activeSessionRef = useRef<ActiveAttemptSession | null>(null);
  const batchesRef = useRef<EnrolledBatchFeed[]>([]);
  const resultsRef = useRef<AttemptResultRecord[]>([]);
  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);
  useEffect(() => {
    batchesRef.current = batches;
  }, [batches]);
  useEffect(() => {
    resultsRef.current = results;
  }, [results]);

  // Synchronize screen state with browser Back / Forward navigation
  useEffect(() => {
    let popToken = 0;
    const handlePopState = () => {
      // Do not silently abandon an active timed exam via browser Back
      if (activeSessionRef.current) {
        return;
      }

      const myToken = ++popToken;
      const target = parseDirectLinkTarget({
        startParam: null,
        pathname: window.location.pathname,
        search: window.location.search,
      });

      setForceTelegramGate(target.forceTelegramGate);
      setStartError(null);

      if (target.examCode) {
        void (async () => {
          const meta = await getExamMeta(target.examCode!);
          if (myToken !== popToken) return;
          if (meta) {
            setSelectedExam(meta);
            setExamNotFoundCode(null);
          } else {
            setSelectedExam(null);
            setExamNotFoundCode(target.examCode);
          }
          setScreen('exam-details');
          refreshSavedAttempts();
        })();
        return;
      }

      if (target.batchCode) {
        const existing = batchesRef.current.find(
          (b) => b.batch.join_code.toUpperCase() === target.batchCode?.toUpperCase()
        );
        if (existing) {
          setSelectedBatchId(existing.batch.id);
          setActiveTab('exams');
          setScreen('exams');
        } else {
          setPendingBatchCode(target.batchCode);
          setBatchModalOpen(true);
        }
        return;
      }

      if (target.attemptId) {
        const found = resultsRef.current.find((r) => r.attemptId === target.attemptId);
        if (found) {
          setSelectedResultId(found.attemptId);
        }
        setActiveTab('results');
        setScreen('results');
        return;
      }

      const searchParams = new URLSearchParams(window.location.search);
      const tabParam = searchParams.get('tab') as NavigationTab | null;
      const resolvedTab: NavigationTab =
        tabParam && VALID_TABS.includes(tabParam) ? tabParam : 'home';
      setActiveTab(resolvedTab);
      setExamNotFoundCode(null);
      setScreen(resolvedTab);
      refreshSavedAttempts();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [refreshSavedAttempts]);

  const handleSelectTab = useCallback(
    (tab: NavigationTab) => {
      soundFx.click();
      setActiveTab(tab);
      setForceTelegramGate(false);
      setExamNotFoundCode(null);
      setStartError(null);
      setScreen(tab);
      pushUrlSilently(tab === 'home' ? homeBasePath : `${homeBasePath}?tab=${tab}`);
      refreshSavedAttempts();
    },
    [homeBasePath, refreshSavedAttempts]
  );

  const handleOpenExam = useCallback(async (publicCode: string) => {
    soundFx.click();
    setForceTelegramGate(false);
    setStartError(null);
    const meta = await getExamMeta(publicCode);
    if (meta) {
      setSelectedExam(meta);
      setExamNotFoundCode(null);
      setScreen('exam-details');
      pushUrlSilently(`/exam/${meta.public_code}`);
    } else {
      setSelectedExam(null);
      setExamNotFoundCode(publicCode);
      setScreen('exam-details');
    }
    setSavedAttempts(listAllSavedAttempts());
  }, []);

  const handleBatchEnrolled = useCallback(
    async (feed: EnrolledBatchFeed) => {
      setBatchModalOpen(false);
      setPendingBatchCode(null);
      setSelectedBatchId(feed.batch.id);
      setActiveTab('exams');
      setScreen('exams');
      pushUrlSilently(homeBasePath);
      await refreshPortalFeeds();
    },
    [homeBasePath, refreshPortalFeeds]
  );

  const handleStartExam = useCallback(
    async (params: { candidateName: string; rollNumber: string; isPractice: boolean }) => {
      if (!selectedExam) return;
      setIsStartingExam(true);
      setStartError(null);
      try {
        const session = await startExamAttempt({
          publicCode: selectedExam.public_code,
          candidateName: params.candidateName,
          rollNumber: params.rollNumber,
          isPractice: params.isPractice,
        });
        // Only clear prior local draft AFTER the server confirms a new session started.
        clearSavedAttempt(selectedExam.public_code);
        setRestoredState(null);
        setActiveSession(session);
        setScreen('live-exam');
        soundFx.select();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'TELEGRAM_ONLY') {
          setForceTelegramGate(true);
        } else {
          setStartError(
            err instanceof Error ? err.message : 'Unable to start this exam right now.'
          );
        }
      } finally {
        setIsStartingExam(false);
      }
    },
    [selectedExam]
  );

  const handleResumeAttempt = useCallback(async () => {
    if (!selectedExam) return;
    const saved = loadSavedAttempt(selectedExam.public_code);
    if (!saved) return;

    setIsStartingExam(true);
    setStartError(null);
    try {
      const freshSession = await startExamAttempt({
        publicCode: selectedExam.public_code,
        candidateName: saved.candidateName,
        rollNumber: saved.rollNumber,
        isPractice: saved.isPractice,
        resumeSessionToken: saved.sessionToken,
      });

      // Keep server-issued attemptId/sessionToken/expiresAt in sync while restoring local answers
      const syncedRestore: LocalAttemptState = {
        ...saved,
        attemptId: freshSession.attemptId,
        sessionToken: freshSession.sessionToken,
        expiresAt: freshSession.expiresAt,
        windowEndsAt: freshSession.windowEndsAt ?? null,
      };

      setRestoredState(syncedRestore);
      setActiveSession(freshSession);
      setScreen('live-exam');
      soundFx.select();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TELEGRAM_ONLY') {
        setForceTelegramGate(true);
      } else {
        setStartError(
          err instanceof Error ? err.message : 'Unable to resume this exam right now.'
        );
      }
    } finally {
      setIsStartingExam(false);
    }
  }, [selectedExam]);

  const handleDiscardSavedAttempt = useCallback(() => {
    if (!selectedExam) return;
    clearSavedAttempt(selectedExam.public_code);
    refreshSavedAttempts();
  }, [selectedExam, refreshSavedAttempts]);

  const pausedAtRef = useRef<number | null>(null);
  const handleTogglePracticePause = useCallback(() => {
    if (!activeSession || !activeSession.isPractice) return;
    if (!attemptSync.isPaused) {
      pausedAtRef.current = Date.now();
      attemptSync.setIsPaused(true);
      return;
    }

    const pauseDurationMs = pausedAtRef.current ? Date.now() - pausedAtRef.current : 0;
    pausedAtRef.current = null;
    attemptSync.setIsPaused(false);

    if (pauseDurationMs > 500) {
      const currentSession = activeSession;
      void extendPracticeDeadline({
        session: currentSession,
        pauseDurationMs,
      }).then((res) => {
        if (res.ok && typeof res.expiresAt === 'number') {
          const nextClockOffset =
            typeof res.serverNow === 'number'
              ? res.serverNow - Date.now()
              : currentSession.clockOffsetMs;
          setActiveSession((prev) =>
            prev && prev.attemptId === currentSession.attemptId
              ? {
                  ...prev,
                  expiresAt: res.expiresAt!,
                  serverNow: res.serverNow ?? prev.serverNow,
                  clockOffsetMs: nextClockOffset,
                }
              : prev
          );
        }
      });
    }
  }, [activeSession, attemptSync]);

  const handleTickSecond = useCallback(() => {
    if (!activeSession) return;
    if (!activeSession.isPractice && activeSession.expiresAt) {
      // Wall-clock deadline enforcement using the fixed server clock offset computed at session start
      const wallLeft = computeRemainingSecondsFromDeadline(
        activeSession.expiresAt,
        activeSession.clockOffsetMs
      );
      attemptSync.setRemainingSeconds(wallLeft);
    } else {
      attemptSync.setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }
  }, [activeSession, attemptSync]);

  const submittingRef = useRef(false);
  const handleFinalizeSubmit = useCallback(
    async (autoSubmitted = false) => {
      if (!activeSession || submittingRef.current) return;
      submittingRef.current = true;
      setIsSubmittingExam(true);
      try {
        // If submitting directly from paused practice state, extend deadline first so answers aren't rejected as expired
        if (activeSession.isPractice && pausedAtRef.current) {
          const pauseDurationMs = Date.now() - pausedAtRef.current;
          pausedAtRef.current = null;
          await extendPracticeDeadline({ session: activeSession, pauseDurationMs });
        }

        const timeTakenSeconds = Math.max(
          1,
          activeSession.durationSeconds - attemptSync.remainingSeconds
        );
        const kickoutReason: KickoutReason = autoSubmitted
          ? activeSession.windowEndsAt &&
            Date.now() + activeSession.clockOffsetMs >= activeSession.windowEndsAt - 2000
            ? 'WINDOW_ENDED'
            : 'TIME_ENDED'
          : null;

        const result = await submitExamAttempt({
          session: activeSession,
          answers: attemptSync.answers,
          timeTakenSeconds,
          autoSubmitted,
          kickoutReason,
        });

        clearSavedAttempt(activeSession.exam.public_code);
        soundFx.submit();
        setActiveSession(null);
        setRestoredState(null);
        setSelectedResultId(result.attemptId);
        setActiveTab('results');
        setScreen('results');
        pushUrlSilently(`/?a=${result.attemptId}`);
        await refreshPortalFeeds();
      } finally {
        submittingRef.current = false;
        setIsSubmittingExam(false);
      }
    },
    [activeSession, attemptSync.answers, attemptSync.remainingSeconds, refreshPortalFeeds]
  );

  // Also keep hard-cutoff countdown running while on ExamReviewScreen
  useEffect(() => {
    if (screen !== 'exam-review' || !activeSession) return;
    if (attemptSync.isPaused && activeSession.isPractice) return;
    if (attemptSync.remainingSeconds <= 0) {
      void handleFinalizeSubmit(true);
      return;
    }
    const id = window.setInterval(() => {
      handleTickSecond();
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    screen,
    activeSession,
    attemptSync.isPaused,
    attemptSync.remainingSeconds,
    handleFinalizeSubmit,
    handleTickSecond,
  ]);

  const handleToggleSound = useCallback(() => {
    const nextMuted = soundFx.toggleMute();
    setSoundMuted(nextMuted);
  }, []);

  const handleToggleBookmark = useCallback((questionId: string) => {
    const next = toggleBookmarkedQuestionId(questionId);
    setBookmarkedIds(next);
  }, []);

  const handleClearLocalData = useCallback(async () => {
    try {
      localStorage.removeItem('qb_student_results_v2');
      localStorage.removeItem('qb_student_bookmarks_v2');
      localStorage.removeItem('qb_student_batches_v1');
      localStorage.removeItem('qb_student_identity_v1');
      localStorage.removeItem('qb_last_name');
      localStorage.removeItem('qb_last_roll');
      for (const att of listAllSavedAttempts()) {
        clearSavedAttempt(att.examCode);
      }
    } catch {
      // ignore
    }
    setBookmarkedIds([]);
    setSelectedResultId(null);
    setSelectedBatchId('');
    await refreshPortalFeeds();
  }, [refreshPortalFeeds]);

  if (booting) {
    return (
      <MotionConfig reducedMotion="user">
        <BootLoadingScreen status={bootStatus} />
      </MotionConfig>
    );
  }

  // Direct-Link Telegram-Only Gate check
  if (
    screen === 'exam-details' &&
    selectedExam &&
    shouldBlockWithTelegramGate({
      deliveryMode: selectedExam.delivery_mode,
      hasTelegramInitData,
      forceTelegramGate,
    })
  ) {
    return (
      <TelegramOnlyGate
        exam={selectedExam}
        onBackHome={() => handleSelectTab('home')}
      />
    );
  }

  // Focused Fullscreen Exam Flows (no bottom nav clutter)
  if (screen === 'live-exam' && activeSession) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <LiveExamScreen
          key={activeSession.attemptId}
          session={activeSession}
          answers={attemptSync.answers}
          markedIds={attemptSync.markedIds}
          visitedIds={attemptSync.visitedIds}
          currentIndex={attemptSync.currentIndex}
          remainingSeconds={attemptSync.remainingSeconds}
          isPaused={attemptSync.isPaused}
          onSelectAnswer={attemptSync.selectAnswer}
          onClearAnswer={attemptSync.clearAnswer}
          onToggleMark={attemptSync.toggleMark}
          onGoToIndex={attemptSync.goToIndex}
          onTogglePause={handleTogglePracticePause}
          onOpenReview={() => setScreen('exam-review')}
          onAutoSubmit={() => void handleFinalizeSubmit(true)}
          onTickSecond={handleTickSecond}
        />
      </Suspense>
    );
  }

  if (screen === 'exam-review' && activeSession) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <ExamReviewScreen
          session={activeSession}
          answers={attemptSync.answers}
          markedIds={attemptSync.markedIds}
          remainingSeconds={attemptSync.remainingSeconds}
          isSubmitting={isSubmittingExam}
          onJumpToQuestion={(idx) => {
            attemptSync.goToIndex(idx);
            setScreen('live-exam');
          }}
          onReturnToExam={() => setScreen('live-exam')}
          onConfirmSubmit={() => void handleFinalizeSubmit(false)}
        />
      </Suspense>
    );
  }

  if (screen === 'exam-details') {
    if (examNotFoundCode || !selectedExam) {
      return (
        <div className="min-h-dvh bg-[#FAF9F6] flex items-center justify-center p-4">
          <div className="max-w-sm w-full exam-surface rounded-xl p-5 text-center space-y-3">
            <h1 className="text-base font-bold text-stone-900">Exam Not Found</h1>
            <p className="text-xs text-stone-600 leading-relaxed">
              We couldn’t find an assessment with code{' '}
              <span className="font-mono font-semibold text-stone-900">{examNotFoundCode}</span>.
              Check the direct link from your teacher or browse available exams.
            </p>
            <button
              type="button"
              onClick={() => handleSelectTab('exams')}
              className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
            >
              Browse Available Exams
            </button>
          </div>
        </div>
      );
    }

    const matchingSaved = loadSavedAttempt(selectedExam.public_code);
    return (
      <ExamDetailsScreen
        exam={selectedExam}
        telegramUser={telegramUser}
        savedAttempt={matchingSaved}
        isStarting={isStartingExam}
        startError={startError}
        onStartExam={handleStartExam}
        onResumeAttempt={handleResumeAttempt}
        onDiscardSavedAttempt={handleDiscardSavedAttempt}
        onBack={() => handleSelectTab('home')}
      />
    );
  }

  if (screen === 'answers') {
    const targetResult =
      results.find((r) => r.attemptId === selectedResultId) || results[0];
    if (targetResult) {
      return (
        <Suspense fallback={<ScreenFallback />}>
          <AnswersScreen
            result={targetResult}
            bookmarkedIds={bookmarkedIds}
            onToggleBookmark={handleToggleBookmark}
            onBack={() => {
              setActiveTab('results');
              setScreen('results');
            }}
          />
        </Suspense>
      );
    }
  }

  // Standard Portal Shell with Compact Top Bar & Mobile Bottom Dock
  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-dvh bg-[#FAF9F6] flex flex-col">
        <Navigation
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          telegramUser={telegramUser}
          soundMuted={soundMuted}
          onToggleSound={handleToggleSound}
        />

        <main className="flex-1 pb-20 md:pb-8">
          <motion.div
            key={screen}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
          {screen === 'home' && (
            <HomeScreen
              exams={exams}
              batches={batches}
              results={results}
              savedAttempts={savedAttempts}
              telegramUser={telegramUser}
              onOpenExam={handleOpenExam}
              onOpenJoinBatch={() => {
                setPendingBatchCode(null);
                setBatchModalOpen(true);
              }}
              onSelectBatchInExams={(batchId) => {
                setSelectedBatchId(batchId);
                setActiveTab('exams');
                setScreen('exams');
              }}
              onViewAllExams={() => {
                setSelectedBatchId('');
                handleSelectTab('exams');
              }}
              onViewResult={(attemptId) => {
                setSelectedResultId(attemptId);
                setActiveTab('results');
                setScreen('results');
              }}
              onViewLeaderboard={(code) => {
                setLeaderboardExamCode(code || null);
                setActiveTab('leaderboard');
                setScreen('leaderboard');
              }}
            />
          )}

          <Suspense fallback={<ScreenFallback />}>
          {screen === 'exams' && (
            <ExamsScreen
              exams={exams}
              batches={batches}
              selectedBatchId={selectedBatchId}
              savedAttempts={savedAttempts}
              onSelectBatchId={setSelectedBatchId}
              onOpenJoinBatch={() => {
                setPendingBatchCode(null);
                setBatchModalOpen(true);
              }}
              onOpenExam={handleOpenExam}
            />
          )}

          {screen === 'results' && (
            <ResultsScreen
              results={results}
              selectedAttemptId={selectedResultId}
              onSelectAttempt={(id) => setSelectedResultId(id)}
              onReviewSolutions={(id) => {
                setSelectedResultId(id);
                setScreen('answers');
              }}
              onViewLeaderboard={(code) => {
                setLeaderboardExamCode(code);
                setActiveTab('leaderboard');
                setScreen('leaderboard');
              }}
              onReattemptExam={handleOpenExam}
              onBrowseExams={() => handleSelectTab('exams')}
            />
          )}

          {screen === 'leaderboard' && (
            <LeaderboardScreen exams={exams} initialExamCode={leaderboardExamCode} />
          )}

          {screen === 'profile' && (
            <ProfileScreen
              telegramUser={telegramUser}
              results={results}
              bookmarkedCount={bookmarkedIds.length}
              soundMuted={soundMuted}
              onToggleSound={handleToggleSound}
              onClearLocalData={handleClearLocalData}
            />
          )}
          </Suspense>
        </motion.div>
      </main>

        <BatchEnrollModal
          open={batchModalOpen}
          initialCode={pendingBatchCode}
          telegramUser={telegramUser}
          hasTelegramInitData={hasTelegramInitData}
          onEnrolled={handleBatchEnrolled}
          onClose={() => {
            setBatchModalOpen(false);
            setPendingBatchCode(null);
          }}
        />
      </div>
    </MotionConfig>
  );
}
