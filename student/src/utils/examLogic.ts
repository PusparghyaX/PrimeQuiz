import type {
  AttemptMode,
  AttemptResultRecord,
  DeliveryChannel,
  DeliveryMode,
  DirectLinkTarget,
  ExamMeta,
  ExamQuestion,
  ExamStatus,
  LocalAttemptState,
  NavigationTab,
  OptionKey,
  PaletteStatus,
  QuestionReviewItem,
} from '../types';

export interface ParseLinkInput {
  startParam?: string | null;
  pathname: string;
  search: string;
}

/**
 * Resolves direct exam or batch routing targets from Telegram start_param,
 * /exam/:public_code, /batch/:join_code pathnames, or ?exam= / ?batch= query parameters.
 */
const TAB_ALIASES: Record<string, NavigationTab> = {
  home: 'home',
  exams: 'exams',
  'all-exams': 'exams',
  results: 'results',
  leaderboard: 'leaderboard',
  ranks: 'leaderboard',
  profile: 'profile',
};

export function parseTabTarget(raw: string | null | undefined): NavigationTab | null {
  if (!raw) return null;
  return TAB_ALIASES[raw.trim().toLowerCase().replace(/^tab[_-]/, '')] ?? null;
}

export function parseDirectLinkTarget({
  startParam,
  pathname,
  search,
}: ParseLinkInput): DirectLinkTarget {
  const params = new URLSearchParams(search || '');
  const forceTelegramGate =
    params.get('enforce_tg') === '1' || params.get('enforce_tg') === 'true';
  const attemptId = normalizeCode(params.get('a'));

  // 1. Telegram Direct Link start_param (e.g., exam_PHY101 or batch_BLPU9P)
  if (startParam && startParam.trim().length > 0) {
    const trimmed = startParam.trim();
    if (/^batch_/i.test(trimmed)) {
      const batchCode = normalizeBatchCode(trimmed.replace(/^batch_/i, ''));
      if (batchCode) {
        return { tab: null, examCode: null, batchCode, attemptId, forceTelegramGate };
      }
    }
    const startTab = parseTabTarget(trimmed);
    if (startTab) {
      return { tab: startTab, examCode: null, batchCode: null, attemptId, forceTelegramGate };
    }
    const cleaned = trimmed.replace(/^exam_/i, '');
    const code = normalizeCode(cleaned);
    if (code) {
      return { tab: null, examCode: code, batchCode: null, attemptId, forceTelegramGate };
    }
  }

  // 2. Clean URL path /batch/:join_code
  const batchPathMatch = (pathname || '').match(/^\/batch\/([^/?#]+)/i);
  if (batchPathMatch && batchPathMatch[1]) {
    const batchCode = normalizeBatchCode(decodeURIComponent(batchPathMatch[1]));
    if (batchCode) {
      return { tab: null, examCode: null, batchCode, attemptId, forceTelegramGate };
    }
  }

  // 3. Clean URL path /exam/:public_code
  const examPathMatch = (pathname || '').match(/^\/exam\/([^/?#]+)/i);
  if (examPathMatch && examPathMatch[1]) {
    const code = normalizeCode(decodeURIComponent(examPathMatch[1]));
    if (code) {
      return { tab: null, examCode: code, batchCode: null, attemptId, forceTelegramGate };
    }
  }

  // 4. Query param ?batch=:join_code or ?exam=:public_code
  const queryBatch = normalizeBatchCode(params.get('batch'));
  if (queryBatch) {
    return { tab: null, examCode: null, batchCode: queryBatch, attemptId, forceTelegramGate };
  }

  const tab = parseTabTarget(params.get('tab'));

  const queryCode = normalizeCode(params.get('exam'));
  if (queryCode) {
    return { tab: null, examCode: queryCode, batchCode: null, attemptId, forceTelegramGate };
  }

  return { tab, examCode: null, batchCode: null, attemptId, forceTelegramGate };
}

export function normalizeCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return trimmed.length > 0 ? trimmed.toLowerCase() : null;
}

export function normalizeBatchCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return trimmed.length > 0 ? trimmed.toUpperCase() : null;
}

export function resolveDeliveryChannel(exam: {
  delivery_mode?: unknown;
  delivery_channel?: unknown;
}): DeliveryChannel {
  if (
    exam.delivery_channel === 'telegram' ||
    exam.delivery_channel === 'website' ||
    exam.delivery_channel === 'both'
  ) {
    return exam.delivery_channel;
  }
  if (
    exam.delivery_mode === 'telegram' ||
    exam.delivery_mode === 'website' ||
    exam.delivery_mode === 'both'
  ) {
    return exam.delivery_mode;
  }
  return 'both';
}

export function shouldBlockWithTelegramGate(params: {
  deliveryMode: DeliveryMode;
  hasTelegramInitData: boolean;
  forceTelegramGate?: boolean;
}): boolean {
  if (params.hasTelegramInitData) return false;
  if (params.forceTelegramGate) return true;
  return params.deliveryMode === 'telegram';
}

export function shouldBlockWithWebsiteGate(params: {
  deliveryMode: DeliveryMode;
  hasTelegramInitData: boolean;
  forceWebsiteGate?: boolean;
}): boolean {
  if (!params.hasTelegramInitData) return false;
  if (params.forceWebsiteGate) return true;
  return params.deliveryMode === 'website';
}

/**
 * Default Roll Number: the Telegram ID for Telegram students. Website
 * students keep their saved roll (blank when none, so a required-roll
 * exam still asks instead of inventing a number).
 */
export function defaultRollNumber(params: {
  telegramUserId?: number | string | null;
  savedRollNumber?: string | null;
  savedAttemptRollNumber?: string | null;
}): string {
  const attemptRoll = (params.savedAttemptRollNumber || '').trim();
  if (attemptRoll) return attemptRoll;
  if (params.telegramUserId !== null && params.telegramUserId !== undefined) {
    const id = String(params.telegramUserId).trim();
    if (id) return id;
  }
  return (params.savedRollNumber || '').trim();
}

export function buildTelegramDirectLink(
  publicCode: string,
  botUsername: string,
  appShortName: string
): string {
  const cleanBot = (botUsername || 'PrimeQuiz_Bot').replace(/^@/, '').trim();
  const cleanApp = (appShortName || 'app').replace(/^\/+|\/+$/g, '').trim();
  const cleanCode = (publicCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return `https://t.me/${cleanBot}/${cleanApp}?startapp=exam_${cleanCode}`;
}

export function buildTelegramBatchLink(
  joinCode: string,
  botUsername: string,
  appShortName: string
): string {
  const cleanBot = (botUsername || 'PrimeQuiz_Bot').replace(/^@/, '').trim();
  const cleanApp = (appShortName || 'app').replace(/^\/+|\/+$/g, '').trim();
  const cleanCode = normalizeBatchCode(joinCode) || joinCode.trim().toUpperCase();
  return `https://t.me/${cleanBot}/${cleanApp}?startapp=batch_${cleanCode}`;
}

/**
 * Resolves Worker media URLs against apiBaseUrl so diagrams load properly when
 * the Student Portal is hosted on a separate Cloudflare Pages origin.
 *
 * Allowlist (diagram URLs come from teacher-authored content, so arbitrary
 * external URLs are not trusted):
 * - relative `/api/media/...` paths, resolved against apiBaseUrl;
 * - absolute http(s) URLs on the same origin as apiBaseUrl;
 * - absolute https URLs whose path contains `/api/media/`;
 * - `data:image/...` and `blob:` URLs.
 * Anything else (including other external http/https URLs) returns null.
 */
export function resolveMediaUrl(
  url: string | null | undefined,
  apiBaseUrl: string
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/') || lower.startsWith('blob:')) {
    return trimmed;
  }

  const cleanBase = (apiBaseUrl || '').trim().replace(/\/+$/, '');

  // Absolute (or protocol-relative) URL: apply the origin/path allowlist.
  if (/^(https?:)?\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    let apiOrigin: string | null = null;
    if (cleanBase) {
      try {
        apiOrigin = new URL(cleanBase).origin;
      } catch {
        apiOrigin = null;
      }
    }
    if (apiOrigin && parsed.origin === apiOrigin) return parsed.toString();
    if (parsed.protocol === 'https:' && parsed.pathname.includes('/api/media/')) {
      return parsed.toString();
    }
    return null;
  }

  // Relative path: only Worker media paths are allowed.
  const normalized = trimmed.replace(/^\.\//, '');
  const path = normalized.startsWith('/') ? normalized : `/${normalized}`;
  if (!path.startsWith('/api/media/')) return null;
  if (!cleanBase) return path;
  return `${cleanBase}${path}`;
}

export function computeRemainingSecondsFromDeadline(
  expiresAt: number,
  serverClockOffsetMs: number = 0,
  now: number = Date.now()
): number {
  const adjustedNow = now + serverClockOffsetMs;
  return Math.max(0, Math.ceil((expiresAt - adjustedNow) / 1000));
}

/**
 * Resolves the initial remaining countdown seconds when starting or resuming an attempt.
 * Practice attempts have no hard wall-clock cutoff: if localStorage was cleared or
 * the server's nominal expiresAt is already in the past, fall back to the full exam
 * duration instead of 0 (which would otherwise auto-submit immediately).
 */
export function resolveInitialRemainingSeconds(params: {
  isPractice: boolean;
  restoredRemainingSeconds?: number | null;
  serverRemainingSeconds?: number | null;
  deadlineSeconds: number;
  durationSeconds: number;
}): number {
  if (params.isPractice) {
    if (
      typeof params.restoredRemainingSeconds === 'number' &&
      params.restoredRemainingSeconds > 0
    ) {
      return params.restoredRemainingSeconds;
    }
    if (
      typeof params.serverRemainingSeconds === 'number' &&
      Number.isFinite(params.serverRemainingSeconds) &&
      params.serverRemainingSeconds > 0
    ) {
      return Math.floor(params.serverRemainingSeconds);
    }
    if (params.deadlineSeconds > 0) {
      return params.deadlineSeconds;
    }
    return Math.max(60, Math.floor(params.durationSeconds || 0));
  }
  return Math.max(0, params.deadlineSeconds);
}

/**
 * Subject label for an exam or result. Uses the first real label the
 * server sent (subject, then topic, then batch name). The exam title and
 * institute name are not subjects, so they are never used here; with no
 * label from the server the honest generic fallback is "Assessment".
 */
export function resolveSubjectLabel(
  ...candidates: Array<string | null | undefined>
): string {
  for (const candidate of candidates) {
    const label = candidate?.trim();
    if (label) return label;
  }
  return 'Assessment';
}

/** en-IN renders lowercase am/pm; PrimeQuiz always shows AM/PM uppercase. */
export function uppercaseMeridiem(text: string): string {
  return text.replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
}

export function formatWindowTimestamp(ts: number | null | undefined): string {
  if (!ts) return '';
  return uppercaseMeridiem(
    new Date(ts).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
  );
}

/** Submitted date/time, e.g. "16 Dec, 05:30 PM" (year optional). */
export function formatSubmittedDateTime(
  ts: number | null | undefined,
  includeYear = false
): string {
  if (!ts) return '';
  return uppercaseMeridiem(
    new Date(ts).toLocaleString('en-IN', {
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' as const } : {}),
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  );
}

/** Rank still waiting for the exam to complete (score already shown). */
export function isRankPending(
  record: Pick<AttemptResultRecord, 'rankPublished' | 'isPractice'>
): boolean {
  return !record.isPractice && record.rankPublished === false;
}

/** Publish time, e.g. "13 Dec, 6:30 PM" (no timezone label). */
export function formatRankPublishTime(ts: number | null | undefined): string {
  if (!ts) return '';
  return uppercaseMeridiem(
    new Date(ts).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
  );
}

export function formatStartsInCountdown(
  startsAt: number | null | undefined,
  now: number = Date.now()
): string {
  if (!startsAt) return '';
  const diffMs = startsAt - now;
  if (diffMs <= 0) return 'Live now';
  const totalSecs = Math.ceil(diffMs / 1000);
  if (totalSecs < 3600) {
    return `Starts in ${formatClock(totalSecs)}`;
  }
  const totalMins = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours < 24) {
    return mins > 0 ? `Starts in ${hours}h ${mins}m` : `Starts in ${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `Starts in ${days}d ${remHours}h` : `Starts in ${days}d`;
}

export interface ExamAvailabilityState {
  status: ExamStatus;
  canStart: boolean;
  startMode: AttemptMode | null;
  label: string;
  detail: string;
}

/**
 * Computes real-time student availability for an exam based on scheduled start/end windows
 * and the default-ON allow_practice_after_close setting.
 */
/** Effective ranked-window end: ends_at, else (starts_at ?? created_at) + duration. */
export function effectiveEndsAt(
  exam: Pick<ExamMeta, 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'>
): number | null {
  if (exam.ends_at) return exam.ends_at;
  const base = exam.starts_at ?? exam.created_at ?? null;
  if (!base || !(exam.duration_minutes > 0)) return null;
  return base + Math.max(1, exam.duration_minutes) * 60 * 1000;
}

export function getExamAvailabilityState(
  exam: Pick<
    ExamMeta,
    | 'status'
    | 'starts_at'
    | 'ends_at'
    | 'duration_minutes'
    | 'created_at'
    | 'allow_practice_after_close'
    | 'effective_status'
    | 'can_start'
    | 'can_start_reason'
  >,
  now: number = Date.now()
): ExamAvailabilityState {
  const practiceAllowed = exam.allow_practice_after_close !== false;
  const endsAt = effectiveEndsAt(exam);

  // Scheduled exam whose window hasn't opened yet: even if closed early,
  // practice is never permitted before the scheduled start time.
  if (exam.starts_at && now < exam.starts_at) {
    if (exam.status === 'ended' || exam.effective_status === 'ENDED') {
      return {
        status: 'ended',
        canStart: false,
        startMode: null,
        label: 'Closed',
        detail: exam.can_start_reason || 'This exam was closed before its scheduled start.',
      };
    }
    return {
      status: 'upcoming',
      canStart: false,
      startMode: null,
      label: formatStartsInCountdown(exam.starts_at, now),
      detail: `Opens ${formatWindowTimestamp(exam.starts_at)}${
        endsAt ? ` - ${formatWindowTimestamp(endsAt)}` : ''
      }`,
    };
  }

  // Check if exam ended manually or window closed
  const windowExpired = Boolean(endsAt && now >= endsAt);
  if (exam.status === 'ended' || exam.effective_status === 'ENDED' || windowExpired) {
    if (exam.can_start === false) {
      return {
        status: 'ended',
        canStart: false,
        startMode: null,
        label: 'Closed',
        detail: exam.can_start_reason || 'This exam has ended and practice mode is disabled.',
      };
    }
    if (practiceAllowed) {
      return {
        status: 'ended',
        canStart: true,
        startMode: 'practice',
        label: 'Practice Open',
        detail: endsAt
          ? `Window closed ${formatWindowTimestamp(endsAt)} · Unranked practice open`
          : 'Unranked practice open (not shown on leaderboard)',
      };
    }
    return {
      status: 'ended',
      canStart: false,
      startMode: null,
      label: 'Closed',
      detail: exam.can_start_reason || 'This exam has ended and practice mode is disabled.',
    };
  }

  if (exam.can_start === false) {
    return {
      status: 'live',
      canStart: false,
      startMode: null,
      label: 'Unavailable',
      detail: exam.can_start_reason || 'This exam cannot be started right now.',
    };
  }

  // Live / open window -> ranked attempt
  return {
    status: 'live',
    canStart: true,
    startMode: 'ranked',
    label: 'Live Now',
    detail: endsAt
      ? `Leaderboard open · Auto-submits ${formatWindowTimestamp(endsAt)}`
      : 'Leaderboard open',
  };
}

export function getOptionDiagramUrl(
  question: ExamQuestion,
  optionKey: OptionKey
): string | null {
  switch (optionKey) {
    case 'A':
      return question.option_a_diagram_url || null;
    case 'B':
      return question.option_b_diagram_url || null;
    case 'C':
      return question.option_c_diagram_url || null;
    case 'D':
      return question.option_d_diagram_url || null;
  }
}

export interface ScoreComputation {
  score: number;
  maxScore: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  percentage: number;
  accuracy: number;
  reviewItems: QuestionReviewItem[];
}

export function scoreAttempt(
  questions: ExamQuestion[],
  answers: Record<string, OptionKey>,
  examMeta: Pick<ExamMeta, 'marks_per_question' | 'negative_marks'>
): ScoreComputation {
  let score = 0;
  let maxScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  const reviewItems: QuestionReviewItem[] = questions.map((q) => {
    const posMarks = typeof q.marks === 'number' ? q.marks : examMeta.marks_per_question;
    const negMarks = typeof q.negative_marks === 'number' ? q.negative_marks : examMeta.negative_marks;
    const correctOption: OptionKey = q.correct_option || 'A';
    const selectedOption = answers[q.id] ?? null;

    maxScore += posMarks;

    if (!selectedOption) {
      unansweredCount += 1;
      return {
        question: q,
        selectedOption: null,
        correctOption,
        isCorrect: false,
        isUnanswered: true,
        marksAwarded: 0,
      };
    }

    if (selectedOption === correctOption) {
      correctCount += 1;
      score += posMarks;
      return {
        question: q,
        selectedOption,
        correctOption,
        isCorrect: true,
        isUnanswered: false,
        marksAwarded: posMarks,
      };
    }

    incorrectCount += 1;
    score -= negMarks;
    return {
      question: q,
      selectedOption,
      correctOption,
      isCorrect: false,
      isUnanswered: false,
      marksAwarded: -negMarks,
    };
  });

  const roundedScore = Math.round(score * 100) / 100;
  const roundedMax = Math.round(maxScore * 100) / 100;
  const attemptedCount = correctCount + incorrectCount;
  const percentage =
    roundedMax > 0 ? Math.max(0, Math.round((roundedScore / roundedMax) * 1000) / 10) : 0;
  const accuracy =
    attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 1000) / 10 : 0;

  return {
    score: roundedScore,
    maxScore: roundedMax,
    correctCount,
    incorrectCount,
    unansweredCount,
    percentage,
    accuracy,
    reviewItems,
  };
}

export function getQuestionPaletteStatus(params: {
  selectedOption: OptionKey | undefined;
  isMarked: boolean;
  isVisited: boolean;
  isCurrent: boolean;
}): PaletteStatus {
  if (params.isCurrent) return 'current';
  const hasAnswer = Boolean(params.selectedOption);
  if (hasAnswer && params.isMarked) return 'answered-marked';
  if (params.isMarked) return 'marked';
  if (hasAnswer) return 'answered';
  if (params.isVisited) return 'visited';
  return 'unvisited';
}

export function computeExamSummaryCounts(
  questions: Pick<ExamQuestion, 'id'>[],
  answers: Record<string, OptionKey>,
  markedIds: string[]
): {
  total: number;
  answered: number;
  marked: number;
  answeredAndMarked: number;
  unanswered: number;
} {
  const markedSet = new Set(markedIds);
  let answered = 0;
  let marked = 0;
  let answeredAndMarked = 0;

  for (const q of questions) {
    const isAns = Boolean(answers[q.id]);
    const isMrk = markedSet.has(q.id);
    if (isAns) answered += 1;
    if (isMrk) marked += 1;
    if (isAns && isMrk) answeredAndMarked += 1;
  }

  return {
    total: questions.length,
    answered,
    marked,
    answeredAndMarked,
    unanswered: questions.length - answered,
  };
}

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/** Avatar initials from a display name, ignoring emoji and symbols. */
export function leaderboardInitials(name: string): string {
  const letters = (name || '')
    .split(/\s+/)
    .map((word) => word.match(/\p{L}/u)?.[0]?.toUpperCase() || '')
    .filter(Boolean);
  return letters.slice(0, 2).join('') || '?';
}

export function formatDurationVerbose(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

export interface CandidateValidationResult {
  valid: boolean;
  nameError: string | null;
  rollError: string | null;
}

export function validateCandidateIdentity(params: {
  name: string;
  rollNumber: string;
  requireRoll: boolean;
  isTelegramAuthenticated: boolean;
  /** Signed-in web account: name comes from the account, roll rules stay. */
  hasAccountName?: boolean;
}): CandidateValidationResult {
  if (params.isTelegramAuthenticated) {
    return { valid: true, nameError: null, rollError: null };
  }
  const trimmedName = params.name.trim();
  const trimmedRoll = params.rollNumber.trim();
  const nameError =
    !params.hasAccountName && trimmedName.length < 2
      ? 'Enter your full name (at least 2 characters).'
      : null;
  const rollError =
    params.requireRoll && trimmedRoll.length === 0
      ? 'Roll number or student ID is required for this exam.'
      : null;

  return {
    valid: !nameError && !rollError,
    nameError,
    rollError,
  };
}

/** Feed refetch throttle: refresh on focus/tab only when data is stale. */
export const FEED_STALE_MS = 30_000;
export function shouldRefetchFeeds(params: {
  lastLoadedAt: number | null;
  now: number;
  inLiveAttempt: boolean;
}): boolean {
  if (params.inLiveAttempt) return false;
  if (params.lastLoadedAt === null) return true;
  return params.now - params.lastLoadedAt >= FEED_STALE_MS;
}

/** A selected batch filter that no longer exists must not hide all exams. */
export function resolveSelectedBatchId(
  selectedBatchId: string,
  batchIds: string[]
): string {
  if (!selectedBatchId) return '';
  return batchIds.includes(selectedBatchId) ? selectedBatchId : '';
}

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

/** Keep only valid A-D answers for known question ids (when provided). */
export function sanitizeAnswers(
  raw: Record<string, unknown> | null | undefined,
  validQuestionIds?: Iterable<string>
): Record<string, OptionKey> {
  const out: Record<string, OptionKey> = {};
  if (!raw || typeof raw !== 'object') return out;
  const valid = validQuestionIds ? new Set(validQuestionIds) : null;
  for (const [questionId, value] of Object.entries(raw)) {
    if (valid && !valid.has(questionId)) continue;
    if (typeof value === 'string' && (OPTION_KEYS as string[]).includes(value)) {
      out[questionId] = value as OptionKey;
    }
  }
  return out;
}

/**
 * Merge server-saved answers (from start/resume) with the local snapshot.
 * Neither side may wipe the other: keys present on only one side are kept
 * (a fresh device / cleared snapshot must still show server answers, and
 * unsynced offline answers must survive a resume). For keys present on
 * both, the side with the higher answers seq wins; on a tie the local
 * value wins because it may hold an unsynced offline change.
 */
export function mergeResumeAnswers(params: {
  serverAnswers?: Record<string, unknown> | null;
  localAnswers?: Record<string, unknown> | null;
  clearedQuestionIds?: string[] | null;
  serverSeq?: number | null;
  localSeq?: number | null;
  validQuestionIds?: Iterable<string>;
}): Record<string, OptionKey> {
  const server = sanitizeAnswers(params.serverAnswers, params.validQuestionIds);
  const local = sanitizeAnswers(params.localAnswers, params.validQuestionIds);
  const serverWins = (params.serverSeq ?? 0) > (params.localSeq ?? 0);
  const merged = serverWins ? { ...local, ...server } : { ...server, ...local };
  if (!serverWins && Array.isArray(params.clearedQuestionIds)) {
    for (const qId of params.clearedQuestionIds) {
      if (typeof qId === 'string' && !(qId in local)) {
        delete merged[qId];
      }
    }
  }
  return merged;
}

/**
 * Share links for an exam. Both includes Telegram and browser links;
 * single-channel exams include only their own link.
 */
export function buildExamShareLinks(params: {
  deliveryMode: DeliveryMode;
  publicCode: string;
  tgLink?: string | null;
  origin: string;
}): Array<{ label: string; url: string }> {
  const links: Array<{ label: string; url: string }> = [];
  if (params.deliveryMode !== 'website') {
    links.push({
      label: params.deliveryMode === 'both' ? 'Open in Telegram' : 'Open',
      url: params.tgLink?.trim() || buildTelegramDirectLink(params.publicCode, 'PrimeQuiz_Bot', 'app'),
    });
  }
  if (params.deliveryMode !== 'telegram') {
    links.push({
      label: params.deliveryMode === 'both' ? 'Open in Browser' : 'Open',
      url: `${params.origin.replace(/\/+$/, '')}/exam/${params.publicCode}`,
    });
  }
  return links;
}

export function buildExamShareLink(params: {
  deliveryMode: DeliveryMode;
  publicCode: string;
  tgLink?: string | null;
  origin: string;
}): string {
  return buildExamShareLinks(params)[0].url;
}

export function buildExamShareText(params: {
  deliveryMode: DeliveryMode;
  publicCode: string;
  tgLink?: string | null;
  origin: string;
}): string {
  const links = buildExamShareLinks(params);
  if (links.length === 1) return links[0].url;
  return links.map((link) => `${link.label}: ${link.url}`).join('\n');
}

/**
 * Live remaining seconds for a saved attempt: ranked attempts count down
 * to their wall-clock deadline even while the app is closed, so the saved
 * snapshot value goes stale; practice keeps its saved (pausable) time.
 */
export function computeSavedAttemptRemainingSeconds(
  saved: Pick<
    LocalAttemptState,
    'isPractice' | 'attemptMode' | 'remainingSeconds' | 'expiresAt' | 'windowEndsAt'
  >,
  now: number = Date.now()
): number {
  if (saved.isPractice || saved.attemptMode === 'practice') {
    return Math.max(0, saved.remainingSeconds);
  }
  const deadlines = [saved.expiresAt, saved.windowEndsAt ?? undefined].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  if (deadlines.length === 0) return Math.max(0, saved.remainingSeconds);
  return Math.max(0, Math.ceil((Math.min(...deadlines) - now) / 1000));
}

/** Older stored results have reviewItems stripped; refetch on review. */
export function needsReviewRefetch(
  record: Pick<AttemptResultRecord, 'reviewItems' | 'solutionsHidden'>
): boolean {
  return !record.solutionsHidden && (!record.reviewItems || record.reviewItems.length === 0);
}

export interface OwnLeaderboardRank {
  rank: number;
  score: number;
  maxScore: number;
  totalParticipants: number | null;
  /** True when the rank came from the leaderboard payload itself. */
  inLeaderboard: boolean;
}

/**
 * The student's own rank for an exam: from the leaderboard payload when
 * present (top entries only), otherwise from their stored result so a
 * rank below the payload cutoff still displays.
 */
export function findOwnLeaderboardRank(
  entries: Array<{
    rank: number;
    score: number;
    maxScore: number;
    isCurrentUser?: boolean;
  }>,
  results: Array<
    Pick<
      AttemptResultRecord,
      'examCode' | 'rank' | 'score' | 'maxScore' | 'totalParticipants' | 'isPractice' | 'submittedAt'
    >
  >,
  examCode: string
): OwnLeaderboardRank | null {
  const ownEntry = entries.find((e) => e.isCurrentUser);
  if (ownEntry) {
    return {
      rank: ownEntry.rank,
      score: ownEntry.score,
      maxScore: ownEntry.maxScore,
      totalParticipants: null,
      inLeaderboard: true,
    };
  }
  const code = (examCode || '').trim().toUpperCase();
  const ownResults = results
    .filter(
      (r) =>
        !r.isPractice &&
        typeof r.rank === 'number' &&
        r.examCode.trim().toUpperCase() === code
    )
    .sort((a, b) => b.submittedAt - a.submittedAt);
  const own = ownResults[0];
  if (!own || typeof own.rank !== 'number') return null;
  return {
    rank: own.rank,
    score: own.score,
    maxScore: own.maxScore,
    totalParticipants: own.totalParticipants > 0 ? own.totalParticipants : null,
    inLeaderboard: false,
  };
}

export interface TopicWeakAreaStat {
  topic: string;
  total: number;
  correct: number;
  wrong: number;
  skipped: number;
  accuracyPct: number;
  isWeak: boolean;
}

/**
 * Groups review items by their existing subject_topic to highlight weak areas
 * on the student result screen (accuracy < 60% flagged as weak, sorted weakest first).
 */
export function computeTopicWeakAreas(
  reviewItems: ReadonlyArray<{
    question: { subject_topic?: string | null };
    isCorrect: boolean;
    isUnanswered: boolean;
  }>
): TopicWeakAreaStat[] {
  const buckets = new Map<
    string,
    { topic: string; total: number; correct: number; wrong: number; skipped: number }
  >();
  for (const item of reviewItems) {
    const rawTopic = (item.question.subject_topic ?? '').trim();
    if (!rawTopic) continue;
    const key = rawTopic.toLowerCase();
    let b = buckets.get(key);
    if (!b) {
      b = { topic: rawTopic, total: 0, correct: 0, wrong: 0, skipped: 0 };
      buckets.set(key, b);
    }
    b.total += 1;
    if (item.isUnanswered) b.skipped += 1;
    else if (item.isCorrect) b.correct += 1;
    else b.wrong += 1;
  }
  return Array.from(buckets.values())
    .map((b) => {
      const attempted = b.correct + b.wrong;
      const accuracyPct = attempted > 0 ? Math.round((b.correct / attempted) * 100) : 0;
      return {
        ...b,
        accuracyPct,
        isWeak: attempted > 0 ? accuracyPct < 60 : b.skipped > 0,
      };
    })
    .sort((a, b) => a.accuracyPct - b.accuracyPct || b.wrong - a.wrong);
}

