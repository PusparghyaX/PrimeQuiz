import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getAttemptSyncSeq,
  primeAttemptSyncState,
  syncAttemptProgress,
  syncAttemptProgressBeacon,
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

const ATTEMPT_STORAGE_PREFIX = 'qb_attempt_v2_';

export function getAttemptStorageKey(examCode: string): string {
  return `${ATTEMPT_STORAGE_PREFIX}${examCode.toLowerCase()}`;
}

function isPracticeAttempt(state: Pick<LocalAttemptState, 'isPractice' | 'attemptMode'>): boolean {
  return state.isPractice || state.attemptMode === 'practice';
}

export function loadSavedAttempt(examCode: string): LocalAttemptState | null {
  try {
    const key = getAttemptStorageKey(examCode);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalAttemptState;
    if (!parsed || typeof parsed !== 'object' || !parsed.attemptId) return null;
    // Practice attempts survive past expiresAt (no hard cutoff); expired
    // ranked attempts are dead and removed from storage.
    if (!isPracticeAttempt(parsed) && parsed.expiresAt && Date.now() >= parsed.expiresAt) {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedAttempt(examCode: string): void {
  try {
    localStorage.removeItem(getAttemptStorageKey(examCode));
  } catch {
    // ignore storage errors
  }
}

export function listAllSavedAttempts(): LocalAttemptState[] {
  const results: LocalAttemptState[] = [];
  const now = Date.now();
  try {
    // Collect keys first: expired ranked entries are deleted during the scan.
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(ATTEMPT_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      let parsed: LocalAttemptState;
      try {
        parsed = JSON.parse(raw) as LocalAttemptState;
      } catch {
        continue;
      }
      if (parsed && parsed.attemptId && parsed.examCode) {
        // Practice attempts are kept past expiresAt; expired ranked
        // attempts are deleted from localStorage.
        if (!isPracticeAttempt(parsed) && parsed.expiresAt && now >= parsed.expiresAt) {
          try {
            localStorage.removeItem(key);
          } catch {
            // ignore storage errors
          }
          continue;
        }
        results.push(parsed);
      }
    }
  } catch {
    // ignore
  }
  return results.sort((a, b) => b.startedAt - a.startedAt);
}

export type SyncStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

export interface AttemptSyncController {
  answers: Record<string, OptionKey>;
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
}

export function useAttemptSync(
  session: ActiveAttemptSession | null,
  restored: LocalAttemptState | null,
  onServerKickout?: (result: AttemptResultRecord, reason: KickoutReason) => void
): AttemptSyncController {
  const [answers, setAnswers] = useState<Record<string, OptionKey>>({});
  const [markedIds, setMarkedIds] = useState<string[]>([]);
  const [visitedIds, setVisitedIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [hydratedAttemptId, setHydratedAttemptId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  // Server clock offset so wall-clock deadline matches Worker time accurately.
  // Captured exactly once per attempt, synchronously when the session first
  // appears (so pre-hydration renders can already use it), never recomputed
  // from session.serverNow afterwards.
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
  // Practice countdown deadline (local ms). Practice time is derived from
  // this deadline instead of decrementing once per interval tick, so
  // interval/render jitter and background-tab throttling cannot drift it.
  const practiceDeadlineRef = useRef<number | null>(null);
  const lastSyncedAtRef = useRef<number | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const syncQueuedRef = useRef<boolean>(false);
  const baselineAnswersRef = useRef<string | null>(null);
  const onServerKickoutRef = useRef(onServerKickout);
  useEffect(() => {
    onServerKickoutRef.current = onServerKickout;
  }, [onServerKickout]);

  // A restored snapshot only applies to the very same attempt: same exam
  // code AND same attemptId. A different attemptId means a fresh attempt,
  // so its answers must not leak into this session.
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
      return;
    }

    kickoutTriggeredRef.current = false;
    setSyncStatus('idle');
    setSyncError(null);

    const matchingRestore = matchingRestoreFor(session);

    // Hydrate from BOTH the server-saved answers and the local snapshot:
    // starting from local-only (blank on a fresh device / cleared
    // snapshot) made the first autosave report every server answer as
    // cleared and wipe it.
    const initialAnswers = mergeResumeAnswers({
      serverAnswers: session.savedAnswers,
      localAnswers: matchingRestore?.answers,
      serverSeq: session.answersSeq,
      localSeq: matchingRestore?.answersSeq,
      validQuestionIds: session.questions.map((q) => q.id),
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
    // Practice has no hard deadline: restore the saved remaining time as-is,
    // or fall back to full duration if localStorage was cleared past expiresAt.
    const initialRemaining = resolveInitialRemainingSeconds({
      isPractice: session.isPractice,
      restoredRemainingSeconds: matchingRestore?.remainingSeconds ?? null,
      deadlineSeconds: deadlineSecs,
      durationSeconds: session.durationSeconds,
    });

    // Seed cleared-answer tracking with what the server already has, and
    // continue the sequence past anything this device sent before reload.
    primeAttemptSyncState(
      session.attemptId,
      initialAnswers,
      Math.max(matchingRestore?.answersSeq ?? 0, session.answersSeq ?? 0)
    );
    baselineAnswersRef.current = JSON.stringify(initialAnswers);
    lastSyncedAtRef.current = matchingRestore?.lastSyncedAt ?? null;
    setLastSyncedAt(lastSyncedAtRef.current);
    setAnswers(initialAnswers);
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

  const effectiveAnswers = isSessionReady
    ? answers
    : session
    ? mergeResumeAnswers({
        serverAnswers: session.savedAnswers,
        localAnswers: matchingRestoreNow?.answers,
        serverSeq: session.answersSeq,
        localSeq: matchingRestoreNow?.answersSeq,
        validQuestionIds: session.questions.map((q) => q.id),
      })
    : {};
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
        deadlineSeconds: computeRemainingSecondsFromDeadline(
          session.expiresAt,
          clockOffsetRef.current
        ),
        durationSeconds: session.durationSeconds,
      })
    : 0;

  const stateRef = useRef({
    answers: effectiveAnswers,
    markedIds: effectiveMarkedIds,
    visitedIds: effectiveVisitedIds,
    currentIndex: effectiveCurrentIndex,
    remainingSeconds: effectiveRemainingSeconds,
  });

  useEffect(() => {
    stateRef.current = {
      answers: effectiveAnswers,
      markedIds: effectiveMarkedIds,
      visitedIds: effectiveVisitedIds,
      currentIndex: effectiveCurrentIndex,
      remainingSeconds: effectiveRemainingSeconds,
    };
  }, [
    effectiveAnswers,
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
    const snapshot: LocalAttemptState = {
      attemptId: s.attemptId,
      sessionToken: s.sessionToken,
      examCode: s.exam.public_code,
      examTitle: s.exam.title,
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
      markedIds: state.markedIds,
      visitedIds: state.visitedIds,
      // Last successful server sync, not the local write time.
      lastSyncedAt: lastSyncedAtRef.current,
      answersSeq: getAttemptSyncSeq(s.attemptId),
    };
    try {
      localStorage.setItem(getAttemptStorageKey(s.exam.public_code), JSON.stringify(snapshot));
    } catch {
      // ignore quota errors
    }
  }, []);

  // Persist locally on every interaction (zero network blocking).
  // remainingSeconds is deliberately NOT a dependency: the 1s countdown
  // must not rewrite localStorage every tick (see the 10s interval below).
  useEffect(() => {
    if (!session || !isSessionReady) return;
    writeSnapshot();
  }, [session, isSessionReady, answers, markedIds, visitedIds, currentIndex, writeSnapshot]);

  // Throttled persistence for remainingSeconds-only changes: at most every 10s.
  useEffect(() => {
    if (!session || !isSessionReady) return;
    const timer = window.setInterval(writeSnapshot, 10_000);
    return () => window.clearInterval(timer);
  }, [session, isSessionReady, writeSnapshot]);

  const syncNow = useCallback(async (): Promise<void> => {
    const s = sessionRef.current;
    if (!s || kickoutTriggeredRef.current) return;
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
    try {
      const res = await syncAttemptProgress({
        session: s,
        answers: stateRef.current.answers,
      });
      if ((res.kickedOut || res.autoSubmitted) && res.result) {
        lastSyncedAtRef.current = Date.now();
        setLastSyncedAt(lastSyncedAtRef.current);
        setSyncStatus('saved');
        setSyncError(null);
        if (!kickoutTriggeredRef.current) {
          kickoutTriggeredRef.current = true;
          clearSavedAttempt(s.exam.public_code);
          onServerKickoutRef.current?.(res.result, res.reason ?? 'TIME_ENDED');
        }
        return;
      }
      if (res.saved) {
        lastSyncedAtRef.current = Date.now();
        setLastSyncedAt(lastSyncedAtRef.current);
        setSyncStatus('saved');
        setSyncError(null);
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
        setSyncError(res.error || 'Autosave failed. Retrying…');
      }
    } finally {
      syncInFlightRef.current = false;
      if (syncQueuedRef.current && !kickoutTriggeredRef.current) {
        syncQueuedRef.current = false;
        void syncNow();
      } else {
        syncQueuedRef.current = false;
      }
    }
  }, [writeSnapshot]);

  // Practice timer: derive remaining time from the deadline (no drift).
  // Pausing freezes the remaining value; resuming re-arms the deadline.
  // Ranked attempts keep the wall-clock deadline handling in App.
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

  // Debounced autosave 2.5s after answers change (in addition to the 15s
  // interval below). The hydration baseline prevents a sync on mount.
  useEffect(() => {
    if (!session || !isSessionReady) return;
    const serialized = JSON.stringify(answers);
    if (baselineAnswersRef.current === serialized) return;
    baselineAnswersRef.current = serialized;
    const timer = window.setTimeout(() => {
      void syncNow();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [session, isSessionReady, answers, syncNow]);

  // Background autosave + hard-cutoff enforcement every 15 seconds, on tab
  // refocus / coming back online, and a keepalive beacon sync when the tab
  // is hidden or the page is unloading.
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => {
      void syncNow();
    }, 15000);

    const beaconSync = () => {
      if (kickoutTriggeredRef.current) return;
      writeSnapshot();
      syncAttemptProgressBeacon(session, stateRef.current.answers);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        beaconSync();
        return;
      }
      // Re-sync wall-clock remaining seconds immediately if tab was backgrounded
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
    setAnswers((prev) => ({ ...prev, [questionId]: option }));
  }, []);

  const clearAnswer = useCallback((questionId: string) => {
    setAnswers((prev) => {
      if (!(questionId in prev)) return prev;
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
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
  };
}
