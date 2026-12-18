import type {
  ActiveAttemptSession,
  AttemptMode,
  AttemptResultRecord,
  DeliveryChannel,
  EffectiveExamStatus,
  ExamMeta,
  ExamQuestion,
  ExamStatus,
  KickoutReason,
  OptionKey,
  QuestionReviewItem,
} from '../types';
import {
  buildTelegramDirectLink,
  formatWindowTimestamp,
  resolveDeliveryChannel,
  resolveMediaUrl,
  resolveSubjectLabel,
} from '../utils/examLogic';
import { APP_CONFIG } from './config';

export interface WorkerExamPayload {
  id: string;
  public_code: string;
  title: string;
  description?: string;
  delivery_mode?: DeliveryChannel;
  delivery_channel?: DeliveryChannel;
  duration_minutes: number;
  positive_marks: number;
  negative_marks: number;
  starts_at?: number | null;
  ends_at?: number | null;
  created_at?: number | null;
  allow_multiple_attempts?: boolean;
  show_solutions_after?: boolean;
  rank_published?: boolean;
  rank_publish_at?: number | null;
  require_roll_in_web?: boolean;
  require_account_in_web?: boolean;
  allow_practice_after_close?: boolean;
  status?: string;
  effective_status?: EffectiveExamStatus;
  bucket?: 'live' | 'scheduled' | 'past';
  can_start?: boolean;
  can_start_reason?: string | null;
  attempt_mode_on_start?: AttemptMode | null;
  question_count?: number;
  attempt_count?: number;
  batch_id?: string | null;
  batch_name?: string | null;
  subject?: string | null;
  topic?: string | null;
  teacher_name?: string;
  institute_name?: string;
  tgLink?: string;
}

export interface WorkerQuestionPayload {
  id: string;
  order_index?: number;
  subject_topic?: string;
  topic?: string;
  subject?: string;
  question_text: string;
  question_diagram_url?: string | null;
  option_a: string;
  option_a_diagram_url?: string | null;
  option_b: string;
  option_b_diagram_url?: string | null;
  option_c: string;
  option_c_diagram_url?: string | null;
  option_d: string;
  option_d_diagram_url?: string | null;
  correct_option?: OptionKey;
  explanation?: string;
  marks_override?: number | null;
  negative_override?: number | null;
  selected_option?: OptionKey | null;
  result_status?: 'correct' | 'wrong' | 'skipped';
  marks_awarded?: number;
}

export interface WorkerScorecardPayload {
  score: number;
  maxScore: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  rank: number | null;
  totalSubmitted?: number;
  timeTakenSeconds: number;
}

export function mapEffectiveToExamStatus(
  effective: EffectiveExamStatus | undefined,
  raw: Pick<
    WorkerExamPayload,
    'status' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'
  >,
  now: number = Date.now()
): ExamStatus {
  if (effective === 'ENDED' || raw.status === 'closed') return 'ended';
  // Duration-end rule wins over a stale/missing effective status (including stale
  // SCHEDULED): an exam whose window has passed is ended everywhere.
  const end =
    raw.ends_at ??
    (() => {
      const base = raw.starts_at ?? raw.created_at ?? null;
      return base && raw.duration_minutes > 0
        ? base + Math.max(1, raw.duration_minutes) * 60 * 1000
        : null;
    })();
  if (end && now >= end) return 'ended';
  if (effective === 'SCHEDULED') return 'upcoming';
  if (effective === 'LIVE') return 'live';
  if (raw.status === 'scheduled' || (raw.starts_at && now < raw.starts_at)) {
    return 'upcoming';
  }
  return 'live';
}

export function mapWorkerExamToMeta(
  raw: WorkerExamPayload,
  serverNow?: number,
  fallbackBatch?: { id?: string; name?: string; teacher_name?: string; institute_name?: string }
): ExamMeta {
  const status = mapEffectiveToExamStatus(raw.effective_status, raw, serverNow);
  const allowPractice = raw.allow_practice_after_close !== false;
  const scheduledLabel = raw.starts_at
    ? raw.ends_at
      ? `${formatWindowTimestamp(raw.starts_at)} - ${formatWindowTimestamp(raw.ends_at)}`
      : `Starts ${formatWindowTimestamp(raw.starts_at)}`
    : status === 'ended'
    ? allowPractice
      ? 'Practice Open'
      : 'Closed'
    : 'Live Now';

  const batchName = raw.batch_name || fallbackBatch?.name || null;
  const teacherName = raw.teacher_name || fallbackBatch?.teacher_name || 'Instructor';
  const instituteName = raw.institute_name || fallbackBatch?.institute_name || '';

  return {
    id: raw.id,
    public_code: raw.public_code,
    title: raw.title,
    subject: resolveSubjectLabel(raw.subject, raw.topic, batchName),
    description: raw.description?.trim() || '',
    duration_minutes: raw.duration_minutes,
    question_count: raw.question_count ?? 0,
    marks_per_question: raw.positive_marks,
    negative_marks: raw.negative_marks,
    delivery_channel: resolveDeliveryChannel(raw),
    delivery_mode: resolveDeliveryChannel(raw),
    require_roll_in_web: Boolean(raw.require_roll_in_web),
    require_account_in_web: Boolean(raw.require_account_in_web),
    status,
    effective_status: raw.effective_status,
    bucket: raw.bucket,
    starts_at: raw.starts_at ?? null,
    ends_at: raw.ends_at ?? null,
    created_at: raw.created_at ?? null,
    can_start: raw.can_start,
    can_start_reason: raw.can_start_reason ?? null,
    attempt_mode_on_start: raw.attempt_mode_on_start ?? null,
    allow_practice_after_close: allowPractice,
    allow_practice_reattempt: allowPractice,
    allow_multiple_attempts: Boolean(raw.allow_multiple_attempts),
    show_solutions_after: raw.show_solutions_after !== false,
    rank_published: raw.rank_published,
    rank_publish_at: raw.rank_publish_at ?? null,
    total_participants: raw.attempt_count ?? 0,
    scheduled_label: scheduledLabel,
    created_by: teacherName,
    institute_name: instituteName,
    batch_id: raw.batch_id ?? fallbackBatch?.id ?? null,
    batch_name: batchName,
    tgLink:
      raw.tgLink ||
      buildTelegramDirectLink(raw.public_code, APP_CONFIG.tgBotUsername, APP_CONFIG.tgAppName),
    server_now: serverNow,
  };
}

export function mapWorkerQuestion(
  q: WorkerQuestionPayload,
  idx: number,
  fallbackTopic: string
): ExamQuestion {
  return {
    id: q.id,
    index: typeof q.order_index === 'number' && q.order_index > 0 ? q.order_index - 1 : idx,
    subject_topic:
      q.subject_topic?.trim() || q.topic?.trim() || q.subject?.trim() || fallbackTopic,
    question_text: q.question_text,
    question_diagram_url: resolveMediaUrl(q.question_diagram_url, APP_CONFIG.apiBaseUrl),
    options: {
      A: q.option_a,
      B: q.option_b,
      C: q.option_c,
      D: q.option_d,
    },
    option_a_diagram_url: resolveMediaUrl(q.option_a_diagram_url, APP_CONFIG.apiBaseUrl),
    option_b_diagram_url: resolveMediaUrl(q.option_b_diagram_url, APP_CONFIG.apiBaseUrl),
    option_c_diagram_url: resolveMediaUrl(q.option_c_diagram_url, APP_CONFIG.apiBaseUrl),
    option_d_diagram_url: resolveMediaUrl(q.option_d_diagram_url, APP_CONFIG.apiBaseUrl),
    correct_option: q.correct_option,
    explanation: q.explanation,
    marks: q.marks_override ?? undefined,
    negative_marks: q.negative_override ?? undefined,
  };
}

export function mapWorkerSolutionsToReviewItems(
  solutions: WorkerQuestionPayload[] | null | undefined,
  fallbackSubject: string
): QuestionReviewItem[] {
  if (!Array.isArray(solutions)) return [];
  return solutions.map((sq, idx) => {
    const mappedQ = mapWorkerQuestion(sq, idx, fallbackSubject);
    const selectedOption = sq.selected_option ?? null;
    const correctOption: OptionKey = sq.correct_option || 'A';
    const isUnanswered = selectedOption === null || sq.result_status === 'skipped';
    const isCorrect = !isUnanswered && sq.result_status === 'correct';
    return {
      question: mappedQ,
      selectedOption,
      correctOption,
      isCorrect,
      isUnanswered,
      marksAwarded: typeof sq.marks_awarded === 'number' ? sq.marks_awarded : 0,
    };
  });
}

export function mapWorkerSubmissionToRecord(params: {
  session: ActiveAttemptSession;
  attemptId: string;
  attemptMode: AttemptMode;
  countsForLeaderboard: boolean;
  autoSubmitted: boolean;
  kickoutReason?: KickoutReason;
  scorecard: WorkerScorecardPayload | null;
  solutions: WorkerQuestionPayload[] | null;
  rankPublished?: boolean;
  rankPublishAt?: number | null;
}): AttemptResultRecord {
  const {
    session,
    attemptId,
    attemptMode,
    countsForLeaderboard,
    autoSubmitted,
    kickoutReason,
    solutions,
  } = params;
  const rankPublished = params.rankPublished !== false;
  const scorecard: WorkerScorecardPayload = params.scorecard ?? {
    score: 0,
    maxScore: 0,
    percentage: 0,
    correctCount: 0,
    wrongCount: 0,
    skippedCount: 0,
    rank: null,
    totalSubmitted: 0,
    timeTakenSeconds: 0,
  };

  const attemptedCount = (scorecard.correctCount || 0) + (scorecard.wrongCount || 0);
  const accuracy =
    attemptedCount > 0
      ? Math.round(((scorecard.correctCount || 0) / attemptedCount) * 1000) / 10
      : 0;

  const reviewItems = mapWorkerSolutionsToReviewItems(solutions, session.exam.subject);

  return {
    attemptId,
    examCode: session.exam.public_code,
    examTitle: session.exam.title,
    subject: session.exam.subject,
    candidateName: session.candidateName,
    rollNumber: session.rollNumber,
    isPractice: attemptMode === 'practice',
    attemptMode,
    countsForLeaderboard,
    autoSubmitted,
    kickoutReason: kickoutReason ?? null,
    submittedAt: Date.now(),
    timeTakenSeconds: scorecard.timeTakenSeconds,
    durationSeconds: session.durationSeconds,
    score: scorecard.score,
    maxScore: scorecard.maxScore,
    percentage: scorecard.percentage,
    accuracy,
    correctCount: scorecard.correctCount,
    incorrectCount: scorecard.wrongCount,
    unansweredCount: scorecard.skippedCount,
    rank: countsForLeaderboard && rankPublished ? scorecard.rank : null,
    totalParticipants:
      countsForLeaderboard && rankPublished ? scorecard.totalSubmitted ?? 0 : 0,
    solutionsHidden: solutions === null,
    reviewItems,
    rankPublished,
    rankPublishAt: rankPublished ? null : params.rankPublishAt ?? session.windowEndsAt ?? null,
    attemptToken: session.sessionToken,
  };
}
