import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  acknowledgeOfflineUnsyncedResultRecord,
  ApiError,
  captureCurrentStudentIdentity,
  clearStudentClientId,
  examsFromFeed,
  fetchResultReviewById,
  getBookmarkedQuestionIds,
  getCachedStudentFeed,
  getCachedStudentResults,
  getCurrentStudentStorageIdentity,
  getExamMeta,
  getStoredGuestStudent,
  getTelegramContext,
  isCurrentStudentIdentityCapture,
  isStaleStudentIdentityError,
  isTelegramAuthFailureError,
  listExams,
  listStudentBatches,
  listStudentResults,
  refreshResultReview,
  type StudentIdentityCapture,
  type TelegramWebAppWindow,
  startExamAttempt,
  syncBrowserStudentIdentity,
  toggleBookmarkedQuestionId,
} from './api';
import { BootLoadingScreen } from './components/LoadingSkeleton';
import { Navigation } from './components/Navigation';
import { TabSkeleton, type SkeletonVariant } from './components/TabSkeleton';
import { ConfirmModal } from './components/ConfirmModal';
import { hasOpenModal } from './components/Modal';
import { TelegramOnlyGate } from './components/TelegramOnlyGate';
import { StudentLogin } from './components/StudentLogin';
import {
  acknowledgeRetainedAttemptSnapshot,
  clearSavedAttempt,
  listAllSavedAttempts,
  listAwaitingAcknowledgementAttempts,
  listPendingReconciliationAttempts,
  loadSavedAttempt,
  markSavedAttemptAwaitingAcknowledgement,
  reconcilePendingRankedAttempts,
  useAttemptSync,
} from './hooks/useAttemptSync';
import { useAttemptSubmission } from './hooks/useAttemptSubmission';
import { useStudentAuth } from './hooks/useStudentAuth';
import type {
  ActiveAttemptSession,
  AppScreen,
  AttemptResultRecord,
  EnrolledBatchFeed,
  ExamMeta,
  KickoutReason,
  LocalAttemptState,
  NavigationTab,
} from './types';
import {
  computeRemainingSecondsFromDeadline,
  needsReviewRefetch,
  parseDirectLinkTarget,
  resolveDeliveryChannel,
  resolveSelectedBatchId,
  shouldBlockWithTelegramGate,
  shouldBlockWithWebsiteGate,
  shouldRefetchFeeds,
} from './utils/examLogic';
import {
  OFFLINE_UNSYNCED_PENDING_WARNING,
  OFFLINE_UNSYNCED_WARNING,
} from './utils/reconciliation';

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
  const [initialDirectTarget] = useState(() => {
    const tgCtx = getTelegramContext();
    return parseDirectLinkTarget({
      startParam: tgCtx.startParam,
      pathname: typeof window !== 'undefined' ? window.location.pathname : '/',
      search: typeof window !== 'undefined' ? window.location.search : '',
    });
  });

  // Cache-first (stale-while-revalidate): render last saved feed/results
  // instantly on plain open; direct links boot synchronously until resolved.
  const [initialFeedCache] = useState(() => getCachedStudentFeed());
  const [initialResultsCache] = useState(() => getCachedStudentResults());
  const hasCache = Boolean(
    initialFeedCache &&
      (initialFeedCache.batches.length > 0 ||
        initialFeedCache.attemptedExams.length > 0 ||
        initialResultsCache.length > 0)
  );
  const [booting, setBooting] = useState(
    () =>
      Boolean(
        initialDirectTarget.examCode ||
          initialDirectTarget.batchCode ||
          initialDirectTarget.attemptId
      ) || !hasCache
  );
  const [bootStatus, setBootStatus] = useState('Preparing your assessments...');
  const [screen, setScreen] = useState<AppScreen>('home');
  const [activeTab, setActiveTab] = useState<NavigationTab>('home');
  const [visitedTabs, setVisitedTabs] = useState<Set<NavigationTab>>(
    () => new Set(['home'])
  );

  useEffect(() => {
    if (
      screen === 'home' ||
      screen === 'exams' ||
      screen === 'results' ||
      screen === 'leaderboard' ||
      screen === 'profile'
    ) {
      setVisitedTabs((prev) => {
        if (prev.has(screen)) return prev;
        const next = new Set(prev);
        next.add(screen);
        return next;
      });
    }
  }, [screen]);

  const [forceTelegramGate, setForceTelegramGate] = useState(false);
  const [forceWebsiteGate, setForceWebsiteGate] = useState(false);

  const [batches, setBatches] = useState<EnrolledBatchFeed[]>(
    initialFeedCache?.batches ?? []
  );
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [pendingBatchCode, setPendingBatchCode] = useState<string | null>(null);

  const [exams, setExams] = useState<ExamMeta[]>(() =>
    initialFeedCache ? examsFromFeed(initialFeedCache) : []
  );
  const [results, setResults] = useState<AttemptResultRecord[]>(initialResultsCache);
  const [savedAttempts, setSavedAttempts] = useState<LocalAttemptState[]>(() =>
    listAllSavedAttempts()
  );
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() =>
    getBookmarkedQuestionIds()
  );

  const [selectedExam, setSelectedExam] = useState<ExamMeta | null>(null);
  const [examNotFoundCode, setExamNotFoundCode] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [isStartingExam, setIsStartingExam] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [leaveAttemptConfirmOpen, setLeaveAttemptConfirmOpen] = useState(false);
  const [reviewLoadingId, setReviewLoadingId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<{
    attemptId: string;
    message: string;
  } | null>(null);
  const reviewFetchInFlightRef = useRef<Set<string>>(new Set());
  const missingResultAttemptedRef = useRef<Set<string>>(new Set());
  const [openExamError, setOpenExamError] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<ActiveAttemptSession | null>(null);
  const [restoredState, setRestoredState] = useState<LocalAttemptState | null>(null);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [leaderboardExamCode, setLeaderboardExamCode] = useState<string | null>(null);
  const [pendingReconcileCount, setPendingReconcileCount] = useState<number>(
    () => listPendingReconciliationAttempts().length
  );
  const [reconcilingPending, setReconcilingPending] = useState(false);
  const [awaitingAckAttempts, setAwaitingAckAttempts] = useState<LocalAttemptState[]>(
    () => listAwaitingAcknowledgementAttempts()
  );

  const reconcileSeqRef = useRef(0);
  const startSeqRef = useRef(0);
  const feedSeqRef = useRef(0);
  const feedLoadedAtRef = useRef<number | null>(null);
  const [feedRefreshing, setFeedRefreshing] = useState(false);

  const refreshSavedAttempts = useCallback(() => {
    setSavedAttempts(listAllSavedAttempts());
    setPendingReconcileCount(listPendingReconciliationAttempts().length);
    setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
  }, []);

  const reportTelegramAuthFailureRef = useRef<() => void>(() => undefined);

  const refreshPortalFeeds = useCallback(async () => {
    const capture = captureCurrentStudentIdentity();
    const seq = ++feedSeqRef.current;
    setFeedRefreshing(true);
    try {
      const [batchesRes, resultsRes] = await Promise.allSettled([
        listStudentBatches(),
        listStudentResults(),
      ]);
      if (seq !== feedSeqRef.current || !isCurrentStudentIdentityCapture(capture)) {
        return null;
      }
      let freshBatches: EnrolledBatchFeed[] | null = null;
      let freshExams: ExamMeta[] | null = null;
      let freshResults: AttemptResultRecord[] | null = null;
      const errors: string[] = [];

      if (batchesRes.status === 'fulfilled') {
        freshBatches = batchesRes.value.batches;
        freshExams = await listExams(batchesRes.value);
        if (seq !== feedSeqRef.current || !isCurrentStudentIdentityCapture(capture)) {
          return null;
        }
        setBatches(freshBatches);
        setExams(freshExams);
        setSelectedBatchId((prev) =>
          resolveSelectedBatchId(
            prev,
            freshBatches!.map((b) => b.batch.id)
          )
        );
      } else {
        if (isTelegramAuthFailureError(batchesRes.reason)) {
          reportTelegramAuthFailureRef.current();
        }
        errors.push(
          batchesRes.reason instanceof Error
            ? batchesRes.reason.message
            : 'Could not load your batches.'
        );
      }

      if (resultsRes.status === 'fulfilled') {
        freshResults = resultsRes.value.results;
        setResults(freshResults);
        if (resultsRes.value.syncError) {
          errors.push(resultsRes.value.syncError);
        }
      } else {
        if (isTelegramAuthFailureError(resultsRes.reason)) {
          reportTelegramAuthFailureRef.current();
        }
        errors.push(
          resultsRes.reason instanceof Error
            ? resultsRes.reason.message
            : 'Could not load your results.'
        );
      }

      setFeedError(errors.length > 0 ? errors.join(' ') : null);
      if (errors.length === 0) feedLoadedAtRef.current = Date.now();
      refreshSavedAttempts();
      return { freshBatches, freshExams, freshResults };
    } finally {
      if (seq === feedSeqRef.current) setFeedRefreshing(false);
    }
  }, [refreshSavedAttempts]);

  const resetSubmissionRef = useRef<() => void>(() => undefined);

  const resetForIdentitySwitch = useCallback(
    (refresh: boolean) => {
      feedLoadedAtRef.current = null;
      feedSeqRef.current += 1;
      reconcileSeqRef.current += 1;
      startSeqRef.current += 1;
      resetSubmissionRef.current();
      reviewFetchInFlightRef.current.clear();
      missingResultAttemptedRef.current.clear();
      const freshFeed = getCachedStudentFeed();
      setBatches(freshFeed?.batches ?? []);
      setExams(freshFeed ? examsFromFeed(freshFeed) : []);
      setResults(getCachedStudentResults());
      setBookmarkedIds(getBookmarkedQuestionIds());
      setSavedAttempts(listAllSavedAttempts());
      setPendingReconcileCount(listPendingReconciliationAttempts().length);
      setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
      setSelectedResultId(null);
      setSelectedBatchId('');
      setSelectedExam(null);
      setExamNotFoundCode(null);
      setActiveSession(null);
      setRestoredState(null);
      setLeaderboardExamCode(null);
      setBatchModalOpen(false);
      setPendingBatchCode(null);
      setForceTelegramGate(false);
      setForceWebsiteGate(false);
      setLeaveAttemptConfirmOpen(false);
      setStartError(null);
      setFeedError(null);
      setOpenExamError(null);
      setReviewError(null);
      setReviewLoadingId(null);
      setIsStartingExam(false);
      setReconcilingPending(false);
      setFeedRefreshing(false);
      setActiveTab('home');
      setScreen('home');
      if (refresh) {
        void refreshPortalFeeds().catch(() => undefined);
      }
    },
    [refreshPortalFeeds]
  );

  const {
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
    handleWebSignOut,
    handleWebVerified,
    handleGuestLogin,
    handleGuestSignOut,
  } = useStudentAuth({ onIdentitySwitch: resetForIdentitySwitch });

  reportTelegramAuthFailureRef.current = reportTelegramAuthFailure;

  const runPendingReconciliation = useCallback(async () => {
    const capture = captureCurrentStudentIdentity();
    if (listPendingReconciliationAttempts().length === 0) {
      if (isCurrentStudentIdentityCapture(capture)) {
        setPendingReconcileCount(0);
        setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
      }
      return;
    }
    const seq = ++reconcileSeqRef.current;
    setReconcilingPending(true);
    try {
      const outcome = await reconcilePendingRankedAttempts(capture);
      if (
        seq !== reconcileSeqRef.current ||
        outcome.staleIdentity ||
        !isCurrentStudentIdentityCapture(capture)
      ) {
        return;
      }
      setPendingReconcileCount(outcome.remainingPendingCount);
      setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
      if (outcome.reconciledResults.length > 0) {
        setResults((prev) => {
          const reconciledIds = new Set(outcome.reconciledResults.map((r) => r.attemptId));
          return [
            ...outcome.reconciledResults,
            ...prev.filter((r) => !reconciledIds.has(r.attemptId)),
          ].sort((a, b) => b.submittedAt - a.submittedAt);
        });
        void refreshPortalFeeds().catch(() => undefined);
      }
    } finally {
      if (seq === reconcileSeqRef.current) setReconcilingPending(false);
    }
  }, [refreshPortalFeeds]);

  const handleAcknowledgeOfflineUnsynced = useCallback(
    (attemptId: string) => {
      const capture = captureCurrentStudentIdentity();
      const record = results.find((r) => r.attemptId === attemptId);
      if (!record) return;
      const updated = acknowledgeOfflineUnsyncedResultRecord(record, capture);
      if (!updated || !isCurrentStudentIdentityCapture(capture)) return;
      setResults((prev) => prev.map((r) => (r.attemptId === attemptId ? updated : r)));
      refreshSavedAttempts();
    },
    [results, refreshSavedAttempts]
  );

  const handleAcknowledgeRetainedSnapshot = useCallback(
    (snapshot: LocalAttemptState) => {
      const capture = captureCurrentStudentIdentity();
      if (acknowledgeRetainedAttemptSnapshot(snapshot, capture)) {
        refreshSavedAttempts();
      }
    },
    [refreshSavedAttempts]
  );

  // Reconcile expired ranked attempts automatically when coming back online.
  useEffect(() => {
    const onOnline = () => {
      void runPendingReconciliation().catch(() => undefined);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runPendingReconciliation]);

  // Pending ranks: refetch when the exam ends (and periodically while pending).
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
        window.setTimeout(
          () => void refreshPortalFeeds().catch(() => undefined),
          Math.min(delay, 2_147_483_647)
        )
      );
    }
    const interval = window.setInterval(
      () => void refreshPortalFeeds().catch(() => undefined),
      60_000
    );
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.clearInterval(interval);
    };
  }, [results, refreshPortalFeeds]);

  // Refetch feeds when app regains focus and cached data is stale (never during live attempt).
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
        void refreshPortalFeeds().catch(() => undefined);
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

  const homeBasePath =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/student')
      ? '/student'
      : '/';

  // Immediate server-side kickout handler when autosave detects expired timer or cutoff.
  const handleServerKickout = useCallback(
    async (result: AttemptResultRecord, _reason: KickoutReason) => {
      if (
        result.ownerIdentity &&
        result.ownerIdentity !== getCurrentStudentStorageIdentity()
      ) {
        return;
      }
      setActiveSession(null);
      setRestoredState(null);
      setResults((prev) => [result, ...prev.filter((r) => r.attemptId !== result.attemptId)]);
      setSelectedResultId(result.attemptId);
      setActiveTab('results');
      setScreen('results');
      pushUrlSilently(`${homeBasePath}?a=${result.attemptId}`);
      refreshSavedAttempts();
      void refreshPortalFeeds().catch(() => undefined);
    },
    [homeBasePath, refreshPortalFeeds, refreshSavedAttempts]
  );

  const attemptSync = useAttemptSync(activeSession, restoredState, handleServerKickout);

  // Server clock offset captured once per attempt.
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
      const wallLeft = computeRemainingSecondsFromDeadline(
        activeSession.expiresAt,
        getClockOffset()
      );
      attemptSync.setRemainingSeconds(wallLeft);
    }
  }, [activeSession, attemptSync, getClockOffset]);

  const latestAnswersRef = useRef(attemptSync.answers);
  latestAnswersRef.current = attemptSync.answers;
  const latestClearedRef = useRef(attemptSync.clearedQuestionIds);
  latestClearedRef.current = attemptSync.clearedQuestionIds;
  const latestRemainingRef = useRef(attemptSync.remainingSeconds);
  latestRemainingRef.current = attemptSync.remainingSeconds;
  const latestQuestionTimesRef = useRef(attemptSync.questionTimeSeconds);
  latestQuestionTimesRef.current = attemptSync.questionTimeSeconds;
  const latestActiveSecondsRef = useRef(attemptSync.activeSeconds);
  latestActiveSecondsRef.current = attemptSync.activeSeconds;

  const handleSubmissionSucceeded = useCallback(
    (result: AttemptResultRecord) => {
      setActiveSession(null);
      setRestoredState(null);
      setResults((prev) => [result, ...prev.filter((r) => r.attemptId !== result.attemptId)]);
      setSelectedResultId(result.attemptId);
      setActiveTab('results');
      setScreen('results');
      pushUrlSilently(`${homeBasePath}?a=${result.attemptId}`);
      refreshSavedAttempts();
      // Non-blocking refresh outside submit error handling so feed hiccups never
      // report a saved submission as failed.
      void refreshPortalFeeds().catch(() => undefined);
    },
    [homeBasePath, refreshPortalFeeds, refreshSavedAttempts]
  );

  const {
    isSubmittingExam,
    submitError,
    setSubmitError,
    handleFinalizeSubmit,
    resetSubmissionState,
    isAutoSubmitRetryPending,
  } = useAttemptSubmission({
    activeSession,
    latestAnswersRef,
    latestClearedRef,
    latestRemainingRef,
    latestQuestionTimesRef,
    latestActiveSecondsRef,
    getClockOffset,
    onSubmissionSucceeded: handleSubmissionSucceeded,
    onTelegramAuthFailure: reportTelegramAuthFailure,
  });

  resetSubmissionRef.current = resetSubmissionState;

  // Boot direct links + feeds when authenticated.
  useEffect(() => {
    if (!authReady) return;
    const tgWin = (window as unknown as TelegramWebAppWindow).Telegram?.WebApp;
    try {
      tgWin?.ready?.();
      tgWin?.expand?.();
    } catch {
      // ignore outside Telegram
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
      setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
    }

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
    const bootCapture = captureCurrentStudentIdentity();
    const bootSeq = ++feedSeqRef.current;
    (async () => {
      try {
        const [batchesRes, resultsRes] = await Promise.allSettled([
          listStudentBatches(),
          listStudentResults(),
        ]);
        if (
          !mounted ||
          bootSeq !== feedSeqRef.current ||
          !isCurrentStudentIdentityCapture(bootCapture)
        ) {
          return;
        }
        const studentFeed =
          batchesRes.status === 'fulfilled'
            ? batchesRes.value
            : getCachedStudentFeed() ?? { batches: [], attemptedExams: [] };
        const batchFeeds = studentFeed.batches;
        const allResults =
          resultsRes.status === 'fulfilled'
            ? resultsRes.value.results
            : getCachedStudentResults();
        const bootErrors: string[] = [];

        if (batchesRes.status === 'rejected') {
          if (isTelegramAuthFailureError(batchesRes.reason)) {
            reportTelegramAuthFailure();
          }
          bootErrors.push(
            batchesRes.reason instanceof Error
              ? batchesRes.reason.message
              : 'Could not load your batches.'
          );
        }
        if (resultsRes.status === 'rejected') {
          if (isTelegramAuthFailureError(resultsRes.reason)) {
            reportTelegramAuthFailure();
          }
          bootErrors.push(
            resultsRes.reason instanceof Error
              ? resultsRes.reason.message
              : 'Could not load your results.'
          );
        } else if (resultsRes.value.syncError) {
          bootErrors.push(resultsRes.value.syncError);
        }

        if (bootErrors.length > 0) setFeedError(bootErrors.join(' '));
        else feedLoadedAtRef.current = Date.now();

        const allExams = await listExams(studentFeed);
        if (
          !mounted ||
          bootSeq !== feedSeqRef.current ||
          !isCurrentStudentIdentityCapture(bootCapture)
        ) {
          return;
        }
        setBatches(batchFeeds);
        setExams(allExams);
        setResults(allResults);
        refreshSavedAttempts();
        void runPendingReconciliation().catch(() => undefined);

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
            if (isTelegramAuthFailureError(err)) {
              reportTelegramAuthFailure();
            }
            if (mounted && isCurrentStudentIdentityCapture(bootCapture)) {
              setOpenExamError(
                err instanceof Error ? err.message : 'Could not load this exam.'
              );
            }
            return null;
          });
          if (!mounted || !isCurrentStudentIdentityCapture(bootCapture)) return;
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
          } else {
            const directResult = await fetchResultReviewById(target.attemptId).catch(
              () => null
            );
            if (!mounted || !isCurrentStudentIdentityCapture(bootCapture)) return;
            if (directResult) {
              setResults((prev) => [
                directResult,
                ...prev.filter((r) => r.attemptId !== directResult.attemptId),
              ]);
              setSelectedResultId(directResult.attemptId);
              setActiveTab('results');
              setScreen('results');
            }
          }
        }
      } finally {
        if (mounted) setBooting(false);
      }
    })();

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady]);

  const handleSelectTab = useCallback(
    (tab: NavigationTab) => {
      setActiveTab(tab);
      setForceTelegramGate(false);
      setForceWebsiteGate(false);
      setExamNotFoundCode(null);
      setStartError(null);
      setOpenExamError(null);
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
        void refreshPortalFeeds().catch(() => undefined);
      }
    },
    [homeBasePath, refreshSavedAttempts, refreshPortalFeeds]
  );

  const handleOpenExam = useCallback(
    async (publicCode: string) => {
      const capture = captureCurrentStudentIdentity();
      setForceTelegramGate(false);
      setForceWebsiteGate(false);
      setStartError(null);
      setOpenExamError(null);
      try {
        const meta = await getExamMeta(publicCode);
        if (!isCurrentStudentIdentityCapture(capture)) return;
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
        if (isTelegramAuthFailureError(err)) {
          reportTelegramAuthFailure();
        }
        if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
          return;
        }
        setSelectedExam(null);
        setExamNotFoundCode(publicCode);
        setOpenExamError(
          err instanceof Error
            ? err.message
            : 'Could not load this exam. Check your connection.'
        );
        setScreen('exam-details');
      }
      if (isCurrentStudentIdentityCapture(capture)) {
        refreshSavedAttempts();
      }
    },
    [refreshSavedAttempts, reportTelegramAuthFailure]
  );

  const handleBatchEnrolled = useCallback(
    async (feed: EnrolledBatchFeed, capture?: StudentIdentityCapture) => {
      if (capture && !isCurrentStudentIdentityCapture(capture)) return;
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

  const pendingRankedBlockReason = useMemo(() => {
    if (!selectedExam) return null;
    const code = selectedExam.public_code.toLowerCase();
    const pendingMatch = listPendingReconciliationAttempts().find(
      (snap) => snap.examCode.toLowerCase() === code
    );
    if (pendingMatch) {
      return 'You have an unsynced ranked attempt on this device for this exam. Sync pending results from the top banner before starting a new attempt.';
    }
    const ackMatch = awaitingAckAttempts.find(
      (snap) => snap.examCode.toLowerCase() === code
    );
    if (ackMatch) {
      return 'Please acknowledge the retained offline attempt notice before starting a new attempt for this exam.';
    }
    return null;
  }, [selectedExam, awaitingAckAttempts, pendingReconcileCount]);

  const handleStartExam = useCallback(
    async (params: { candidateName: string; rollNumber: string; isPractice: boolean }) => {
      if (!selectedExam) return;
      if (!params.isPractice && pendingRankedBlockReason) {
        setStartError(pendingRankedBlockReason);
        return;
      }
      const capture = captureCurrentStudentIdentity();
      const seq = ++startSeqRef.current;
      const existingActive = loadSavedAttempt(selectedExam.public_code);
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
        if (!isCurrentStudentIdentityCapture(capture)) return;
        // Clear only the previous active snapshot (never pending/awaitingAck snapshots).
        if (existingActive) {
          clearSavedAttempt(
            selectedExam.public_code,
            capture.identity,
            existingActive.attemptId
          );
        }
        refreshSavedAttempts();
        setRestoredState(null);
        setSubmitError(null);
        setActiveSession(session);
        setScreen('live-exam');
      } catch (err) {
        if (isTelegramAuthFailureError(err)) {
          reportTelegramAuthFailure();
        }
        if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
          return;
        }
        if (err instanceof ApiError && err.code === 'TELEGRAM_ONLY') {
          setForceTelegramGate(true);
        } else if (err instanceof ApiError && err.code === 'WEBSITE_ONLY') {
          setForceWebsiteGate(true);
        } else {
          setStartError(
            err instanceof Error ? err.message : 'Unable to start this exam right now.'
          );
        }
      } finally {
        if (seq === startSeqRef.current) setIsStartingExam(false);
      }
    },
    [
      pendingRankedBlockReason,
      refreshSavedAttempts,
      reportTelegramAuthFailure,
      selectedExam,
      setSubmitError,
    ]
  );

  const handleResumeAttempt = useCallback(async () => {
    if (!selectedExam) return;
    const capture = captureCurrentStudentIdentity();
    const saved = loadSavedAttempt(selectedExam.public_code);
    if (!saved) return;
    if (saved.ownerIdentity && saved.ownerIdentity !== capture.identity) return;

    const seq = ++startSeqRef.current;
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

      if (!isCurrentStudentIdentityCapture(capture)) return;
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
      if (isTelegramAuthFailureError(err)) {
        reportTelegramAuthFailure();
      }
      if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
        return;
      }
      if (err instanceof ApiError && err.code === 'TELEGRAM_ONLY') {
        setForceTelegramGate(true);
      } else if (err instanceof ApiError && err.code === 'WEBSITE_ONLY') {
        setForceWebsiteGate(true);
      } else {
        setStartError(
          err instanceof Error ? err.message : 'Unable to resume this exam right now.'
        );
      }
    } finally {
      if (seq === startSeqRef.current) setIsStartingExam(false);
    }
  }, [reportTelegramAuthFailure, selectedExam, setSubmitError]);

  const handleDiscardSavedAttempt = useCallback(() => {
    if (!selectedExam) return;
    const saved = loadSavedAttempt(selectedExam.public_code);
    clearSavedAttempt(
      selectedExam.public_code,
      undefined,
      saved?.attemptId
    );
    refreshSavedAttempts();
  }, [selectedExam, refreshSavedAttempts]);

  // Keep hard-cutoff countdown running while on ExamReviewScreen.
  useEffect(() => {
    if (screen !== 'exam-review' || !activeSession) return;
    if (attemptSync.isPaused && activeSession.isPractice) return;
    if (attemptSync.remainingSeconds <= 0) {
      if (!activeSession.isPractice && !isAutoSubmitRetryPending()) {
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
    isAutoSubmitRetryPending,
  ]);

  // Browser Back during live attempt: key sentinel by attemptId so toggling
  // between live-exam and exam-review does not stack duplicate history entries.
  const inLiveAttempt = screen === 'live-exam' || screen === 'exam-review';
  const liveAttemptId = inLiveAttempt ? activeSession?.attemptId ?? null : null;
  const historyGuardAttemptIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!liveAttemptId) {
      historyGuardAttemptIdRef.current = null;
      return;
    }
    if (historyGuardAttemptIdRef.current !== liveAttemptId) {
      historyGuardAttemptIdRef.current = liveAttemptId;
      try {
        window.history.pushState({ pqAttemptGuard: liveAttemptId }, '', window.location.href);
      } catch {
        return;
      }
    }
    const onPopState = () => {
      try {
        window.history.pushState({ pqAttemptGuard: liveAttemptId }, '', window.location.href);
      } catch {
        // ignore history errors in sandboxed iframes
      }
      setLeaveAttemptConfirmOpen(true);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [liveAttemptId]);

  // Telegram Mini App: BackButton navigation + protect live attempts.
  useEffect(() => {
    const tg = (window as unknown as TelegramWebAppWindow).Telegram?.WebApp as
      | (TelegramWebAppWindow['Telegram'] extends { WebApp?: infer W } ? W : never)
      | undefined;
    const webApp = tg as unknown as
      | {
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
        }
      | undefined;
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

  const handleReviewSolutions = useCallback(
    (attemptId: string) => {
      const capture = captureCurrentStudentIdentity();
      const record = results.find((r) => r.attemptId === attemptId);
      if (record?.ownerIdentity && record.ownerIdentity !== capture.identity) return;
      setSelectedResultId(attemptId);
      setReviewError(null);
      setScreen('answers');

      if (!record) {
        if (reviewFetchInFlightRef.current.has(attemptId)) return;
        reviewFetchInFlightRef.current.add(attemptId);
        setReviewLoadingId(attemptId);
        fetchResultReviewById(attemptId)
          .then((fresh) => {
            if (!isCurrentStudentIdentityCapture(capture)) return;
            if (fresh) {
              setResults((prev) => [
                fresh,
                ...prev.filter((r) => r.attemptId !== fresh.attemptId),
              ]);
            } else {
              setReviewError({
                attemptId,
                message: 'Could not find this result record.',
              });
            }
          })
          .catch((err) => {
            if (isTelegramAuthFailureError(err)) reportTelegramAuthFailure();
            if (
              isStaleStudentIdentityError(err) ||
              !isCurrentStudentIdentityCapture(capture)
            ) {
              return;
            }
            setReviewError({
              attemptId,
              message:
                err instanceof Error && err.message
                  ? err.message
                  : 'Could not load solutions. Check your connection and try again.',
            });
          })
          .finally(() => {
            reviewFetchInFlightRef.current.delete(attemptId);
            if (isCurrentStudentIdentityCapture(capture)) {
              setReviewLoadingId((prev) => (prev === attemptId ? null : prev));
            }
          });
        return;
      }

      if (!needsReviewRefetch(record)) return;
      if (reviewFetchInFlightRef.current.has(attemptId)) return;
      reviewFetchInFlightRef.current.add(attemptId);
      setReviewLoadingId(attemptId);
      refreshResultReview(record, capture)
        .then((fresh) => {
          if (!isCurrentStudentIdentityCapture(capture)) return;
          if (fresh) {
            setResults((prev) => prev.map((r) => (r.attemptId === attemptId ? fresh : r)));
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
          if (isTelegramAuthFailureError(err)) reportTelegramAuthFailure();
          if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
            return;
          }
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
          if (isCurrentStudentIdentityCapture(capture)) {
            setReviewLoadingId((prev) => (prev === attemptId ? null : prev));
          }
        });
    },
    [reportTelegramAuthFailure, results]
  );

  // If the user enters the answers screen for a resultId missing locally,
  // attempt one fetch instead of silently showing results[0].
  useEffect(() => {
    if (screen !== 'answers' || !selectedResultId) return;
    if (results.some((r) => r.attemptId === selectedResultId)) return;
    if (missingResultAttemptedRef.current.has(selectedResultId)) return;
    missingResultAttemptedRef.current.add(selectedResultId);
    handleReviewSolutions(selectedResultId);
  }, [screen, selectedResultId, results, handleReviewSolutions]);

  const handleToggleBookmark = useCallback((questionId: string) => {
    const next = toggleBookmarkedQuestionId(questionId);
    setBookmarkedIds(next);
  }, []);

  const handleClearLocalData = useCallback(async () => {
    const capture = captureCurrentStudentIdentity();
    feedLoadedAtRef.current = null;
    resetSubmissionState();
    try {
      localStorage.removeItem('qb_student_results_v2');
      localStorage.removeItem('qb_student_bookmarks_v2');
      localStorage.removeItem('qb_student_batches_v1');
      localStorage.removeItem('qb_student_feed_cache_v1');
      localStorage.removeItem('qb_student_identity_v1');
      localStorage.removeItem('qb_last_name');
      localStorage.removeItem('qb_last_roll');
      for (const att of listAllSavedAttempts()) {
        clearSavedAttempt(att.examCode, capture.identity, att.attemptId);
      }
      clearStudentClientId();
    } catch {
      // ignore
    }
    // Synchronously wipe visible state so cleared data never lingers during async refresh.
    setBatches([]);
    setExams([]);
    setResults([]);
    setSavedAttempts([]);
    setSelectedExam(null);
    setActiveSession(null);
    setRestoredState(null);
    setFeedError(null);
    setBookmarkedIds([]);
    setSelectedResultId(null);
    setSelectedBatchId('');
    setPendingReconcileCount(0);
    setAwaitingAckAttempts([]);

    try {
      const { clearScratchpadStrokes } = await import('./components/ScratchpadModal');
      clearScratchpadStrokes();
    } catch {
      // scratchpad module unavailable - nothing to clear
    }
    if (guestUser) {
      clearGuestStateForReset();
      resetForIdentitySwitch(false);
      return;
    }
    await refreshPortalFeeds().catch(() => undefined);
  }, [
    clearGuestStateForReset,
    guestUser,
    refreshPortalFeeds,
    resetForIdentitySwitch,
    resetSubmissionState,
  ]);

  if (!isTelegramMode && !authChecked) {
    return (
      <MotionConfig reducedMotion="user">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
          <BootLoadingScreen status={bootStatus} />
        </motion.div>
      </MotionConfig>
    );
  }

  if (telegramIdentityUnavailable) {
    return (
      <div className="min-h-dvh bg-stone-50 flex items-center justify-center p-4">
        <div className="max-w-sm w-full exam-surface rounded-xl p-5 text-center space-y-3">
          <h1 className="text-base font-bold text-stone-900">Telegram Identity Unavailable</h1>
          <p className="text-xs text-stone-600 leading-relaxed">
            PrimeQuiz could not verify your Telegram Mini App session. Please reopen this quiz
            from your Telegram bot chat instead of opening the cached link directly.
          </p>
          <button
            type="button"
            onClick={() => {
              const ctx = refreshTelegramContext();
              if (ctx.initData) {
                void refreshPortalFeeds().catch(() => undefined);
              }
            }}
            className="min-h-10 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!isTelegramMode && !webUser?.emailVerified && !guestUser) {
    return (
      <MotionConfig reducedMotion="user">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
        >
          <StudentLogin
            webUser={webUser}
            initialGuestName={getStoredGuestStudent()?.name ?? ''}
            onVerified={handleWebVerified}
            onGuestLogin={handleGuestLogin}
            onSignOut={handleWebSignOut}
          />
        </motion.div>
      </MotionConfig>
    );
  }

  if (booting) {
    return (
      <MotionConfig reducedMotion="user">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
          <BootLoadingScreen status={bootStatus} />
        </motion.div>
      </MotionConfig>
    );
  }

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
        const capture = captureCurrentStudentIdentity();
        setLeaveAttemptConfirmOpen(false);
        void attemptSync.syncNow().finally(() => {
          if (!isCurrentStudentIdentityCapture(capture)) return;
          setActiveSession(null);
          setRestoredState(null);
          handleSelectTab('home');
        });
      }}
    />
  );

  // Direct-Link delivery gate
  if (screen === 'exam-details' && selectedExam) {
    const deliveryMode = resolveDeliveryChannel(selectedExam);
    if (
      shouldBlockWithTelegramGate({ deliveryMode, hasTelegramInitData, forceTelegramGate })
    ) {
      return (
        <TelegramOnlyGate
          exam={selectedExam}
          onBackHome={() => handleSelectTab('home')}
        />
      );
    }
    if (
      shouldBlockWithWebsiteGate({ deliveryMode, hasTelegramInitData, forceWebsiteGate })
    ) {
      return (
        <TelegramOnlyGate
          exam={selectedExam}
          variant="website"
          onBackHome={() => handleSelectTab('home')}
        />
      );
    }
  }

  // Focused Fullscreen Exam Flows
  if (screen === 'live-exam' && activeSession) {
    return (
      <>
        <Suspense fallback={<ScreenFallback variant="live-exam" />}>
          <LiveExamScreen
            photoUrl={telegramUser?.photo_url || webUser?.picture}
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
            onRetrySubmit={() => void handleFinalizeSubmit(true, { manualRetry: true })}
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
                disabled={isSubmittingExam}
                onClick={() => void handleFinalizeSubmit(false, { manualRetry: true })}
                className="shrink-0 min-h-10 px-3 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                {isSubmittingExam ? 'Retrying...' : 'Retry'}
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
        <div className="min-h-dvh bg-stone-50 flex items-center justify-center p-4">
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
          webUser={isTelegramMode ? null : webUser}
          guestUser={isTelegramMode ? null : guestUser}
          savedAttempt={matchingSaved}
          isStarting={isStartingExam}
          startError={startError}
          pendingRankedBlockReason={pendingRankedBlockReason}
          onStartExam={handleStartExam}
          onResumeAttempt={handleResumeAttempt}
          onDiscardSavedAttempt={handleDiscardSavedAttempt}
          onSwitchToAccount={guestUser ? handleGuestSignOut : undefined}
          onBack={() => handleSelectTab('home')}
        />
      </Suspense>
    );
  }

  if (screen === 'answers') {
    const targetResult = selectedResultId
      ? results.find((r) => r.attemptId === selectedResultId) ?? null
      : null;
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
            onAcknowledgeOfflineUnsynced={() =>
              handleAcknowledgeOfflineUnsynced(targetResult.attemptId)
            }
            onToggleBookmark={handleToggleBookmark}
            onBack={() => {
              setActiveTab('results');
              setScreen('results');
            }}
          />
        </Suspense>
      );
    }

    const isLoadingTarget = Boolean(
      selectedResultId && reviewLoadingId === selectedResultId
    );
    if (isLoadingTarget) {
      return <ScreenFallback variant="answers" />;
    }

    return (
      <div className="min-h-dvh bg-stone-50 flex items-center justify-center p-4">
        <div className="max-w-sm w-full exam-surface rounded-xl p-5 text-center space-y-3">
          <h1 className="text-base font-bold text-stone-900">Result Not Found</h1>
          <p className="text-xs text-stone-600 leading-relaxed">
            {reviewError?.attemptId === selectedResultId
              ? reviewError.message
              : 'We could not find that attempt result. Try refreshing your results or return to your results list.'}
          </p>
          <div className="flex flex-wrap gap-2 justify-center">
            {selectedResultId && (
              <button
                type="button"
                onClick={() => {
                  missingResultAttemptedRef.current.delete(selectedResultId);
                  handleReviewSolutions(selectedResultId);
                }}
                className="min-h-10 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
              >
                Refresh Result
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('results');
                setScreen('results');
              }}
              className="min-h-10 px-4 py-2 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-xs font-semibold cursor-pointer"
            >
              Back to Results
            </button>
          </div>
        </div>
      </div>
    );
  }

  const unacknowledgedResult = results.find((r) => r.offlineUnsyncedChangesDidNotCount);
  const retainedWithoutResult = awaitingAckAttempts.find(
    (snap) =>
      !results.some(
        (r) => r.attemptId === snap.attemptId && r.offlineUnsyncedChangesDidNotCount
      )
  );

  const showFeedSkeleton =
    feedRefreshing &&
    feedLoadedAtRef.current === null &&
    batches.length === 0 &&
    exams.length === 0 &&
    results.length === 0 &&
    !feedError &&
    (screen === 'home' ||
      screen === 'exams' ||
      screen === 'results' ||
      screen === 'leaderboard');

  // Standard Portal Shell with Compact Top Bar & Mobile Bottom Dock
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        initial={enteredFromLogin ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        className="min-h-dvh bg-stone-50 flex flex-col"
      >
        <Navigation
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          telegramUser={telegramUser}
          webUser={isTelegramMode ? null : webUser}
          guestUser={isTelegramMode ? null : guestUser}
        />

        {authActionError && (
          <div
            role="alert"
            className="mx-3 mt-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-medium px-4 py-3"
          >
            {authActionError}
          </div>
        )}

        {pendingReconcileCount > 0 && (
          <div
            role="status"
            className="mx-3 mt-3 rounded-xl border border-teal-200 bg-teal-50 text-teal-900 text-xs font-medium px-4 py-3 flex items-center gap-3"
          >
            <span className="flex-1">
              {pendingReconcileCount === 1
                ? '1 ended exam has unsynced answers saved on this device.'
                : `${pendingReconcileCount} ended exams have unsynced answers saved on this device.`}{' '}
              {OFFLINE_UNSYNCED_PENDING_WARNING}
            </span>
            <button
              type="button"
              disabled={reconcilingPending}
              onClick={() => void runPendingReconciliation().catch(() => undefined)}
              className="shrink-0 min-h-9 px-3 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              {reconcilingPending ? 'Syncing...' : 'Sync now'}
            </button>
          </div>
        )}
        {unacknowledgedResult && screen !== 'results' && (
          <div
            role="alert"
            className="mx-3 mt-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium px-4 py-3 flex items-center gap-3"
          >
            <span className="flex-1">
              Offline changes did not count for {unacknowledgedResult.examTitle}.{' '}
              {OFFLINE_UNSYNCED_WARNING} Your unsynced copy is saved until you
              acknowledge the result.
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedResultId(unacknowledgedResult.attemptId);
                setActiveTab('results');
                setScreen('results');
              }}
              className="shrink-0 min-h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
            >
              View result
            </button>
          </div>
        )}
        {retainedWithoutResult && (
          <div
            role="alert"
            className="mx-3 mt-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium px-4 py-3 flex items-center gap-3"
          >
            <span className="flex-1">
              Offline changes did not count for {retainedWithoutResult.examTitle}.{' '}
              {OFFLINE_UNSYNCED_WARNING} Your unsynced copy is saved on this device until
              you acknowledge this.
            </span>
            <button
              type="button"
              onClick={() => handleAcknowledgeRetainedSnapshot(retainedWithoutResult)}
              className="shrink-0 min-h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
            >
              I understand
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
              onClick={() => void refreshPortalFeeds().catch(() => undefined)}
              className="shrink-0 min-h-10 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              {feedRefreshing ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}
        <main className="flex-1 pb-24 md:pb-8">
          <Suspense fallback={<ScreenFallback variant={screen as SkeletonVariant} />}>
            {showFeedSkeleton && <ScreenFallback variant={screen as SkeletonVariant} />}

            {visitedTabs.has('home') && (
              <div hidden={screen !== 'home' || showFeedSkeleton}>
                <HomeScreen
                  exams={exams}
                  batches={batches}
                  results={results}
                  savedAttempts={savedAttempts}
                  telegramUser={telegramUser}
                  webUser={isTelegramMode ? null : webUser}
                  guestUser={isTelegramMode ? null : guestUser}
                  isActive={screen === 'home' && !showFeedSkeleton}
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
              </div>
            )}

            {visitedTabs.has('exams') && (
              <div hidden={screen !== 'exams' || showFeedSkeleton}>
                <ExamsScreen
                  exams={exams}
                  batches={batches}
                  selectedBatchId={selectedBatchId}
                  savedAttempts={savedAttempts}
                  isActive={screen === 'exams' && !showFeedSkeleton}
                  onSelectBatchId={setSelectedBatchId}
                  onOpenJoinBatch={() => {
                    setPendingBatchCode(null);
                    setBatchModalOpen(true);
                  }}
                  onOpenExam={handleOpenExam}
                />
              </div>
            )}

            {visitedTabs.has('results') && (
              <div hidden={screen !== 'results' || showFeedSkeleton}>
                <ResultsScreen
                  photoUrl={telegramUser?.photo_url || webUser?.picture}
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
                  onAcknowledgeOfflineUnsynced={handleAcknowledgeOfflineUnsynced}
                />
              </div>
            )}

            {visitedTabs.has('leaderboard') && (
              <div hidden={screen !== 'leaderboard' || showFeedSkeleton}>
                <LeaderboardScreen
                  exams={exams}
                  results={results}
                  initialExamCode={leaderboardExamCode}
                />
              </div>
            )}

            {visitedTabs.has('profile') && (
              <div hidden={screen !== 'profile'}>
                <ProfileScreen
                  telegramUser={telegramUser}
                  webUser={isTelegramMode ? null : webUser}
                  guestUser={isTelegramMode ? null : guestUser}
                  results={results}
                  bookmarkedCount={bookmarkedIds.length}
                  onClearLocalData={handleClearLocalData}
                  onSignOut={
                    isTelegramMode
                      ? undefined
                      : guestUser
                      ? handleGuestSignOut
                      : handleWebSignOut
                  }
                  onSwitchToAccount={guestUser ? handleGuestSignOut : undefined}
                />
              </div>
            )}
          </Suspense>
        </main>

        <Suspense fallback={null}>
          <BatchEnrollModal
            open={batchModalOpen}
            initialCode={pendingBatchCode}
            telegramUser={telegramUser}
            webUser={isTelegramMode ? null : webUser}
            guestUser={isTelegramMode ? null : guestUser}
            hasTelegramInitData={hasTelegramInitData}
            onEnrolled={handleBatchEnrolled}
            onClose={() => {
              setBatchModalOpen(false);
              setPendingBatchCode(null);
            }}
          />
        </Suspense>
        {leaveAttemptConfirm}
      </motion.div>
    </MotionConfig>
  );
}
