import type { AttemptMode, ExamRow, ExamStatus } from '../types.ts';

export type EffectiveExamStatus = 'LIVE' | 'SCHEDULED' | 'ENDED';
export type BatchExamBucket = 'live' | 'scheduled' | 'past';

export type ScheduleLike = Pick<
  ExamRow,
  'status' | 'starts_at' | 'ends_at' | 'allow_practice_after_close'
> & {
  duration_minutes?: number | null;
  created_at?: number | null;
  updated_at?: number | null;
};

/**
 * Effective end of the ranked window: explicit ends_at when set, otherwise
 * (starts_at ?? created_at/publish time) + duration. An exam therefore
 * ends just after its duration finishes instead of staying live forever.
 */
export function effectiveEndsAt(
  exam: Pick<ScheduleLike, 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'>
): number | null {
  if (exam.ends_at) return exam.ends_at;
  const base = exam.starts_at ?? exam.created_at ?? null;
  const duration = exam.duration_minutes ?? 0;
  if (!base || !Number.isFinite(base) || !(duration > 0)) return null;
  return base + Math.max(1, duration) * 60 * 1000;
}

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
  exam: ScheduleLike,
  now: number = Date.now()
): EffectiveExamStatus {
  if (exam.status === 'closed') return 'ENDED';
  if (exam.status === 'draft') return 'SCHEDULED';
  const end = effectiveEndsAt(exam);
  if (end && now >= end) return 'ENDED';
  if (exam.status === 'scheduled') {
    if (exam.starts_at && now < exam.starts_at) return 'SCHEDULED';
    return 'LIVE';
  }
  if (exam.status === 'published' && exam.starts_at && now < exam.starts_at) {
    return 'SCHEDULED';
  }
  return 'LIVE';
}

/**
 * An exam is complete once its effective window has ended (explicit
 * ends_at, or start/publish + duration) or the teacher closed it.
 */
export function isExamCompleted(
  exam: ScheduleLike,
  now: number = Date.now()
): boolean {
  if (exam.status === 'closed') return true;
  if (exam.status === 'draft') return false;
  const end = effectiveEndsAt(exam);
  return Boolean(end && now >= end);
}

/**
 * Rank and leaderboard publish only after the exam completes (everyone has
 * had their chance to take the test). The student's own result - score,
 * correct/incorrect and solutions - is shown immediately after submission.
 * Practice attempts are unranked, so nothing is held back for them.
 */
export function isRankPublished(
  exam: ScheduleLike,
  attemptMode: AttemptMode,
  now: number = Date.now()
): boolean {
  if (attemptMode === 'practice') return true;
  return isExamCompleted(exam, now);
}

/** When a pending rank will publish (null = when teacher closes the exam). */
export function rankPublishAt(
  exam: ScheduleLike,
  attemptMode: AttemptMode,
  now: number = Date.now()
): number | null {
  if (isRankPublished(exam, attemptMode, now)) return null;
  return effectiveEndsAt(exam);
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

  // An exam closed before its scheduled start never opened, so practice access must remain locked.
  if (
    exam.status === 'closed' &&
    exam.starts_at &&
    (now < exam.starts_at ||
      (typeof exam.updated_at === 'number' && exam.updated_at > 0 && exam.updated_at < exam.starts_at))
  ) {
    return {
      ok: false,
      code: 'CLOSED',
      message: 'This exam was closed before its scheduled start.',
      starts_at: exam.starts_at,
    };
  }

  // Before scheduled start time: locked until start even if closed early
  if (exam.starts_at && now < exam.starts_at) {
    return {
      ok: false,
      code: 'NOT_STARTED',
      message: 'This exam has not started yet.',
      starts_at: exam.starts_at,
    };
  }

  // Exam closed manually OR effective window ended
  const end = effectiveEndsAt(exam);
  const windowEnded = Boolean(end && now >= end);
  if (exam.status === 'closed' || windowEnded) {
    if (isPracticeAfterCloseEnabled(exam)) {
      return { ok: true, mode: 'practice' };
    }
    if (windowEnded) {
      return {
        ok: false,
        code: 'ENDED',
        message: 'This exam window has closed.',
        ends_at: end,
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
  exam: Pick<ExamRow, 'duration_minutes' | 'ends_at' | 'starts_at' | 'created_at'>,
  mode: AttemptMode,
  now: number = Date.now()
): number {
  const durationDeadline = now + Math.max(1, exam.duration_minutes) * 60 * 1000;
  const end = effectiveEndsAt(exam);
  if (mode === 'ranked' && end && end > now) {
    return Math.min(durationDeadline, end);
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
  can_start_code: 'NOT_STARTED' | 'ENDED' | 'CLOSED' | null;
  can_start_reason: string | null;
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
    can_start_code: gate.ok ? null : gate.code,
    can_start_reason: gate.ok ? null : gate.message,
  };
}
