import { useCallback, useEffect, useRef, useState } from 'react';
import {
  captureCurrentStudentIdentity,
  ensureStudentStorageIdentity,
  getAttemptSyncSeq,
  getCurrentStudentStorageIdentity,
  isCurrentStudentIdentityCapture,
  primeAttemptSyncState,
  reconcileExpiredAttemptSnapshot,
  syncAttemptProgress,
  syncAttemptProgressBeacon,
  syncBrowserStudentIdentity,
  type StudentIdentityCapture,
} from '../api';
import type {
  ActiveAttemptSession,
  AttemptResultRecord,
  KickoutReason,
  LocalAttemptState,
  OptionKey,
} from '../types';
import {
  computeRemainingSecondsFromDeadline,
  mergeResumeAnswers,
  resolveInitialRemainingSeconds,
} from '../utils/examLogic';
import {
  acknowledgeScopedAttemptSnapshot,
  clearScopedAttemptSnapshot,
  getScopedAttemptStorageKey,
  listScopedAttemptSnapshots,
  loadScopedAttemptSnapshot,
  markScopedAttemptSnapshotAwaitingAcknowledgement,
  saveScopedAttemptSnapshot,
} from '../utils/studentStorage';

export function getAttemptStorageKey(examCode: string): string {
  const identity = getCurrentStudentStorageIdentity();
  return getScopedAttemptStorageKey(identity || 'anon', examCode);
}

export function loadSavedAttempt(
  examCode: string,
  options?: { includeExpiredPending?: boolean }
): LocalAttemptState | null {
  syncBrowserStudentIdentity();
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return null;
  return loadScopedAttemptSnapshot(identity, examCode, undefined, Date.now(), options);
}

export function clearSavedAttempt(
  examCode: string,
  identity?: string,
  attemptId?: string
): void {
  // Async callers pass the identity captured when they started, so a
  // late completion never clears the next account snapshot.
  clearScopedAttemptSnapshot(
    identity ?? getCurrentStudentStorageIdentity(),
    examCode,
    undefined,
    attemptId
  );
}

export function listAllSavedAttempts(): LocalAttemptState[] {
  syncBrowserStudentIdentity();
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return listScopedAttemptSnapshots(identity).active;
}

export function listPendingReconciliationAttempts(): LocalAttemptState[] {
  syncBrowserStudentIdentity();
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return listScopedAttemptSnapshots(identity).pendingReconciliation;
}

/** Reconciled snapshots kept for inspection until acknowledgement. */
export function listAwaitingAcknowledgementAttempts(): LocalAttemptState[] {
  syncBrowserStudentIdentity();
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return listScopedAttemptSnapshots(identity).awaitingAcknowledgement;
}

/**
 * Acknowledge a retained snapshot with no result record, for example when
 * reconciliation was rejected. Only the owning identity can clear it.
 */
export function acknowledgeRetainedAttemptSnapshot(
  snapshot: LocalAttemptState,
  captureAtCallStart?: StudentIdentityCapture
): boolean {
  const capture = captureAtCallStart ?? captureCurrentStudentIdentity();
  if (!isCurrentStudentIdentityCapture(capture)) return false;
  if (snapshot.ownerIdentity && snapshot.ownerIdentity !== capture.identity) {
    return false;
  }
  return acknowledgeScopedAttemptSnapshot(
    capture.identity,
    snapshot.examCode,
    snapshot.attemptId
  );
}

/**
 * Reconciles all expired local ranked snapshots that had unsynced offline
 * answers/clears. A snapshot is cleared only when nothing was lost. When
 * offline changes did not count, it is retained until acknowledgement.
 */
export async function reconcilePendingRankedAttempts(
  captureAtCallStart?: StudentIdentityCapture
): Promise<{
  reconciledResults: AttemptResultRecord[];
  remainingPendingCount: number;
  awaitingAcknowledgementCount: number;
  staleIdentity?: boolean;
}> {
  const capture = captureAtCallStart ?? captureCurrentStudentIdentity();
  if (!isCurrentStudentIdentityCapture(capture)) {
    return {
      reconciledResults: [],
      remainingPendingCount: 0,
      awaitingAcknowledgementCount: 0,
      staleIdentity: true,
    };
  }
  const pending = listScopedAttemptSnapshots(capture.identity).pendingReconciliation;
  const reconciledResults: AttemptResultRecord[] = [];
  let remainingPendingCount = 0;
  let staleIdentity = false;

  for (let i = 0; i < pending.length; i += 1) {
    const snap = pending[i];
    // Stop before dispatching another account snapshot with new auth.
    if (!isCurrentStudentIdentityCapture(capture)) {
      staleIdentity = true;
      remainingPendingCount += pending.length - i;
      break;
    }
    if (snap.ownerIdentity && snap.ownerIdentity !== capture.identity) {
      remainingPendingCount += 1;
      continue;
    }
    const outcome = await reconcileExpiredAttemptSnapshot(snap);
    if (outcome.staleIdentity || !isCurrentStudentIdentityCapture(capture)) {
      staleIdentity = true;
      remainingPendingCount += pending.length - i;
      break;
    }
    if (outcome.terminal) {
      if (!outcome.awaitingAcknowledgement) {
        // Nothing was lost, so this reconciled snapshot can be cleared.
        clearScopedAttemptSnapshot(capture.identity, snap.examCode, undefined, snap.attemptId);
      }
      if (outcome.result) {
        reconciledResults.push(outcome.result);
      }
    } else {
      remainingPendingCount += 1;
    }
  }
  return {
    reconciledResults: staleIdentity ? [] : reconciledResults,
    remainingPendingCount,
    awaitingAcknowledgementCount: staleIdentity
      ? 0
      : listScopedAttemptSnapshots(capture.identity).awaitingAcknowledgement.length,
    staleIdentity,
  };
}

/**
 * Retain the local snapshot for a result whose offline changes did not
 * count, until the student acknowledges that result.
 */
export function markSavedAttemptAwaitingAcknowledgement(
  examCode: string,
  attemptId: string,
  captureAtCallStart?: StudentIdentityCapture
): boolean {
  const capture = captureAtCallStart ?? captureCurrentStudentIdentity();
  if (!isCurrentStudentIdentityCapture(capture)) return false;
  const snapshot = loadScopedAttemptSnapshot(
    capture.identity,
    examCode,
    undefined,
    Date.now(),
    { includeExpiredPending: true }
  );
  if (!snapshot || snapshot.attemptId !== attemptId) return false;
  return markScopedAttemptSnapshotAwaitingAcknowledgement(
    capture.identity,
    snapshot,
    'graded'
  );
}

export type SyncStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

export interface AttemptSyncController {
  answers: Record<string, OptionKey>;
  clearedQuestionIds: string[];
  markedIds: string[];
  visitedIds: string[];
  currentIndex: number;
  remainingSeconds: number;
  isPaused: boolean;
  setIsPaused: React.Dispatch<React.SetStateAction<boolean>>;
  selectAnswer: (questionId: string, option: OptionKey) => void;
  clearAnswer: (questionId: string) => void;
  toggleMark: (questionId: string) => void;
  goToIndex: (index: number) => void;
  setRemainingSeconds: React.Dispatch<React.SetStateAction<number>>;
  syncNow: () => Promise<void>;
  /** Server-clock offset (serverNow - local now), captured once at session start. */
  clockOffset: number;
  /** Current server time in ms, using the captured clock offset. */
  getServerNow: () => number;
  syncStatus: SyncStatus;
  syncError: string | null;
  /** Time of the last successful server sync, or null if none yet. */
  lastSyncedAt: number | null;
  /** Locally tracked seconds spent on each question. */
  questionTimeSeconds: Record<string, number>;
  activeSeconds: number;
}

export function useAttemptSync(
  session: ActiveAttemptSession | null,
  restored: LocalAttemptState | null,
  onServerKickout?: (result: AttemptResultRecord, reason: KickoutReason) => void
): AttemptSyncController {
  const [answers, setAnswers] = useState<Record<string, OptionKey>>({});
  const [clearedQuestionIds, setClearedQuestionIds] = useState<string[]>([]);
  const [markedIds, setMarkedIds] = useState<string[]>([]);
  const [visitedIds, setVisitedIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [hydratedAttemptId, setHydratedAttemptId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [questionTimeSeconds, setQuestionTimeSeconds] = useState<Record<string, number>>({});
  const questionTimeRef = useRef<Record<string, number>>({});
  const activeSecondsRef = useRef(0);
  const [activeSeconds, setActiveSeconds] = useState(0);

  const clockOffsetRef = useRef<number>(0);
  const clockCapturedForRef = useRef<string | null>(null);
  if (session && clockCapturedForRef.current !== session.attemptId) {
    clockCapturedForRef.current = session.attemptId;
    clockOffsetRef.current = session.serverNow - Date.now();
  }
  if (!session) {
    clockCapturedForRef.current = null;
  }
  const getServerNow = useCallback(() => Date.now() + clockOffsetRef.current, []);

  const kickoutTriggeredRef = useRef<boolean>(false);
  const practiceDeadlineRef = useRef<number | null>(null);
  const lastSyncedAtRef = useRef<number | null>(null);
  const hasUnsyncedChangesRef = useRef<boolean>(false);
  const syncInFlightRef = useRef<boolean>(false);
  const syncQueuedRef = useRef<boolean>(false);
  const baselineAnswersRef = useRef<string | null>(null);
  const onServerKickoutRef = useRef(onServerKickout);
  useEffect(() => {
    onServerKickoutRef.current = onServerKickout;
  }, [onServerKickout]);

  const matchingRestoreFor = useCallback(
    (s: ActiveAttemptSession | null): LocalAttemptState | null =>
      s &&
      restored &&
      restored.attemptId === s.attemptId &&
      restored.examCode.toLowerCase() === s.exam.public_code.toLowerCase()
        ? restored
        : null,
    [restored]
  );

  useEffect(() => {
    if (!session) {
      setHydratedAttemptId(null);
      kickoutTriggeredRef.current = false;
      hasUnsyncedChangesRef.current = false;
      return;
    }

    kickoutTriggeredRef.current = false;
    setSyncStatus('idle');
    setSyncError(null);

    const matchingRestore = matchingRestoreFor(session);
    const serverWins = (session.answersSeq ?? 0) > (matchingRestore?.answersSeq ?? 0);
    const validIds = new Set(session.questions.map((q) => q.id));
    const initialCleared = serverWins
      ? []
      : (matchingRestore?.clearedQuestionIds ?? []).filter(
          (id) => validIds.has(id) && !(matchingRestore?.answers && id in matchingRestore.answers)
        );

    const initialAnswers = mergeResumeAnswers({
      serverAnswers: session.savedAnswers,
      localAnswers: matchingRestore?.answers,
      clearedQuestionIds: initialCleared,
      serverSeq: session.answersSeq,
      localSeq: matchingRestore?.answersSeq,
      validQuestionIds: validIds,
    });
    const initialMarked = matchingRestore?.markedIds ?? [];
    const firstQuestionId = session.questions[0]?.id;
    const initialVisited =
      matchingRestore?.visitedIds && matchingRestore.visitedIds.length > 0
        ? matchingRestore.visitedIds
        : firstQuestionId
        ? [firstQuestionId]
        : [];
    const initialIndex = matchingRestore?.currentIndex ?? 0;

    const deadlineSecs = computeRemainingSecondsFromDeadline(
      session.expiresAt,
      clockOffsetRef.current,
      Date.now()
    );
    const initialRemaining = resolveInitialRemainingSeconds({
      isPractice: session.isPractice,
      restoredRemainingSeconds: matchingRestore?.remainingSeconds ?? null,
      serverRemainingSeconds: session.serverRemainingSeconds ?? null,
      deadlineSeconds: deadlineSecs,
      durationSeconds: session.durationSeconds,
    });

    primeAttemptSyncState(
      session.attemptId,
      initialAnswers,
      Math.max(matchingRestore?.answersSeq ?? 0, session.answersSeq ?? 0),
      initialCleared
    );
    baselineAnswersRef.current = JSON.stringify({
      answers: initialAnswers,
      cleared: initialCleared,
    });
    hasUnsyncedChangesRef.current = Boolean(
      matchingRestore?.hasUnsyncedChanges || initialCleared.length > 0
    );
    lastSyncedAtRef.current = matchingRestore?.lastSyncedAt ?? null;
    setLastSyncedAt(lastSyncedAtRef.current);
    const initialTimes: Record<string, number> = {};
    if (matchingRestore?.questionTimeSeconds) {
      for (const [qid, sec] of Object.entries(matchingRestore.questionTimeSeconds)) {
        if (validIds.has(qid) && typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
          initialTimes[qid] = Math.floor(sec);
        }
      }
    }
    questionTimeRef.current = initialTimes;
    setQuestionTimeSeconds(initialTimes);
    const initialActive = Math.max(
      session.serverActiveSeconds ?? 0,
      matchingRestore?.activeSeconds ?? 0,
      Object.values(initialTimes).reduce((sum, sec) => sum + sec, 0),
      session.isPractice ? Math.max(0, session.durationSeconds - initialRemaining) : 0
    );
    activeSecondsRef.current = Math.min(session.durationSeconds, initialActive);
    setActiveSeconds(activeSecondsRef.current);
    setAnswers(initialAnswers);
    setClearedQuestionIds(initialCleared);
    setMarkedIds(initialMarked);
    setVisitedIds(initialVisited);
    setCurrentIndex(Math.min(initialIndex, Math.max(0, session.questions.length - 1)));
    setRemainingSeconds(initialRemaining);
    practiceDeadlineRef.current = session.isPractice
      ? Date.now() + initialRemaining * 1000
      : null;
    setIsPaused(false);
    setHydratedAttemptId(session.attemptId);
  }, [session, matchingRestoreFor]);

  const isSessionReady = Boolean(session && hydratedAttemptId === session.attemptId);
  const matchingRestoreNow = matchingRestoreFor(session);

  const preHydrateCleared =
    session && (session.answersSeq ?? 0) <= (matchingRestoreNow?.answersSeq ?? 0)
      ? matchingRestoreNow?.clearedQuestionIds ?? []
      : [];

  const effectiveAnswers = isSessionReady
    ? answers
    : session
    ? mergeResumeAnswers({
        serverAnswers: session.savedAnswers,
        localAnswers: matchingRestoreNow?.answers,
        clearedQuestionIds: preHydrateCleared,
        serverSeq: session.answersSeq,
        localSeq: matchingRestoreNow?.answersSeq,
        validQuestionIds: session.questions.map((q) => q.id),
      })
    : {};
  const effectiveClearedIds = isSessionReady ? clearedQuestionIds : preHydrateCleared;
  const effectiveMarkedIds = isSessionReady ? markedIds : matchingRestoreNow?.markedIds ?? [];
  const effectiveVisitedIds = isSessionReady
    ? visitedIds
    : matchingRestoreNow?.visitedIds?.length
    ? matchingRestoreNow.visitedIds
    : session?.questions[0]?.id
    ? [session.questions[0].id]
    : [];
  const effectiveCurrentIndex = isSessionReady
    ? currentIndex
    : matchingRestoreNow?.currentIndex ?? 0;
  const effectiveRemainingSeconds = isSessionReady
    ? remainingSeconds
    : session
    ? resolveInitialRemainingSeconds({
        isPractice: session.isPractice,
        restoredRemainingSeconds: matchingRestoreNow?.remainingSeconds ?? null,
        serverRemainingSeconds: session.serverRemainingSeconds ?? null,
        deadlineSeconds: computeRemainingSecondsFromDeadline(
          session.expiresAt,
          clockOffsetRef.current
        ),
        durationSeconds: session.durationSeconds,
      })
    : 0;

  const stateRef = useRef({
    answers: effectiveAnswers,
    clearedQuestionIds: effectiveClearedIds,
    markedIds: effectiveMarkedIds,
    visitedIds: effectiveVisitedIds,
    currentIndex: effectiveCurrentIndex,
    remainingSeconds: effectiveRemainingSeconds,
  });

  useEffect(() => {
    stateRef.current = {
      answers: effectiveAnswers,
      clearedQuestionIds: effectiveClearedIds,
      markedIds: effectiveMarkedIds,
      visitedIds: effectiveVisitedIds,
      currentIndex: effectiveCurrentIndex,
      remainingSeconds: effectiveRemainingSeconds,
    };
  }, [
    effectiveAnswers,
    effectiveClearedIds,
    effectiveMarkedIds,
    effectiveVisitedIds,
    effectiveCurrentIndex,
    effectiveRemainingSeconds,
  ]);

  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const writeSnapshot = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    const state = stateRef.current;
    const identity = ensureStudentStorageIdentity();
    if (!identity) return;
    // Never write a previous account session snapshot under a new account.
    if (s.ownerIdentity && s.ownerIdentity !== identity) return;
    const snapshot: LocalAttemptState = {
      attemptId: s.attemptId,
      sessionToken: s.sessionToken,
      ownerIdentity: identity,
      examCode: s.exam.public_code,
      examTitle: s.exam.title,
      subject: s.exam.subject,
      isPractice: s.isPractice,
      attemptMode: s.attemptMode,
      countsForLeaderboard: s.countsForLeaderboard,
      candidateName: s.candidateName,
      rollNumber: s.rollNumber,
      startedAt: s.startedAt,
      expiresAt: s.expiresAt,
      windowEndsAt: s.windowEndsAt ?? null,
      durationSeconds: s.durationSeconds,
      remainingSeconds: state.remainingSeconds,
      currentIndex: state.currentIndex,
      answers: state.answers,
      clearedQuestionIds: state.clearedQuestionIds,
      hasUnsyncedChanges: hasUnsyncedChangesRef.current,
      markedIds: state.markedIds,
      visitedIds: state.visitedIds,
      lastSyncedAt: lastSyncedAtRef.current,
      answersSeq: getAttemptSyncSeq(s.attemptId),
      questionTimeSeconds: questionTimeRef.current,
      activeSeconds: activeSecondsRef.current,
    };
    saveScopedAttemptSnapshot(identity, snapshot);
  }, []);

  // Persist locally on every interaction (zero network blocking).
  useEffect(() => {
    if (!session || !isSessionReady) return;
    writeSnapshot();
  }, [
    session,
    isSessionReady,
    answers,
    clearedQuestionIds,
    markedIds,
    visitedIds,
    currentIndex,
    writeSnapshot,
  ]);

  // Throttled persistence for remainingSeconds-only changes: at most every 10s.
  useEffect(() => {
    if (!session || !isSessionReady) return;
    const timer = window.setInterval(writeSnapshot, 10_000);
    return () => window.clearInterval(timer);
  }, [session, isSessionReady, writeSnapshot]);

  // Track elapsed seconds on the currently viewed question while active and unpaused.
  useEffect(() => {
    if (!session || !isSessionReady || isPaused) return;
    const activeQ = session.questions[effectiveCurrentIndex];
    if (!activeQ) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const next = {
        ...questionTimeRef.current,
        [activeQ.id]: (questionTimeRef.current[activeQ.id] ?? 0) + 1,
      };
      questionTimeRef.current = next;
      setQuestionTimeSeconds(next);
      activeSecondsRef.current = Math.min(
        session.durationSeconds,
        activeSecondsRef.current + 1
      );
      setActiveSeconds(activeSecondsRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session, isSessionReady, isPaused, effectiveCurrentIndex]);

  const syncNow = useCallback(async (): Promise<void> => {
    const s = sessionRef.current;
    if (!s || kickoutTriggeredRef.current) return;
    const capture = captureCurrentStudentIdentity();
    if (s.ownerIdentity && s.ownerIdentity !== capture.identity) return;
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncStatus('offline');
      setSyncError('You appear to be offline. Answers are saved on this device.');
      return;
    }
    syncInFlightRef.current = true;
    setSyncStatus('saving');
    const sentAnswers = stateRef.current.answers;
    const sentCleared = [...stateRef.current.clearedQuestionIds];
    const sentSerialized = JSON.stringify(sentAnswers);
    const sentRemaining = stateRef.current.remainingSeconds;
    try {
      const res = await syncAttemptProgress({
        session: s,
        answers: sentAnswers,
        clearedQuestionIds: sentCleared,
        remainingSeconds: s.isPractice ? sentRemaining : undefined,
        activeSeconds: activeSecondsRef.current,
      });
      if (res.staleIdentity || !isCurrentStudentIdentityCapture(capture)) {
        // Account changed while saving. Do not update state, clear a
        // snapshot, or kick out the new account session.
        return;
      }
      if ((res.kickedOut || res.autoSubmitted) && res.result) {
        lastSyncedAtRef.current = Date.now();
        hasUnsyncedChangesRef.current = false;
        setLastSyncedAt(lastSyncedAtRef.current);
        setClearedQuestionIds([]);
        setSyncStatus('saved');
        setSyncError(null);
        if (!kickoutTriggeredRef.current) {
          kickoutTriggeredRef.current = true;
          // Keep the snapshot when offline changes did not count. It is
          // cleared on acknowledgement of the result.
          if (!res.result.offlineUnsyncedChangesDidNotCount) {
            clearSavedAttempt(s.exam.public_code, capture.identity, s.attemptId);
          } else {
            writeSnapshot();
            markSavedAttemptAwaitingAcknowledgement(
              s.exam.public_code,
              res.result.attemptId,
              capture
            );
          }
          onServerKickoutRef.current?.(res.result, res.reason ?? 'TIME_ENDED');
        }
        return;
      }
      if (res.saved) {
        lastSyncedAtRef.current = Date.now();
        setLastSyncedAt(lastSyncedAtRef.current);
        setSyncStatus('saved');
        setSyncError(null);
        const sentClearedSet = new Set(sentCleared);
        const remainingCleared = stateRef.current.clearedQuestionIds.filter(
          (id) => !sentClearedSet.has(id)
        );
        if (remainingCleared.length !== stateRef.current.clearedQuestionIds.length) {
          stateRef.current = { ...stateRef.current, clearedQuestionIds: remainingCleared };
          setClearedQuestionIds(remainingCleared);
        }
        const answersUnchanged = JSON.stringify(stateRef.current.answers) === sentSerialized;
        hasUnsyncedChangesRef.current = !answersUnchanged || remainingCleared.length > 0;
        writeSnapshot();
        if (typeof res.remainingSeconds === 'number' && !s.isPractice) {
          setRemainingSeconds((prev) => Math.min(prev, res.remainingSeconds!));
        }
        return;
      }
      // Failure: classify for the UI.
      const status = res.errorStatus ?? 0;
      if (status === 404) {
        setSyncStatus('error');
        setSyncError('This exam is no longer available.');
      } else if (status === 401 || status === 403) {
        setSyncStatus('error');
        setSyncError(res.error || 'Your session is no longer valid. Please reopen the exam.');
      } else if (status === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setSyncStatus('offline');
        setSyncError(res.error || 'You appear to be offline. Answers are saved on this device.');
      } else {
        setSyncStatus('error');
        setSyncError(res.error || 'Autosave failed. Retrying...');
      }
    } finally {
      syncInFlightRef.current = false;
      if (
        syncQueuedRef.current &&
        !kickoutTriggeredRef.current &&
        isCurrentStudentIdentityCapture(capture)
      ) {
        syncQueuedRef.current = false;
        void syncNow();
      } else {
        syncQueuedRef.current = false;
      }
    }
  }, [writeSnapshot]);

  // If resumed with pending offline clears/answers, flush them right away once hydrated.
  useEffect(() => {
    if (!session || !isSessionReady) return;
    if (hasUnsyncedChangesRef.current) {
      const id = window.setTimeout(() => void syncNow(), 400);
      return () => window.clearTimeout(id);
    }
  }, [session, isSessionReady, syncNow]);

  // Practice timer: derive remaining time from the deadline (no drift).
  useEffect(() => {
    if (!session || !isSessionReady || !session.isPractice) return;
    if (isPaused) {
      practiceDeadlineRef.current = null;
      return;
    }
    if (practiceDeadlineRef.current === null) {
      practiceDeadlineRef.current =
        Date.now() + Math.max(0, stateRef.current.remainingSeconds) * 1000;
    }
    const tick = () => {
      const deadline = practiceDeadlineRef.current;
      if (deadline === null) return;
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemainingSeconds((prev) => (prev === left ? prev : left));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [session, isSessionReady, isPaused]);

  // Debounced autosave 2.5s after answers or clears change.
  useEffect(() => {
    if (!session || !isSessionReady) return;
    const serialized = JSON.stringify({ answers, cleared: clearedQuestionIds });
    if (baselineAnswersRef.current === serialized) return;
    baselineAnswersRef.current = serialized;
    const timer = window.setTimeout(() => {
      void syncNow();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [session, isSessionReady, answers, clearedQuestionIds, syncNow]);

  // Background autosave + hard-cutoff enforcement every 15 seconds, on tab
  // refocus / coming back online, and a keepalive beacon sync on pagehide.
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => {
      void syncNow();
    }, 15000);

    const beaconSync = () => {
      if (kickoutTriggeredRef.current) return;
      writeSnapshot();
      syncAttemptProgressBeacon(session, stateRef.current.answers, {
        clearedQuestionIds: stateRef.current.clearedQuestionIds,
        remainingSeconds: session.isPractice ? stateRef.current.remainingSeconds : undefined,
        activeSeconds: activeSecondsRef.current,
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        beaconSync();
        return;
      }
      if (!session.isPractice) {
        const wallLeft = computeRemainingSecondsFromDeadline(
          session.expiresAt,
          clockOffsetRef.current
        );
        setRemainingSeconds(wallLeft);
      }
      void syncNow();
    };
    const handleOnline = () => {
      void syncNow();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', beaconSync);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', beaconSync);
      window.removeEventListener('online', handleOnline);
    };
  }, [session, syncNow, writeSnapshot]);

  const selectAnswer = useCallback((questionId: string, option: OptionKey) => {
    hasUnsyncedChangesRef.current = true;
    setAnswers((prev) => ({ ...prev, [questionId]: option }));
    setClearedQuestionIds((prev) =>
      prev.includes(questionId) ? prev.filter((id) => id !== questionId) : prev
    );
  }, []);

  const clearAnswer = useCallback((questionId: string) => {
    hasUnsyncedChangesRef.current = true;
    setAnswers((prev) => {
      if (!(questionId in prev)) return prev;
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    setClearedQuestionIds((prev) =>
      prev.includes(questionId) ? prev : [...prev, questionId]
    );
  }, []);

  const toggleMark = useCallback((questionId: string) => {
    setMarkedIds((prev) =>
      prev.includes(questionId) ? prev.filter((id) => id !== questionId) : [...prev, questionId]
    );
  }, []);

  const goToIndex = useCallback(
    (index: number) => {
      if (!session) return;
      const safe = Math.max(0, Math.min(session.questions.length - 1, index));
      setCurrentIndex(safe);
      const qId = session.questions[safe]?.id;
      if (qId) {
        setVisitedIds((prev) => (prev.includes(qId) ? prev : [...prev, qId]));
      }
    },
    [session]
  );

  return {
    answers: effectiveAnswers,
    clearedQuestionIds: effectiveClearedIds,
    markedIds: effectiveMarkedIds,
    visitedIds: effectiveVisitedIds,
    currentIndex: effectiveCurrentIndex,
    remainingSeconds: effectiveRemainingSeconds,
    isPaused,
    setIsPaused,
    selectAnswer,
    clearAnswer,
    toggleMark,
    goToIndex,
    setRemainingSeconds,
    syncNow,
    clockOffset: clockOffsetRef.current,
    getServerNow,
    syncStatus,
    syncError,
    lastSyncedAt,
    questionTimeSeconds: isSessionReady
      ? questionTimeSeconds
      : matchingRestoreNow?.questionTimeSeconds ?? {},
    activeSeconds,
  };
}
