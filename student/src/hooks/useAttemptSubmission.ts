import { useCallback, useEffect, useRef, useState } from 'react';
import {
  captureCurrentStudentIdentity,
  isCurrentStudentIdentityCapture,
  isStaleStudentIdentityError,
  isTelegramAuthFailureError,
  submitExamAttempt,
  type StudentIdentityCapture,
} from '../api';
import {
  clearSavedAttempt,
  markSavedAttemptAwaitingAcknowledgement,
} from './useAttemptSync';
import {
  classifySubmitFailure,
  MAX_AUTO_SUBMIT_RETRIES,
  TERMINAL_SUBMIT_STATUSES,
} from '../utils/submitState';
import type {
  ActiveAttemptSession,
  AttemptResultRecord,
  KickoutReason,
  OptionKey,
} from '../types';

export { classifySubmitFailure, MAX_AUTO_SUBMIT_RETRIES, TERMINAL_SUBMIT_STATUSES };

export interface UseAttemptSubmissionOptions {
  activeSession: ActiveAttemptSession | null;
  latestAnswersRef: React.MutableRefObject<Record<string, OptionKey>>;
  latestClearedRef: React.MutableRefObject<string[]>;
  latestRemainingRef: React.MutableRefObject<number>;
  latestQuestionTimesRef?: React.MutableRefObject<Record<string, number>>;
  latestActiveSecondsRef?: React.MutableRefObject<number>;
  getClockOffset: () => number;
  onSubmissionSucceeded: (result: AttemptResultRecord) => void;
  onTelegramAuthFailure: () => void;
}

export function useAttemptSubmission({
  activeSession,
  latestAnswersRef,
  latestClearedRef,
  latestRemainingRef,
  latestQuestionTimesRef,
  latestActiveSecondsRef,
  getClockOffset,
  onSubmissionSucceeded,
  onTelegramAuthFailure,
}: UseAttemptSubmissionOptions) {
  const [isSubmittingExam, setIsSubmittingExam] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const submitSeqRef = useRef(0);
  const autoSubmitStoppedRef = useRef(false);
  const pendingAutoSubmitOnOnlineRef = useRef(false);
  const submitRetryRef = useRef<{
    attempts: number;
    timer: number | null;
    capture: StudentIdentityCapture | null;
  }>({
    attempts: 0,
    timer: null,
    capture: null,
  });

  const cancelRetryTimer = useCallback(() => {
    if (submitRetryRef.current.timer) {
      window.clearTimeout(submitRetryRef.current.timer);
      submitRetryRef.current.timer = null;
    }
  }, []);

  const resetSubmissionState = useCallback(() => {
    submitSeqRef.current += 1;
    submittingRef.current = false;
    autoSubmitStoppedRef.current = false;
    pendingAutoSubmitOnOnlineRef.current = false;
    cancelRetryTimer();
    submitRetryRef.current = { attempts: 0, timer: null, capture: null };
    setIsSubmittingExam(false);
    setSubmitError(null);
  }, [cancelRetryTimer]);

  useEffect(() => {
    autoSubmitStoppedRef.current = false;
    pendingAutoSubmitOnOnlineRef.current = false;
    submitRetryRef.current.attempts = 0;
    return () => {
      cancelRetryTimer();
    };
  }, [activeSession?.attemptId, cancelRetryTimer]);

  const handleFinalizeSubmit = useCallback(
    async (
      autoSubmitted = false,
      options?: { manualRetry?: boolean }
    ): Promise<boolean> => {
      if (!activeSession || submittingRef.current) return false;
      if (autoSubmitted && !options?.manualRetry && autoSubmitStoppedRef.current) {
        return false;
      }
      if (!autoSubmitted || options?.manualRetry) {
        autoSubmitStoppedRef.current = false;
        submitRetryRef.current.attempts = 0;
        cancelRetryTimer();
      }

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
          activeSeconds: Math.max(latestActiveSecondsRef?.current ?? 0, activeSession.serverActiveSeconds ?? 0, Object.values(latestQuestionTimesRef?.current ?? {}).reduce((sum, sec) => sum + sec, 0), activeSession.isPractice ? timeTakenSeconds : 0),
          autoSubmitted,
          kickoutReason,
        });

        if (!isCurrentStudentIdentityCapture(capture)) return false;
        cancelRetryTimer();
        submitRetryRef.current.attempts = 0;
        submitRetryRef.current.capture = null;
        autoSubmitStoppedRef.current = false;
        pendingAutoSubmitOnOnlineRef.current = false;
        setSubmitError(null);

        const recordedTimes = latestQuestionTimesRef?.current;
        const enrichedResult: AttemptResultRecord =
          recordedTimes && Object.keys(recordedTimes).length > 0
            ? { ...result, questionTimeSeconds: { ...recordedTimes } }
            : result;

        if (result.offlineUnsyncedChangesDidNotCount) {
          markSavedAttemptAwaitingAcknowledgement(
            activeSession.exam.public_code,
            result.attemptId,
            capture
          );
        } else {
          clearSavedAttempt(
            activeSession.exam.public_code,
            capture.identity,
            activeSession.attemptId
          );
        }
        onSubmissionSucceeded(enrichedResult);
        return true;
      } catch (err) {
        if (isTelegramAuthFailureError(err)) {
          onTelegramAuthFailure();
        }
        if (isStaleStudentIdentityError(err) || !isCurrentStudentIdentityCapture(capture)) {
          cancelRetryTimer();
          submitRetryRef.current.attempts = 0;
          submitRetryRef.current.capture = null;
          return false;
        }
        const classified = classifySubmitFailure({
          err,
          autoSubmitted,
          attemptsSoFar: submitRetryRef.current.attempts,
        });
        submitRetryRef.current.attempts = classified.nextAttempts;
        if (classified.terminal) {
          autoSubmitStoppedRef.current = true;
          pendingAutoSubmitOnOnlineRef.current = false;
        } else {
          const errStatus = (err as { status?: number } | null)?.status;
          const offline =
            errStatus === 0 ||
            errStatus === undefined ||
            (typeof navigator !== 'undefined' && navigator.onLine === false);
          if (offline) {
            pendingAutoSubmitOnOnlineRef.current = true;
          }
        }
        setSubmitError(classified.bannerMessage);

        if (classified.shouldScheduleRetry) {
          cancelRetryTimer();
          submitRetryRef.current.capture = capture;
          submitRetryRef.current.timer = window.setTimeout(() => {
            submitRetryRef.current.timer = null;
            if (!isCurrentStudentIdentityCapture(capture)) return;
            void handleFinalizeSubmitRef.current(true);
          }, classified.delayMs);
        }
        return false;
      } finally {
        if (seq === submitSeqRef.current) {
          submittingRef.current = false;
          setIsSubmittingExam(false);
        }
      }
    },
    [
      activeSession,
      cancelRetryTimer,
      getClockOffset,
      latestAnswersRef,
      latestClearedRef,
      latestQuestionTimesRef,
      latestActiveSecondsRef,
      latestRemainingRef,
      onSubmissionSucceeded,
      onTelegramAuthFailure,
    ]
  );

  const handleFinalizeSubmitRef = useRef(handleFinalizeSubmit);
  handleFinalizeSubmitRef.current = handleFinalizeSubmit;

  useEffect(() => {
    if (!activeSession) return;
    const handleOnline = () => {
      if (!pendingAutoSubmitOnOnlineRef.current || submittingRef.current) return;
      pendingAutoSubmitOnOnlineRef.current = false;
      void handleFinalizeSubmitRef.current(true, { manualRetry: true });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [activeSession]);

  const isAutoSubmitRetryPending = () =>
    Boolean(submitRetryRef.current.timer) ||
    autoSubmitStoppedRef.current ||
    pendingAutoSubmitOnOnlineRef.current ||
    submittingRef.current;

  return {
    isSubmittingExam,
    submitError,
    setSubmitError,
    handleFinalizeSubmit,
    resetSubmissionState,
    isAutoSubmitRetryPending,
  };
}
