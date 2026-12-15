import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  ApiError,
  clearStudentClientId,
  examsFromFeed,
  getBookmarkedQuestionIds,
  getCachedStudentFeed,
  getCachedStudentResults,
  getExamMeta,
  getTelegramContext,
  listExams,
  listStudentBatches,
  listStudentResults,
  refreshResultReview,
  startExamAttempt,
  submitExamAttempt,
  syncBrowserStudentIdentity,
  toggleBookmarkedQuestionId,
  type TelegramWebAppWindow,
} from './api';
import { BootLoadingScreen } from './components/LoadingSkeleton';
import { Navigation } from './components/Navigation';
import { TabSkeleton, type SkeletonVariant } from './components/TabSkeleton';
import { ConfirmModal } from './components/ConfirmModal';
import { hasOpenModal } from './components/Modal';
import { TelegramOnlyGate } from './components/TelegramOnlyGate';

const BatchEnrollModal = lazy(() =>
  import('./components/BatchEnrollModal').then((m) => ({ default: m.BatchEnrollModal }))
);
const AnswersScreen = lazy(() =>
  import('./components/screens/AnswersScreen').then((m) => ({ default: m.AnswersScreen }))
);
const ExamDetailsScreen = lazy(() =>
  import('./components/screens/ExamDetailsScreen').then((m) => ({
    default: m.ExamDetailsScreen,
  }))
);
const ExamReviewScreen = lazy(() =>
  import('./components/screens/ExamReviewScreen').then((m) => ({
    default: m.ExamReviewScreen,
  }))
);
const ExamsScreen = lazy(() =>
  import('./components/screens/ExamsScreen').then((m) => ({ default: m.ExamsScreen }))
);
const HomeScreen = lazy(() =>
  import('./components/screens/HomeScreen').then((m) => ({ default: m.HomeScreen }))
);
const LeaderboardScreen = lazy(() =>
  import('./components/screens/LeaderboardScreen').then((m) => ({
    default: m.LeaderboardScreen,
  }))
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

function ScreenFallback({ variant = 'home' }: { variant?: SkeletonVariant }) {
  return (
    <div role="status" aria-label="Loading">
      <TabSkeleton variant={variant} />
    </div>
  );
}
import {
  clearSavedAttempt,
  listAllSavedAttempts,
  listPendingReconciliationAttempts,
  loadSavedAttempt,
  reconcilePendingRankedAttempts,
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
import {
  computeRemainingSecondsFromDeadline,
  needsReviewRefetch,
  parseDirectLinkTarget,
  resolveSelectedBatchId,
  shouldBlockWithTelegramGate,
  shouldRefetchFeeds,
} from './utils/examLogic';

function pushUrlSilently(path: string) {
  try {
    if (window.location.pathname + window.location.search !== path) {
      window.history.pushState({}, '', path);
    }
  } catch {
    // ignore history errors in sandboxed iframes
  }
}

export default function App() {
  // Cache-first (stale-while-revalidate): render last saved feed/results
  // instantly on open; the boot effect refreshes in the background and
  // swaps in fresh data. Boot screen only on first-ever load (or when a
  // direct link must be resolved before showing anything).
  const [initialFeedCache] = useState(() => getCachedStudentFeed());
  const [initialResultsCache] = useState(() => getCachedStudentResults());
  const hasCache = Boolean(
    initialFeedCache &&
      (initialFeedCache.batches.length > 0 ||
        initialFeedCache.attemptedExams.length > 0 ||
        initialResultsCache.length > 0)
  );
  const [booting, setBooting] = useState(!hasCache);
  const [bootStatus, setBootStatus] = useState('Preparing your assessments...');
  const [screen, setScreen] = useState<AppScreen>('home');
  const [activeTab, setActiveTab] = useState<NavigationTab>('home');
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);
  const [hasTelegramInitData, setHasTelegramInitData] = useState(false);
  const [forceTelegramGate, setForceTelegramGate] = useState(false);

  const [batches, setBatches] = useState<EnrolledBatchFeed[]>(initialFeedCache?.batches ?? []);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [pendingBatchCode, setPendingBatchCode] = useState<string | null>(null);

  const [exams, setExams] = useState<ExamMeta[]>(() =>
    initialFeedCache ? examsFromFeed(initialFeedCache) : []
  );
  const [results, setResults] = useState<AttemptResultRecord[]>(initialResultsCache);
  const [savedAttempts, setSavedAttempts] = useState<LocalAttemptState[]>([]);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => getBookmarkedQuestionIds());

  const [selectedExam, setSelectedExam] = useState<ExamMeta | null>(null);
  const [examNotFoundCode, setExamNotFoundCode] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [isStartingExam, setIsStartingExam] = useState(false);
  const [isSubmittingExam, setIsSubmittingExam] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [leaveAttemptConfirmOpen, setLeaveAttemptConfirmOpen] = useState(false);
  const [reviewLoadingId, setReviewLoadingId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<{ attemptId: string; message: string } | null>(
    null
  );
  const reviewFetchInFlightRef = useRef<Set<string>>(new Set());
  const [openExamError, setOpenExamError] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<ActiveAttemptSession | null>(null);
  const [restoredState, setRestoredState] = useState<LocalAttemptState | null>(null);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [leaderboardExamCode, setLeaderboardExamCode] = useState<string | null>(null);
  const [pendingReconcileCount, setPendingReconcileCount] = useState<number>(
    () => listPendingReconciliationAttempts().length
  );
  const [reconcilingPending, setReconcilingPending] = useState(false);

  const refreshSavedAttempts = useCallback(() => {
    setSavedAttempts(listAllSavedAttempts());
    setPendingReconcileCount(listPendingReconciliationAttempts().length);
  }, []);

  // Sequencing: only the latest feed load may apply its result, so a slow
  // earlier refresh can never overwrite newer data (e.g. just-enrolled
  // batch vanishing back to an empty feed).
  const feedSeqRef = useRef(0);
  const feedLoadedAtRef = useRef<number | null>(null);
  const [feedRefreshing, setFeedRefreshing] = useState(false);

  const refreshPortalFeeds = useCallback(async () => {
    const seq = ++feedSeqRef.current;
    setFeedRefreshing(true);
    try {
      // Partial success applies: one failing feed must not discard the
      // other (all-or-nothing left stale/empty exams and results).
      const [batchesRes, resultsRes] = await Promise.allSettled([
        listStudentBatches(),
        listStudentResults(),
      ]);
      if (seq !== feedSeqRef.current) return null;
      let freshBatches: EnrolledBatchFeed[] | null = null;
      let freshExams: ExamMeta[] | null = null;
      let freshResults: AttemptResultRecord[] | null = null;
      const errors: string[] = [];
      if (batchesRes.status === 'fulfilled') {
        freshBatches = batchesRes.value.batches;
        freshExams = await listExams(batchesRes.value);
        if (seq !== feedSeqRef.current) return null;
        setBatches(freshBatches);
        setExams(freshExams);
        setSelectedBatchId((prev) =>
          resolveSelectedBatchId(prev, freshBatches!.map((b) => b.batch.id))
        );
      } else {
        errors.push(
          batchesRes.reason instanceof Error
            ? batchesRes.reason.message
            : 'Could not load your batches.'
        );
      }
      if (resultsRes.status === 'fulfilled') {
        freshResults = resultsRes.value;
        setResults(freshResults);
      } else {
        errors.push(
          resultsRes.reason instanceof Error
            ? resultsRes.reason.message
            : 'Could not load your results.'
        );
      }
      // Keep showing previous data for the failed part; surface a
      // retryable error instead of pretending there are no exams/results.
      setFeedError(errors.length > 0 ? errors.join(' ') : null);
      if (errors.length === 0) feedLoadedAtRef.current = Date.now();
      refreshSavedAttempts();
      return { freshBatches, freshExams, freshResults };
    } finally {
      if (seq === feedSeqRef.current) setFeedRefreshing(false);
    }
  }, [refreshSavedAttempts]);

  const runPendingReconciliation = useCallback(async () => {
    if (listPendingReconciliationAttempts().length === 0) {
      setPendingReconcileCount(0);
      return;
    }
    setReconcilingPending(true);
    try {
      const outcome = await reconcilePendingRankedAttempts();
      setPendingReconcileCount(outcome.remainingPendingCount);
      if (outcome.reconciledResults.length > 0) {
        setResults((prev) => {
          const reconciledIds = new Set(outcome.reconciledResults.map((r) => r.attemptId));
          return [
            ...outcome.reconciledResults,
            ...prev.filter((r) => !reconciledIds.has(r.attemptId)),
          ].sort((a, b) => b.submittedAt - a.submittedAt);
        });
        void refreshPortalFeeds();
      }
    } finally {
      setReconcilingPending(false);
    }
  }, [refreshPortalFeeds]);

  // Reconcile expired ranked attempts automatically when coming back online.
  useEffect(() => {
    const onOnline = () => {
      void runPendingReconciliation();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runPendingReconciliation]);

  // Pending ranks: refetch when the exam ends (and periodically while
  // pending, in case the teacher closes the exam early).
  useEffect(() => {
    const pending = results.filter((r) => !r.isPractice && r.rankPublished === false);
    if (pending.length === 0) return;
    const publishTimes = pending
      .map((r) => r.rankPublishAt)
      .filter((t): t is number => typeof t === 'number' && t > Date.now());
    const timers: number[] = [];
    if (publishTimes.length > 0) {
      const delay = Math.min(...publishTimes) - Date.now() + 1000;
      timers.push(
        window.setTimeout(() => void refreshPortalFeeds(), Math.min(delay, 2_147_483_647))
      );
    }
    const interval = window.setInterval(() => void refreshPortalFeeds(), 60_000);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.clearInterval(interval);
    };
  }, [results, refreshPortalFeeds]);

  // Refetch feeds when the app regains focus / becomes visible and data
  // is stale (exam went live, enrollment changed elsewhere). Never during
  // a live attempt.
  const screenRef = useRef(screen);
  screenRef.current = screen;
  useEffect(() => {
    const maybeRefetch = () => {
      if (
        shouldRefetchFeeds({
          lastLoadedAt: feedLoadedAtRef.current,
          now: Date.now(),
          inLiveAttempt:
            screenRef.current === 'live-exam' || screenRef.current === 'exam-review',
        })
      ) {
        void refreshPortalFeeds();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') maybeRefetch();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', maybeRefetch);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', maybeRefetch);
    };
  }, [refreshPortalFeeds]);

  // Immediate server-side kickout handler when autosave detects expired timer or closed scheduled window
  const handleServerKickout = useCallback(
    async (result: AttemptResultRecord, _reason: KickoutReason) => {
      setActiveSession(null);
      setRestoredState(null);
      // Result shows right away; only the rank stays pending until the
      // exam completes.
      setResults((prev) => [result, ...prev.filter((r) => r.attemptId !== result.attemptId)]);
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
    const { switched: identitySwitchedOnBoot } = syncBrowserStudentIdentity();
    if (identitySwitchedOnBoot) {
      const freshFeed = getCachedStudentFeed();
      setBatches(freshFeed?.batches ?? []);
      setExams(freshFeed ? examsFromFeed(freshFeed) : []);
      setResults(getCachedStudentResults());
      setBookmarkedIds(getBookmarkedQuestionIds());
      setSavedAttempts(listAllSavedAttempts());
      setPendingReconcileCount(listPendingReconciliationAttempts().length);
    }

    // Re-read the Telegram user whenever the app regains focus; if a different
    // account is active in the same browser/WebView, isolate caches immediately.
    const refreshTelegramUser = () => {
      const fresh = getTelegramContext().user;
      if (fresh) setTelegramUser(fresh);
      const { switched } = syncBrowserStudentIdentity();
      if (switched) {
        const freshFeed = getCachedStudentFeed();
        setBatches(freshFeed?.batches ?? []);
        setExams(freshFeed ? examsFromFeed(freshFeed) : []);
        setResults(getCachedStudentResults());
        setBookmarkedIds(getBookmarkedQuestionIds());
        setSavedAttempts(listAllSavedAttempts());
        setPendingReconcileCount(listPendingReconciliationAttempts().length);
        setSelectedResultId(null);
        setSelectedBatchId('');
        void refreshPortalFeeds();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshTelegramUser();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', refreshTelegramUser);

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

    // Direct links (exam/batch/result) resolve before revealing the
    // portal; plain opens with a cache paint instantly and refresh behind.
    if (target.examCode || target.batchCode || target.attemptId) {
      setBooting(true);
    }
    let mounted = true;
    const bootSeq = ++feedSeqRef.current;
    (async () => {
      try {
        // allSettled: a failing feed must not silently empty the other,
        // and failures surface as error+retry, never fake empty states.
        const [batchesRes, resultsRes] = await Promise.allSettled([
          listStudentBatches(),
          listStudentResults(),
        ]);
        if (!mounted || bootSeq !== feedSeqRef.current) return;
        const studentFeed =
          batchesRes.status === 'fulfilled'
            ? batchesRes.value
            : // Refresh failed: keep showing cached feed, never fake-empty.
              (initialFeedCache ?? { batches: [], attemptedExams: [] });
        const batchFeeds = studentFeed.batches;
        const allResults =
          resultsRes.status === 'fulfilled'
            ? resultsRes.value
            : initialResultsCache;
        const bootErrors: string[] = [];
        if (batchesRes.status === 'rejected') {
          bootErrors.push(
            batchesRes.reason instanceof Error
              ? batchesRes.reason.message
              : 'Could not load your batches.'
          );
        }
        if (resultsRes.status === 'rejected') {
          bootErrors.push(
            resultsRes.reason instanceof Error
              ? resultsRes.reason.message
              : 'Could not load your results.'
          );
        }
        if (bootErrors.length > 0) setFeedError(bootErrors.join(' '));
        else feedLoadedAtRef.current = Date.now();
        const allExams = await listExams(studentFeed);
        if (!mounted || bootSeq !== feedSeqRef.current) return;
        setBatches(batchFeeds);
        setExams(allExams);
        setResults(allResults);
        setSavedAttempts(listAllSavedAttempts());
        setPendingReconcileCount(listPendingReconciliationAttempts().length);
        void runPendingReconciliation();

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
          const meta = await getExamMeta(target.examCode).catch((err) => {
            if (mounted) {
              setOpenExamError(
                err instanceof Error ? err.message : 'Could not load this exam.'
              );
            }
            return null;
          });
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
        } else if (target.tab) {
          setActiveTab(target.tab);
          setScreen(target.tab);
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
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refreshTelegramUser);
    };
  }, []);

  const homeBasePath =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/student')
      ? '/student'
      : '/';

  const handleSelectTab = useCallback(
    (tab: NavigationTab) => {
      setActiveTab(tab);
      setForceTelegramGate(false);
      setExamNotFoundCode(null);
      setStartError(null);
      setScreen(tab);
      pushUrlSilently(homeBasePath);
      refreshSavedAttempts();
      if (
        shouldRefetchFeeds({
          lastLoadedAt: feedLoadedAtRef.current,
          now: Date.now(),
          inLiveAttempt: false,
        })
      ) {
        void refreshPortalFeeds();
      }
    },
    [homeBasePath, refreshSavedAttempts, refreshPortalFeeds]
  );

  const handleOpenExam = useCallback(async (publicCode: string) => {
    setForceTelegramGate(false);
    setStartError(null);
    setOpenExamError(null);
    try {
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
    } catch (err) {
      // Non-404 (offline/timeout/server): show retryable error, not "not found"
      setSelectedExam(null);
      setExamNotFoundCode(publicCode);
      setOpenExamError(
        err instanceof Error ? err.message : 'Could not load this exam. Check your connection.'
      );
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
          metaHint: selectedExam,
        });
        // Only discard the saved attempt once the fresh start succeeded
        clearSavedAttempt(selectedExam.public_code);
        setRestoredState(null);
        setSubmitError(null);
        setActiveSession(session);
        setScreen('live-exam');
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
        metaHint: selectedExam,
        resumeSessionToken: saved.sessionToken,
      });

      // Restore local answers only if the server resumed the SAME attempt;
      // a different attemptId means a fresh attempt - old answers must not leak in.
      const syncedRestore: LocalAttemptState | null =
        freshSession.attemptId === saved.attemptId
          ? {
              ...saved,
              sessionToken: freshSession.sessionToken,
              expiresAt: freshSession.expiresAt,
              windowEndsAt: freshSession.windowEndsAt ?? null,
            }
          : null;

      setRestoredState(syncedRestore);
      setSubmitError(null);
      setActiveSession(freshSession);
      setScreen('live-exam');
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

  // Server clock offset captured ONCE per attempt. Recomputing
  // serverNow - Date.now() every tick freezes the countdown, because
  // serverNow is fixed at exam start.
  const clockOffsetRef = useRef<{ attemptId: string; offset: number } | null>(null);
  const getClockOffset = useCallback(() => {
    if (!activeSession) return 0;
    if (clockOffsetRef.current?.attemptId !== activeSession.attemptId) {
      clockOffsetRef.current = {
        attemptId: activeSession.attemptId,
        offset: activeSession.serverNow - Date.now(),
      };
    }
    return clockOffsetRef.current.offset;
  }, [activeSession]);

  const handleTickSecond = useCallback(() => {
    if (!activeSession) return;
    if (!activeSession.isPractice && activeSession.expiresAt) {
      // Wall-clock deadline enforcement so background tabs cannot bypass scheduled cutoff
      const wallLeft = computeRemainingSecondsFromDeadline(
        activeSession.expiresAt,
        getClockOffset()
      );
      attemptSync.setRemainingSeconds(wallLeft);
    }
    // Practice remaining time is deadline-derived inside useAttemptSync;
    // decrementing here as well would double-count and drift.
  }, [activeSession, attemptSync, getClockOffset]);

  // Latest answers/remaining for submit: the auto-submit retry timer must
  // never resubmit the stale closure snapshot from the failed attempt.
  const latestAnswersRef = useRef(attemptSync.answers);
  latestAnswersRef.current = attemptSync.answers;
  const latestClearedRef = useRef(attemptSync.clearedQuestionIds);
  latestClearedRef.current = attemptSync.clearedQuestionIds;
  const latestRemainingRef = useRef(attemptSync.remainingSeconds);
  latestRemainingRef.current = attemptSync.remainingSeconds;
  const submittingRef = useRef(false);
  const submitRetryRef = useRef<{ attempts: number; timer: number | null }>({
    attempts: 0,
    timer: null,
  });
  const handleFinalizeSubmit = useCallback(
    async (autoSubmitted = false): Promise<boolean> => {
      if (!activeSession || submittingRef.current) return false;
      submittingRef.current = true;
      setIsSubmittingExam(true);
      try {
        const timeTakenSeconds = Math.max(
          1,
          activeSession.durationSeconds - latestRemainingRef.current
        );
        const kickoutReason: KickoutReason = autoSubmitted
          ? activeSession.windowEndsAt &&
            Date.now() + getClockOffset() >= activeSession.windowEndsAt - 2000
            ? 'WINDOW_ENDED'
            : 'TIME_ENDED'
          : null;

        const result = await submitExamAttempt({
          session: activeSession,
          answers: latestAnswersRef.current,
          clearedQuestionIds: latestClearedRef.current,
          timeTakenSeconds,
          autoSubmitted,
          kickoutReason,
        });

        if (submitRetryRef.current.timer) {
          window.clearTimeout(submitRetryRef.current.timer);
          submitRetryRef.current.timer = null;
        }
        submitRetryRef.current.attempts = 0;
        setSubmitError(null);
        clearSavedAttempt(activeSession.exam.public_code);
        setActiveSession(null);
        setRestoredState(null);
        // Show the result right away; only the rank stays pending until
        // the exam completes.
        setResults((prev) => [result, ...prev.filter((r) => r.attemptId !== result.attemptId)]);
        setSelectedResultId(result.attemptId);
        setActiveTab('results');
        setScreen('results');
        pushUrlSilently(`/?a=${result.attemptId}`);
        await refreshPortalFeeds();
        return true;
      } catch (err) {
        // Never fail silently: keep the attempt (and local answers) alive,
        // show the error, and retry auto-submit with backoff until acked.
        const message =
          err instanceof Error
            ? err.message
            : 'Submission failed. Your answers are saved on this device.';
        setSubmitError(
          autoSubmitted
            ? `Auto-submit failed: ${message} Retrying automatically - keep this screen open.`
            : `Submission failed: ${message} Your answers are saved - tap Submit to retry.`
        );
        if (autoSubmitted) {
          submitRetryRef.current.attempts += 1;
          const delay = Math.min(30000, 3000 * 2 ** (submitRetryRef.current.attempts - 1));
          if (submitRetryRef.current.timer) {
            window.clearTimeout(submitRetryRef.current.timer);
          }
          submitRetryRef.current.timer = window.setTimeout(() => {
            void handleFinalizeSubmitRef.current(true);
          }, delay);
        }
        return false;
      } finally {
        submittingRef.current = false;
        setIsSubmittingExam(false);
      }
    },
    [activeSession, refreshPortalFeeds, getClockOffset]
  );
  const handleFinalizeSubmitRef = useRef(handleFinalizeSubmit);
  handleFinalizeSubmitRef.current = handleFinalizeSubmit;

  // Clear pending submit retry when session ends/changes
  useEffect(() => {
    return () => {
      if (submitRetryRef.current.timer) {
        window.clearTimeout(submitRetryRef.current.timer);
        submitRetryRef.current.timer = null;
      }
    };
  }, [activeSession?.attemptId]);

  // Also keep hard-cutoff countdown running while on ExamReviewScreen
  useEffect(() => {
    if (screen !== 'exam-review' || !activeSession) return;
    if (attemptSync.isPaused && activeSession.isPractice) return;
    if (attemptSync.remainingSeconds <= 0) {
      if (!activeSession.isPractice) {
        void handleFinalizeSubmit(true);
      }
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



  // Browser Back during a live attempt: trap it with a sentinel history
  // entry and ask before leaving, instead of silently exiting the exam.
  const inLiveAttempt = screen === 'live-exam' || screen === 'exam-review';
  useEffect(() => {
    if (!inLiveAttempt) return;
    try {
      window.history.pushState({ pqAttemptGuard: true }, '', window.location.href);
    } catch {
      return;
    }
    const onPopState = () => {
      // Re-arm the guard, then confirm. Staying keeps the attempt intact;
      // leaving syncs first and returns home (attempt stays resumable).
      try {
        window.history.pushState({ pqAttemptGuard: true }, '', window.location.href);
      } catch {
        // ignore history errors in sandboxed iframes
      }
      setLeaveAttemptConfirmOpen(true);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [inLiveAttempt]);

  // Telegram Mini App: BackButton navigation + protect live attempts from
  // accidental swipe-close.
  useEffect(() => {
    const tg = (window as unknown as TelegramWebAppWindow).Telegram?.WebApp as
      | (TelegramWebAppWindow['Telegram'] extends { WebApp?: infer W } ? W : never)
      | undefined;
    const webApp = tg as unknown as {
      BackButton?: {
        show: () => void;
        hide: () => void;
        onClick: (cb: () => void) => void;
        offClick: (cb: () => void) => void;
      };
      enableClosingConfirmation?: () => void;
      disableClosingConfirmation?: () => void;
      disableVerticalSwipes?: () => void;
      enableVerticalSwipes?: () => void;
    } | undefined;
    if (!webApp) return;

    const inAttempt = screen === 'live-exam' || screen === 'exam-review';
    if (inAttempt) {
      try {
        webApp.enableClosingConfirmation?.();
        webApp.disableVerticalSwipes?.();
      } catch {
        // older Telegram clients
      }
    }

    const onBack = () => {
      // An open modal owns the BackButton (Modal's dispatcher closes it);
      // handling it here too would navigate away underneath the modal.
      if (hasOpenModal()) return;
      if (screen === 'live-exam') setLeaveAttemptConfirmOpen(true);
      else if (screen === 'exam-review') setScreen('live-exam');
      else if (screen === 'exam-details' || screen === 'answers') handleSelectTab('home');
      else if (screen !== 'home' && !inAttempt) handleSelectTab('home');
    };
    const showBack = screen !== 'home';
    try {
      if (showBack && webApp.BackButton) {
        webApp.BackButton.show();
        webApp.BackButton.onClick(onBack);
      } else {
        webApp.BackButton?.hide();
      }
    } catch {
      // ignore
    }
    return () => {
      try {
        webApp.BackButton?.offClick(onBack);
        if (inAttempt) {
          webApp.disableClosingConfirmation?.();
          webApp.enableVerticalSwipes?.();
        }
      } catch {
        // ignore
      }
    };
  }, [screen, handleSelectTab]);


  // Older results have solutions stripped from localStorage; refetch them
  // from the server when the student opens the review.
  const handleReviewSolutions = useCallback(
    (attemptId: string) => {
      setSelectedResultId(attemptId);
      setScreen('answers');
      const record = results.find((r) => r.attemptId === attemptId);
      if (!record || !needsReviewRefetch(record)) return;
      if (reviewFetchInFlightRef.current.has(attemptId)) return;
      reviewFetchInFlightRef.current.add(attemptId);
      setReviewLoadingId(attemptId);
      setReviewError(null);
      refreshResultReview(record)
        .then((fresh) => {
          if (fresh) {
            setResults((prev) =>
              prev.map((r) => (r.attemptId === attemptId ? fresh : r))
            );
            if (needsReviewRefetch(fresh)) {
              setReviewError({
                attemptId,
                message: 'Solutions could not be loaded for this attempt.',
              });
            }
          } else {
            setReviewError({
              attemptId,
              message: 'Solutions could not be loaded for this attempt.',
            });
          }
        })
        .catch((err) => {
          setReviewError({
            attemptId,
            message:
              err instanceof ApiError && (err.status === 401 || err.status === 403)
                ? 'Solutions for this attempt can only be loaded on the device or Telegram account used to take it.'
                : err instanceof Error && err.message
                ? err.message
                : 'Could not load solutions. Check your connection and try again.',
          });
        })
        .finally(() => {
          reviewFetchInFlightRef.current.delete(attemptId);
          setReviewLoadingId((prev) => (prev === attemptId ? null : prev));
        });
    },
    [results]
  );

  const handleToggleBookmark = useCallback((questionId: string) => {
    const next = toggleBookmarkedQuestionId(questionId);
    setBookmarkedIds(next);
  }, []);

  const handleClearLocalData = useCallback(async () => {
    try {
      localStorage.removeItem('qb_student_results_v2');
      localStorage.removeItem('qb_student_bookmarks_v2');
      localStorage.removeItem('qb_student_batches_v1');
      localStorage.removeItem('qb_student_feed_cache_v1');
      localStorage.removeItem('qb_student_identity_v1');
      localStorage.removeItem('qb_last_name');
      localStorage.removeItem('qb_last_roll');
      for (const att of listAllSavedAttempts()) {
        clearSavedAttempt(att.examCode);
      }
      clearStudentClientId();
      try {
        const { clearScratchpadStrokes } = await import('./components/ScratchpadModal');
        clearScratchpadStrokes();
      } catch {
        // scratchpad module unavailable - nothing to clear
      }
    } catch {
      // ignore
    }
    setBookmarkedIds([]);
    setSelectedResultId(null);
    setSelectedBatchId('');
    setPendingReconcileCount(0);
    await refreshPortalFeeds();
  }, [refreshPortalFeeds]);

  if (booting) {
    return (
      <MotionConfig reducedMotion="user">
        <BootLoadingScreen status={bootStatus} />
      </MotionConfig>
    );
  }

  // Rendered in EVERY shell (live exam, review, portal): Back during a
  // live attempt sets this open, so it must exist outside the portal too.
  const leaveAttemptConfirm = (
    <ConfirmModal
      open={leaveAttemptConfirmOpen}
      title="Leave this exam?"
      message="Your answers are saved and you can resume this attempt later, but the timer keeps running for ranked exams."
      confirmText="Leave exam"
      cancelText="Stay"
      danger
      onClose={() => setLeaveAttemptConfirmOpen(false)}
      onConfirm={() => {
        setLeaveAttemptConfirmOpen(false);
        void attemptSync.syncNow().finally(() => {
          setActiveSession(null);
          setRestoredState(null);
          handleSelectTab('home');
        });
      }}
    />
  );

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
      <>
      <Suspense fallback={<ScreenFallback variant="live-exam" />}>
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
        onTogglePause={() => attemptSync.setIsPaused((p) => !p)}
        onOpenReview={() => setScreen('exam-review')}
        onAutoSubmit={() => void handleFinalizeSubmit(true)}
        onRetrySubmit={() => void handleFinalizeSubmit(true)}
        submitError={submitError}
        isSubmitting={isSubmittingExam}
        syncStatus={attemptSync.syncStatus}
        syncError={attemptSync.syncError}
        onTickSecond={handleTickSecond}
      />
      </Suspense>
      {leaveAttemptConfirm}
      </>
    );
  }

  if (screen === 'exam-review' && activeSession) {
    return (
      <Suspense fallback={<ScreenFallback variant="exam-review" />}>
      <>
      {submitError && (
        <div
          role="alert"
          className="fixed top-3 left-3 right-3 z-[230] rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-medium px-4 py-3 shadow-lg flex items-center gap-3"
        >
          <span className="flex-1">{submitError}</span>
          <button
            type="button"
            onClick={() => void handleFinalizeSubmit(false)}
            className="shrink-0 min-h-10 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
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
      {leaveAttemptConfirm}
      </>
      </Suspense>
    );
  }

  if (screen === 'exam-details') {
    if (examNotFoundCode || !selectedExam) {
      return (
        <div className="min-h-dvh bg-[#FAF9F6] flex items-center justify-center p-4">
          <div className="max-w-sm w-full exam-surface rounded-xl p-5 text-center space-y-3">
            <h1 className="text-base font-bold text-stone-900">
              {openExamError ? 'Couldn’t Load Exam' : 'Exam Not Found'}
            </h1>
            <p className="text-xs text-stone-600 leading-relaxed">
              {openExamError ? (
                openExamError
              ) : (
                <>
                  We couldn’t find an assessment with code{' '}
                  <span className="font-mono font-semibold text-stone-900">
                    {examNotFoundCode}
                  </span>
                  . Check the direct link from your teacher or browse available exams.
                </>
              )}
            </p>
            <div className="flex gap-2 justify-center">
              {openExamError && examNotFoundCode && (
                <button
                  type="button"
                  onClick={() => void handleOpenExam(examNotFoundCode)}
                  className="min-h-10 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSelectTab('exams')}
                className="min-h-10 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
              >
                Browse Available Exams
              </button>
            </div>
          </div>
        </div>
      );
    }

    const matchingSaved = loadSavedAttempt(selectedExam.public_code);
    return (
      <Suspense fallback={<ScreenFallback variant="exam-details" />}>
      <ExamDetailsScreen
        key={selectedExam.public_code}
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
      </Suspense>
    );
  }

  if (screen === 'answers') {
    const targetResult =
      results.find((r) => r.attemptId === selectedResultId) || results[0];
    if (targetResult) {
      return (
        <Suspense fallback={<ScreenFallback variant="answers" />}>
        <AnswersScreen
          result={targetResult}
          bookmarkedIds={bookmarkedIds}
          reviewLoading={reviewLoadingId === targetResult.attemptId}
          reviewError={
            reviewError?.attemptId === targetResult.attemptId ? reviewError.message : null
          }
          onRetryReview={() => handleReviewSolutions(targetResult.attemptId)}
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
        />

        {pendingReconcileCount > 0 && (
          <div
            role="status"
            className="mx-3 mt-3 rounded-xl border border-teal-200 bg-teal-50 text-teal-900 text-xs font-medium px-4 py-3 flex items-center gap-3"
          >
            <span className="flex-1">
              {pendingReconcileCount === 1
                ? '1 ended exam has unsynced answers saved on this device.'
                : `${pendingReconcileCount} ended exams have unsynced answers saved on this device.`}
            </span>
            <button
              type="button"
              disabled={reconcilingPending}
              onClick={() => void runPendingReconciliation()}
              className="shrink-0 min-h-9 px-3 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              {reconcilingPending ? 'Syncing...' : 'Sync now'}
            </button>
          </div>
        )}
        {feedError && (
          <div
            role="alert"
            className="mx-3 mt-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-medium px-4 py-3 flex items-center gap-3"
          >
            <span className="flex-1">
              Couldn’t refresh your exams: {feedError} Showing last loaded data.
            </span>
            <button
              type="button"
              disabled={feedRefreshing}
              onClick={() => void refreshPortalFeeds()}
              className="shrink-0 min-h-10 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              {feedRefreshing ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}
        <main className="flex-1 pb-20 md:pb-8">
          <motion.div
            key={screen}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
          <Suspense fallback={<ScreenFallback variant={screen as SkeletonVariant} />}>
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
              onReviewSolutions={handleReviewSolutions}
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
            <LeaderboardScreen
              exams={exams}
              results={results}
              initialExamCode={leaderboardExamCode}
            />
          )}

          {screen === 'profile' && (
            <ProfileScreen
              telegramUser={telegramUser}
              results={results}
              bookmarkedCount={bookmarkedIds.length}
              onClearLocalData={handleClearLocalData}
            />
          )}
          </Suspense>
          </motion.div>
        </main>

        <Suspense fallback={null}>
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
        </Suspense>
        {leaveAttemptConfirm}
      </div>
    </MotionConfig>
  );
}
