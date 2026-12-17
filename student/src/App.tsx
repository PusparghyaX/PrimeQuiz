import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  acknowledgeOfflineUnsyncedResultRecord,
  ApiError,
  captureCurrentStudentIdentity,
  clearStudentClientId,
  examsFromFeed,
  getBookmarkedQuestionIds,
  getCachedStudentFeed,
  getActiveGuestStudent,
  getCachedStudentResults,
  getCurrentStudentStorageIdentity,
  getStoredGuestStudent,
  getExamMeta,
  getTelegramContext,
  isCurrentStudentIdentityCapture,
  isStaleStudentIdentityError,
  listExams,
  listStudentBatches,
  listStudentResults,
  refreshResultReview,
  setWebStudentUid,
  signInAsGuest,
  signOutGuest,
  startExamAttempt,
  syncStudentAccount,
  submitExamAttempt,
  syncBrowserStudentIdentity,
  toggleBookmarkedQuestionId,
  type StudentIdentityCapture,
  type TelegramWebAppWindow,
} from './api';
import { BootLoadingScreen } from './components/LoadingSkeleton';
import { Navigation } from './components/Navigation';
import { TabSkeleton, type SkeletonVariant } from './components/TabSkeleton';
import { ConfirmModal } from './components/ConfirmModal';
import { hasOpenModal } from './components/Modal';
import { TelegramOnlyGate } from './components/TelegramOnlyGate';
import { StudentLogin } from './components/StudentLogin';
import { signOutFirebase, subscribeFirebaseAuth } from './firebase';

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
import type {
  ActiveAttemptSession,
  AppScreen,
  AttemptResultRecord,
  EnrolledBatchFeed,
  ExamMeta,
  GuestStudentUser,
  KickoutReason,
  LocalAttemptState,
  NavigationTab,
  TelegramUser,
  WebStudentUser,
} from './types';
import {
  computeRemainingSecondsFromDeadline,
  needsReviewRefetch,
  parseDirectLinkTarget,
  resolveSelectedBatchId,
  resolveDeliveryChannel,
  shouldBlockWithTelegramGate,
  shouldBlockWithWebsiteGate,
  shouldRefetchFeeds,
} from './utils/examLogic';
import {
  OFFLINE_UNSYNCED_PENDING_WARNING,
  OFFLINE_UNSYNCED_WARNING,
} from './utils/reconciliation';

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
  // Web mode requires a verified Firebase student account or an active
  // guest session on this device. Inside Telegram the Mini App
  // identity is used, Firebase never loads, and guest never applies.
  const [isTelegramMode] = useState(() => getTelegramContext().isInsideTelegram);
  const [webUser, setWebUser] = useState<WebStudentUser | null>(null);
  const [guestUser, setGuestUser] = useState<GuestStudentUser | null>(() =>
    getTelegramContext().isInsideTelegram ? null : getActiveGuestStudent()
  );
  const [authChecked, setAuthChecked] = useState(isTelegramMode);
  const authReady =
    isTelegramMode || Boolean(webUser?.emailVerified) || Boolean(guestUser);
  const syncedAccountUidRef = useRef<string | null>(null);
  // True once a web sign in lands on the portal, so the login to home
  // handover fades/slides in instead of swapping instantly.
  const [enteredFromLogin, setEnteredFromLogin] = useState(false);
  const prevAuthReadyRef = useRef(authReady);
  useEffect(() => {
    if (authReady && !prevAuthReadyRef.current && !isTelegramMode) {
      setEnteredFromLogin(true);
      setBootStatus('Loading your exams...');
    }
    prevAuthReadyRef.current = authReady;
  }, [authReady, isTelegramMode]);
  const [forceTelegramGate, setForceTelegramGate] = useState(false);
  const [forceWebsiteGate, setForceWebsiteGate] = useState(false);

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
  const [awaitingAckAttempts, setAwaitingAckAttempts] = useState<LocalAttemptState[]>(
    () => listAwaitingAcknowledgementAttempts()
  );
  const reconcileSeqRef = useRef(0);
  const startSeqRef = useRef(0);
  const submitSeqRef = useRef(0);

  const refreshSavedAttempts = useCallback(() => {
    setSavedAttempts(listAllSavedAttempts());
    setPendingReconcileCount(listPendingReconciliationAttempts().length);
    setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
  }, []);

  // Sequencing: only the latest feed load may apply its result, so a slow
  // earlier refresh can never overwrite newer data (e.g. just-enrolled
  // batch vanishing back to an empty feed).
  const feedSeqRef = useRef(0);
  const feedLoadedAtRef = useRef<number | null>(null);
  const [feedRefreshing, setFeedRefreshing] = useState(false);

  const refreshPortalFeeds = useCallback(async () => {
    const capture = captureCurrentStudentIdentity();
    const seq = ++feedSeqRef.current;
    setFeedRefreshing(true);
    try {
      // Partial success applies: one failing feed must not discard the
      // other (all-or-nothing left stale/empty exams and results).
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
        void refreshPortalFeeds();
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
      setResults((prev) =>
        prev.map((r) => (r.attemptId === attemptId ? updated : r))
      );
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

  // Drop every trace of the previous account from screen state and
  // invalidate its in-flight work. Used on Telegram account switches
  // and web sign-in, sign-out and account switches alike.
  const resetForIdentitySwitch = useCallback(
    (refresh: boolean) => {
      feedLoadedAtRef.current = null;
      feedSeqRef.current += 1;
      reconcileSeqRef.current += 1;
      startSeqRef.current += 1;
      submitSeqRef.current += 1;
      submittingRef.current = false;
      if (submitRetryRef.current.timer) {
        window.clearTimeout(submitRetryRef.current.timer);
      }
      submitRetryRef.current = { attempts: 0, timer: null, capture: null };
      reviewFetchInFlightRef.current.clear();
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
      setSubmitError(null);
      setFeedError(null);
      setOpenExamError(null);
      setReviewError(null);
      setReviewLoadingId(null);
      setIsStartingExam(false);
      setIsSubmittingExam(false);
      setReconcilingPending(false);
      setFeedRefreshing(false);
      setActiveTab('home');
      setScreen('home');
      if (refresh) void refreshPortalFeeds();
    },
    [refreshPortalFeeds]
  );

  // Web student auth. Never subscribed inside Telegram.
  useEffect(() => {
    if (isTelegramMode) return;
    return subscribeFirebaseAuth((user) => {
      setWebUser(user);
      setAuthChecked(true);
      if (user) {
        // Real account takes over. The stored guest identity is kept,
        // so the same guest can return after signing out, but the
        // guest session itself ends here.
        signOutGuest();
        setGuestUser(null);
      }
      if (!user) syncedAccountUidRef.current = null;
      const { switched } = setWebStudentUid(user?.uid ?? null);
      if (switched) {
        resetForIdentitySwitch(Boolean(user?.emailVerified));
      }
    });
  }, [isTelegramMode, resetForIdentitySwitch]);

  // Create or link the Worker student account once per signed-in uid.
  useEffect(() => {
    if (isTelegramMode || !webUser?.emailVerified) return;
    if (syncedAccountUidRef.current === webUser.uid) return;
    syncedAccountUidRef.current = webUser.uid;
    syncStudentAccount().catch((err) => {
      if (err instanceof ApiError && err.code === 'EMAIL_VERIFICATION_REQUIRED') {
        // Token claim and Worker disagree: back to the verification
        // screen, where a token refresh resolves it.
        syncedAccountUidRef.current = null;
        setWebUser((prev) => (prev ? { ...prev, emailVerified: false } : prev));
      }
      // Other failures surface through the feed loads, which also
      // create or link the account on the Worker.
    });
  }, [isTelegramMode, webUser]);

  const handleWebSignOut = useCallback(() => {
    void signOutFirebase();
  }, []);

  const handleWebVerified = useCallback((user: WebStudentUser) => {
    signOutGuest();
    setGuestUser(null);
    setWebUser(user);
    setAuthChecked(true);
    setWebStudentUid(user.uid);
  }, []);

  const handleGuestLogin = useCallback(
    (name: string) => {
      const { guest } = signInAsGuest(name);
      setGuestUser(guest);
      // Drop any previous identity state before the guest portal shows,
      // then load this guest feed and results.
      resetForIdentitySwitch(true);
    },
    [resetForIdentitySwitch]
  );

  // Guest sign out and switch to a real account both land on the login
  // screen. The stored guest identity stays for a later return.
  const handleGuestSignOut = useCallback(() => {
    signOutGuest();
    setGuestUser(null);
    resetForIdentitySwitch(false);
  }, [resetForIdentitySwitch]);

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
      if (
        result.ownerIdentity &&
        result.ownerIdentity !== getCurrentStudentStorageIdentity()
      ) {
        return;
      }
      setActiveSession(null);
      setRestoredState(null);
      // Result shows right away; only the rank stays pending until the
      // exam completes.
      setResults((prev) => [result, ...prev.filter((r) => r.attemptId !== result.attemptId)]);
      setSelectedResultId(result.attemptId);
      setActiveTab('results');
      setScreen('results');
      pushUrlSilently(`/?a=${result.attemptId}`);
      refreshSavedAttempts();
      await refreshPortalFeeds();
    },
    [refreshPortalFeeds, refreshSavedAttempts]
  );

  const attemptSync = useAttemptSync(activeSession, restoredState, handleServerKickout);

  // Initialize Telegram WebApp SDK + Direct Link Router (exams, batches, results).
  // In web mode this waits for a verified student account or an active
  // guest session, so feeds only load under the signed-in identity;
  // signing out and back in reruns it for the new identity.
  useEffect(() => {
    if (!authReady) return;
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
      setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
    }

    // Re-read the Telegram user whenever the app regains focus; if a different
    // account is active in the same browser/WebView, isolate caches immediately.
    const refreshTelegramUser = () => {
      const freshCtx = getTelegramContext();
      if (freshCtx.user) setTelegramUser(freshCtx.user);
      setHasTelegramInitData(Boolean(freshCtx.initData));
      const { switched } = syncBrowserStudentIdentity();
      if (switched) {
        resetForIdentitySwitch(true);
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
    const bootCapture = captureCurrentStudentIdentity();
    const bootSeq = ++feedSeqRef.current;
    (async () => {
      try {
        // allSettled: a failing feed must not silently empty the other,
        // and failures surface as error+retry, never fake empty states.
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
            : // Refresh failed: keep showing this identity cached feed,
              // never fake-empty and never a previous identity cache.
              (getCachedStudentFeed() ?? { batches: [], attemptedExams: [] });
        const batchFeeds = studentFeed.batches;
        const allResults =
          resultsRes.status === 'fulfilled'
            ? resultsRes.value
            : getCachedStudentResults();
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
        setSavedAttempts(listAllSavedAttempts());
        setPendingReconcileCount(listPendingReconciliationAttempts().length);
        setAwaitingAckAttempts(listAwaitingAcknowledgementAttempts());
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady]);

  const homeBasePath =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/student')
      ? '/student'
      : '/';

  const handleSelectTab = useCallback(
    (tab: NavigationTab) => {
      setActiveTab(tab);
      setForceTelegramGate(false);
        setForceWebsiteGate(false);
      setForceWebsiteGate(false);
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
    const capture = captureCurrentStudentIdentity();
    setForceTelegramGate(false);
        setForceWebsiteGate(false);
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
      if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
        return;
      }
      // Non-404 (offline/timeout/server): show retryable error, not "not found"
      setSelectedExam(null);
      setExamNotFoundCode(publicCode);
      setOpenExamError(
        err instanceof Error ? err.message : 'Could not load this exam. Check your connection.'
      );
      setScreen('exam-details');
    }
    if (isCurrentStudentIdentityCapture(capture)) {
      setSavedAttempts(listAllSavedAttempts());
    }
  }, []);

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

  const handleStartExam = useCallback(
    async (params: { candidateName: string; rollNumber: string; isPractice: boolean }) => {
      if (!selectedExam) return;
      const capture = captureCurrentStudentIdentity();
      const seq = ++startSeqRef.current;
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
        // Only discard the saved attempt once the fresh start succeeded,
        // and only the snapshot owned by the identity that started it.
        clearSavedAttempt(selectedExam.public_code, capture.identity);
        setRestoredState(null);
        setSubmitError(null);
        setActiveSession(session);
        setScreen('live-exam');
      } catch (err) {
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
    [selectedExam]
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
  const submitRetryRef = useRef<{
    attempts: number;
    timer: number | null;
    capture: StudentIdentityCapture | null;
  }>({
    attempts: 0,
    timer: null,
    capture: null,
  });
  const handleFinalizeSubmit = useCallback(
    async (autoSubmitted = false): Promise<boolean> => {
      if (!activeSession || submittingRef.current) return false;
      const capture = captureCurrentStudentIdentity();
      if (activeSession.ownerIdentity && activeSession.ownerIdentity !== capture.identity) {
        return false;
      }
      const seq = ++submitSeqRef.current;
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

        if (!isCurrentStudentIdentityCapture(capture)) return false;
        if (submitRetryRef.current.timer) {
          window.clearTimeout(submitRetryRef.current.timer);
          submitRetryRef.current.timer = null;
        }
        submitRetryRef.current.attempts = 0;
        submitRetryRef.current.capture = null;
        setSubmitError(null);
        if (result.offlineUnsyncedChangesDidNotCount) {
          // Retain the unsynced copy until the result is acknowledged.
          markSavedAttemptAwaitingAcknowledgement(
            activeSession.exam.public_code,
            result.attemptId,
            capture
          );
        } else {
          clearSavedAttempt(activeSession.exam.public_code, capture.identity);
        }
        setActiveSession(null);
        setRestoredState(null);
        // Show the result right away; only the rank stays pending until
        // the exam completes.
        setResults((prev) => [result, ...prev.filter((r) => r.attemptId !== result.attemptId)]);
        setSelectedResultId(result.attemptId);
        setActiveTab('results');
        setScreen('results');
        pushUrlSilently(`/?a=${result.attemptId}`);
        refreshSavedAttempts();
        await refreshPortalFeeds();
        return true;
      } catch (err) {
        if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
          if (submitRetryRef.current.timer) {
            window.clearTimeout(submitRetryRef.current.timer);
            submitRetryRef.current.timer = null;
          }
          submitRetryRef.current.attempts = 0;
          submitRetryRef.current.capture = null;
          return false;
        }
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
          submitRetryRef.current.capture = capture;
          submitRetryRef.current.timer = window.setTimeout(() => {
            // Never retry a previous account submit in a new session.
            if (!isCurrentStudentIdentityCapture(capture)) return;
            void handleFinalizeSubmitRef.current(true);
          }, delay);
        }
        return false;
      } finally {
        if (seq === submitSeqRef.current) {
          submittingRef.current = false;
          setIsSubmittingExam(false);
        }
      }
    },
    [activeSession, refreshPortalFeeds, refreshSavedAttempts, getClockOffset]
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
      const capture = captureCurrentStudentIdentity();
      const record = results.find((r) => r.attemptId === attemptId);
      if (record?.ownerIdentity && record.ownerIdentity !== capture.identity) return;
      setSelectedResultId(attemptId);
      setScreen('answers');
      if (!record || !needsReviewRefetch(record)) return;
      if (reviewFetchInFlightRef.current.has(attemptId)) return;
      reviewFetchInFlightRef.current.add(attemptId);
      setReviewLoadingId(attemptId);
      setReviewError(null);
      refreshResultReview(record, capture)
        .then((fresh) => {
          if (!isCurrentStudentIdentityCapture(capture)) return;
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
          if (
            isStaleStudentIdentityError(err) ||
            !isCurrentStudentIdentityCapture(capture)
          ) {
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
    [results]
  );

  const handleToggleBookmark = useCallback((questionId: string) => {
    const next = toggleBookmarkedQuestionId(questionId);
    setBookmarkedIds(next);
  }, []);

  const handleClearLocalData = useCallback(async () => {
    const capture = captureCurrentStudentIdentity();
    try {
      localStorage.removeItem('qb_student_results_v2');
      localStorage.removeItem('qb_student_bookmarks_v2');
      localStorage.removeItem('qb_student_batches_v1');
      localStorage.removeItem('qb_student_feed_cache_v1');
      localStorage.removeItem('qb_student_identity_v1');
      localStorage.removeItem('qb_last_name');
      localStorage.removeItem('qb_last_roll');
      for (const att of listAllSavedAttempts()) {
        clearSavedAttempt(att.examCode, capture.identity);
      }
      clearStudentClientId();
    } catch {
      // ignore
    }
    // Reset state synchronously. The data reset invalidates identity
    // captures by design, and a later account switch owns its own state.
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
      // The reset cleared the guest identity and client id, so the
      // guest session ends instead of recreating an anonymous one.
      setGuestUser(null);
      resetForIdentitySwitch(false);
      return;
    }
    await refreshPortalFeeds();
  }, [guestUser, refreshPortalFeeds, resetForIdentitySwitch]);

  if (!isTelegramMode && !authChecked) {
    return (
      <MotionConfig reducedMotion="user">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
          <BootLoadingScreen status={bootStatus} />
        </motion.div>
      </MotionConfig>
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

  // Direct-Link delivery gate: telegram-only exams block the website,
  // website-only exams block the Telegram Mini App, both allows either.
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
  }

  const unacknowledgedResult = results.find(
    (r) => r.offlineUnsyncedChangesDidNotCount
  );
  const retainedWithoutResult = awaitingAckAttempts.find(
    (snap) =>
      !results.some(
        (r) => r.attemptId === snap.attemptId && r.offlineUnsyncedChangesDidNotCount
      )
  );

  // First feed load after sign in (or an account switch) with nothing
  // cached yet: skeleton instead of a flash of empty states.
  const showFeedSkeleton =
    feedRefreshing &&
    feedLoadedAtRef.current === null &&
    batches.length === 0 &&
    exams.length === 0 &&
    results.length === 0 &&
    !feedError &&
    (screen === 'home' || screen === 'exams' || screen === 'results' || screen === 'leaderboard');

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
              onClick={() => void runPendingReconciliation()}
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
              {OFFLINE_UNSYNCED_WARNING} Your unsynced copy is saved on this device
              until you acknowledge this.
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
              onClick={() => void refreshPortalFeeds()}
              className="shrink-0 min-h-10 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              {feedRefreshing ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}
        <main className="flex-1 pb-24 md:pb-8">
          <motion.div
            key={screen}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
          <Suspense fallback={<ScreenFallback variant={screen as SkeletonVariant} />}>
          {showFeedSkeleton && <ScreenFallback variant={screen as SkeletonVariant} />}
          {screen === 'home' && !showFeedSkeleton && (
            <HomeScreen
              exams={exams}
              batches={batches}
              results={results}
              savedAttempts={savedAttempts}
              telegramUser={telegramUser}
              webUser={isTelegramMode ? null : webUser}
              guestUser={isTelegramMode ? null : guestUser}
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

          {screen === 'exams' && !showFeedSkeleton && (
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

          {screen === 'results' && !showFeedSkeleton && (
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
              onAcknowledgeOfflineUnsynced={handleAcknowledgeOfflineUnsynced}
            />
          )}

          {screen === 'leaderboard' && !showFeedSkeleton && (
            <LeaderboardScreen
              exams={exams}
              results={results}
              initialExamCode={leaderboardExamCode}
            />
          )}

          {screen === 'profile' && (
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
          )}
          </Suspense>
          </motion.div>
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
