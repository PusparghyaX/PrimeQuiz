import type { AttemptMode, ExamRow, ExamStatus } from '../types.ts';

export type EffectiveExamStatus = 'LIVE' | 'SCHEDULED' | 'ENDED';
export type BatchExamBucket = 'live' | 'scheduled' | 'past';

export type ScheduleLike = Pick<
  ExamRow,
  'status' | 'starts_at' | 'ends_at' | 'allow_practice_after_close'
>;

export function isPracticeAfterCloseEnabled(
  exam: Pick<ExamRow, 'allow_practice_after_close'>
): boolean {
  // Enabled by default whenever unset/undefined or 1
  return exam.allow_practice_after_close !== 0;
}

export function normalizeExamStatusInput(
  raw: unknown,
  fallback: ExamStatus = 'published'
): ExamStatus {
  if (raw === 'published' || raw === 'scheduled' || raw === 'closed' || raw === 'draft') {
    return raw;
  }
  return fallback;
}

export function validateExamSchedule(
  status: ExamStatus,
  startsAt: number | null | undefined,
  endsAt: number | null | undefined
): { valid: true } | { valid: false; error: string } {
  const hasStart = startsAt !== null && startsAt !== undefined;
  const hasEnd = endsAt !== null && endsAt !== undefined;

  if (hasStart && (!Number.isFinite(startsAt) || startsAt <= 0)) {
    return { valid: false, error: 'Start time must be a valid timestamp' };
  }
  if (hasEnd && (!Number.isFinite(endsAt) || endsAt <= 0)) {
    return { valid: false, error: 'End time must be a valid timestamp' };
  }
  if (status === 'scheduled' && !hasStart) {
    return { valid: false, error: 'Please choose a start date and time for a scheduled exam' };
  }
  if (hasStart && hasEnd && (endsAt as number) <= (startsAt as number)) {
    return { valid: false, error: 'End time must be after the start time' };
  }

  return { valid: true };
}

export function resolveExamLifecycleStatus(
  exam: Pick<ExamRow, 'status' | 'starts_at' | 'ends_at'>,
  now: number = Date.now()
): EffectiveExamStatus {
  if (exam.status === 'closed') return 'ENDED';
  if (exam.ends_at && now > exam.ends_at) return 'ENDED';
  if (exam.status === 'scheduled') {
    if (exam.starts_at && now < exam.starts_at) return 'SCHEDULED';
    return 'LIVE';
  }
  if (exam.status === 'published' && exam.starts_at && now < exam.starts_at) {
    return 'SCHEDULED';
  }
  if (exam.status === 'draft') {
    return 'SCHEDULED';
  }
  return 'LIVE';
}

/**
 * An exam is complete once its window has ended (ends_at passed) or the
 * teacher has manually closed/ended it. A published exam with no end time
 * completes only when the teacher closes it.
 */
export function isExamCompleted(
  exam: Pick<ExamRow, 'status' | 'ends_at'>,
  now: number = Date.now()
): boolean {
  if (exam.status === 'closed') return true;
  return Boolean(exam.ends_at && now >= exam.ends_at);
}

/**
 * Rank and leaderboard publish only after the exam completes (everyone has
 * had their chance to take the test). The student's own result — score,
 * correct/incorrect and solutions — is shown immediately after submission.
 * Practice attempts are unranked, so nothing is held back for them.
 */
export function isRankPublished(
  exam: Pick<ExamRow, 'status' | 'ends_at'>,
  attemptMode: AttemptMode,
  now: number = Date.now()
): boolean {
  if (attemptMode === 'practice') return true;
  return isExamCompleted(exam, now);
}

/** When a pending rank will publish (null = when teacher closes the exam). */
export function rankPublishAt(
  exam: Pick<ExamRow, 'status' | 'ends_at'>,
  attemptMode: AttemptMode,
  now: number = Date.now()
): number | null {
  if (isRankPublished(exam, attemptMode, now)) return null;
  return exam.ends_at ?? null;
}

export function canStudentStartExam(
  exam: ScheduleLike,
  now: number = Date.now()
):
  | { ok: true; mode: AttemptMode }
  | {
      ok: false;
      code: 'NOT_STARTED' | 'ENDED' | 'CLOSED';
      message: string;
      starts_at?: number | null;
      ends_at?: number | null;
    } {
  if (exam.status === 'draft') {
    return {
      ok: false,
      code: 'CLOSED',
      message: 'This exam is not currently open.',
    };
  }

  // Before scheduled start time: locked until start
  if (exam.status !== 'closed' && exam.starts_at && now < exam.starts_at) {
    return {
      ok: false,
      code: 'NOT_STARTED',
      message: 'This exam has not started yet.',
      starts_at: exam.starts_at,
    };
  }

  // Exam closed manually OR scheduled window ended
  const windowEnded = Boolean(exam.ends_at && now > exam.ends_at);
  if (exam.status === 'closed' || windowEnded) {
    if (isPracticeAfterCloseEnabled(exam)) {
      return { ok: true, mode: 'practice' };
    }
    if (windowEnded) {
      return {
        ok: false,
        code: 'ENDED',
        message: 'This exam window has closed.',
        ends_at: exam.ends_at,
      };
    }
    return {
      ok: false,
      code: 'CLOSED',
      message: 'This exam is not currently open.',
    };
  }

  // Active live/scheduled open window -> official ranked leaderboard attempt
  return { ok: true, mode: 'ranked' };
}

/**
 * Computes hard attempt expiration timestamp.
 * During a scheduled ranked window with ends_at, the attempt MUST auto-submit
 * at Math.min(now + duration, exam.ends_at) so late starters are cut off when the window closes.
 * In practice mode (after window close), the student gets the full exam duration.
 */
export function computeAttemptExpiresAt(
  exam: Pick<ExamRow, 'duration_minutes' | 'ends_at'>,
  mode: AttemptMode,
  now: number = Date.now()
): number {
  const durationDeadline = now + Math.max(1, exam.duration_minutes) * 60 * 1000;
  if (mode === 'ranked' && exam.ends_at && exam.ends_at > now) {
    return Math.min(durationDeadline, exam.ends_at);
  }
  return durationDeadline;
}

export function categorizeBatchExamForStudent(
  exam: ScheduleLike,
  now: number = Date.now()
): {
  effective_status: EffectiveExamStatus;
  bucket: BatchExamBucket;
  can_start: boolean;
  attempt_mode_on_start: AttemptMode | null;
  allow_practice_after_close: boolean;
} {
  const effective_status = resolveExamLifecycleStatus(exam, now);
  const allow_practice_after_close = isPracticeAfterCloseEnabled(exam);
  const gate = canStudentStartExam(exam, now);

  const bucket: BatchExamBucket =
    effective_status === 'LIVE'
      ? 'live'
      : effective_status === 'SCHEDULED'
        ? 'scheduled'
        : 'past';

  return {
    effective_status,
    bucket,
    can_start: gate.ok,
    attempt_mode_on_start: gate.ok ? gate.mode : null,
    allow_practice_after_close,
  };
}
