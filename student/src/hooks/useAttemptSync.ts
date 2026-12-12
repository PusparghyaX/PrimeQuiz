import { useCallback, useEffect, useRef, useState } from 'react';
import { syncAttemptProgress } from '../api';
import type {
  ActiveAttemptSession,
  AttemptResultRecord,
  KickoutReason,
  LocalAttemptState,
  OptionKey,
} from '../types';
import { computeRemainingSecondsFromDeadline } from '../utils/examLogic';

const ATTEMPT_STORAGE_PREFIX = 'qb_attempt_v2_';

export function getAttemptStorageKey(examCode: string): string {
  return `${ATTEMPT_STORAGE_PREFIX}${examCode.toLowerCase()}`;
}

export function loadSavedAttempt(examCode: string): LocalAttemptState | null {
  try {
    const raw = localStorage.getItem(getAttemptStorageKey(examCode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalAttemptState;
    if (!parsed || typeof parsed !== 'object' || !parsed.attemptId) return null;
    if (parsed.expiresAt && Date.now() >= parsed.expiresAt) {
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
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(ATTEMPT_STORAGE_PREFIX)) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as LocalAttemptState;
        if (parsed && parsed.attemptId && parsed.examCode) {
          if (parsed.expiresAt && now >= parsed.expiresAt) {
            continue;
          }
          results.push(parsed);
        }
      }
    }
  } catch {
    // ignore
  }
  return results.sort((a, b) => b.startedAt - a.startedAt);
}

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

  // Server clock offset so wall-clock deadline matches Worker time accurately
  const clockOffsetRef = useRef<number>(0);
  const kickoutTriggeredRef = useRef<boolean>(false);
  const onServerKickoutRef = useRef(onServerKickout);
  useEffect(() => {
    onServerKickoutRef.current = onServerKickout;
  }, [onServerKickout]);

  useEffect(() => {
    if (!session) {
      setHydratedAttemptId(null);
      kickoutTriggeredRef.current = false;
      return;
    }

    clockOffsetRef.current = session.clockOffsetMs;

    // If the same attempt is already hydrated (e.g. practice deadline extended on resume),
    // do not reset answers, currentIndex, or pause state.
    if (hydratedAttemptId === session.attemptId) {
      return;
    }

    kickoutTriggeredRef.current = false;

    const matchingRestore =
      restored &&
      restored.examCode.toLowerCase() === session.exam.public_code.toLowerCase()
        ? restored
        : null;

    const initialAnswers = matchingRestore?.answers ?? {};
    const initialMarked = matchingRestore?.markedIds ?? [];
    const firstQuestionId = session.questions[0]?.id;
    const initialVisited =
      matchingRestore?.visitedIds && matchingRestore.visitedIds.length > 0
        ? matchingRestore.visitedIds
        : firstQuestionId
        ? [firstQuestionId]
        : [];
    const initialIndex = matchingRestore?.currentIndex ?? 0;

    // For ranked attempts (or any attempt with server expiresAt), always enforce the server hard cutoff!
    const deadlineSecs = computeRemainingSecondsFromDeadline(
      session.expiresAt,
      clockOffsetRef.current,
      Date.now()
    );
    const initialRemaining =
      session.isPractice && matchingRestore && matchingRestore.remainingSeconds > 0
        ? Math.min(matchingRestore.remainingSeconds, deadlineSecs)
        : deadlineSecs;

    setAnswers(initialAnswers);
    setMarkedIds(initialMarked);
    setVisitedIds(initialVisited);
    setCurrentIndex(Math.min(initialIndex, Math.max(0, session.questions.length - 1)));
    setRemainingSeconds(initialRemaining);
    setIsPaused(false);
    setHydratedAttemptId(session.attemptId);
  }, [session, restored, hydratedAttemptId]);

  const isSessionReady = Boolean(session && hydratedAttemptId === session.attemptId);

  const matchingRestoreNow =
    session &&
    restored &&
    restored.examCode.toLowerCase() === session.exam.public_code.toLowerCase()
      ? restored
      : null;

  const effectiveAnswers = isSessionReady ? answers : matchingRestoreNow?.answers ?? {};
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
    ? computeRemainingSecondsFromDeadline(session.expiresAt, session.clockOffsetMs)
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

  // Persist locally on every interaction (zero network blocking)
  useEffect(() => {
    if (!session || !isSessionReady) return;
    const snapshot: LocalAttemptState = {
      attemptId: session.attemptId,
      sessionToken: session.sessionToken,
      examCode: session.exam.public_code,
      examTitle: session.exam.title,
      isPractice: session.isPractice,
      attemptMode: session.attemptMode,
      countsForLeaderboard: session.countsForLeaderboard,
      candidateName: session.candidateName,
      rollNumber: session.rollNumber,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
      windowEndsAt: session.windowEndsAt ?? null,
      durationSeconds: session.durationSeconds,
      remainingSeconds,
      currentIndex,
      answers,
      markedIds,
      visitedIds,
      lastSyncedAt: Date.now(),
    };
    try {
      localStorage.setItem(getAttemptStorageKey(session.exam.public_code), JSON.stringify(snapshot));
    } catch {
      // ignore quota errors
    }
  }, [session, isSessionReady, answers, markedIds, visitedIds, currentIndex, remainingSeconds]);

  const syncNow = useCallback(async () => {
    if (!session || kickoutTriggeredRef.current) return;
    if (session.isPractice && isPaused) return;
    const res = await syncAttemptProgress({
      session,
      answers: stateRef.current.answers,
    });
    if ((res.kickedOut || res.autoSubmitted) && res.result && !kickoutTriggeredRef.current) {
      kickoutTriggeredRef.current = true;
      clearSavedAttempt(session.exam.public_code);
      onServerKickoutRef.current?.(res.result, res.reason ?? 'TIME_ENDED');
    } else if (typeof res.remainingSeconds === 'number' && !session.isPractice) {
      if (typeof res.serverNow === 'number') {
        clockOffsetRef.current = res.serverNow - Date.now();
      }
      setRemainingSeconds((prev) => Math.min(prev, res.remainingSeconds!));
    }
  }, [session, isPaused]);

  // Background autosave + hard-cutoff enforcement every 15 seconds and on tab refocus
  useEffect(() => {
    if (!session) return;
    if (session.isPractice && isPaused) return;

    const timer = window.setInterval(() => {
      void syncNow();
    }, 15000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        // Re-sync wall-clock remaining seconds immediately if tab was backgrounded
        if (!session.isPractice) {
          const wallLeft = computeRemainingSecondsFromDeadline(
            session.expiresAt,
            clockOffsetRef.current
          );
          setRemainingSeconds(wallLeft);
        }
        void syncNow();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [session, isPaused, syncNow]);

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
  };
}
