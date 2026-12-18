import type { OptionLetter, QuestionRow } from '../types.ts';

export interface ScoringExamConfig {
  positive_marks: number;
  negative_marks: number;
}

export interface QuestionBreakdown {
  questionId: string;
  orderIndex: number;
  selectedOption: OptionLetter | null;
  correctOption: OptionLetter;
  status: 'correct' | 'wrong' | 'skipped';
  marksAwarded: number;
  maxMarks: number;
}

export interface ScoreCalculationResult {
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  percentage: number;
  breakdown: QuestionBreakdown[];
}

const VALID_OPTIONS = new Set<string>(['A', 'B', 'C', 'D']);

export function normalizeAnswersMap(
  raw: Record<string, string | null | undefined> | null | undefined,
  allowedQuestionIds?: Set<string>
): Record<string, OptionLetter> {
  const out: Record<string, OptionLetter> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [qId, val] of Object.entries(raw)) {
    if (allowedQuestionIds && !allowedQuestionIds.has(qId)) continue;
    if (typeof val === 'string') {
      const upper = val.trim().toUpperCase();
      if (VALID_OPTIONS.has(upper)) {
        out[qId] = upper as OptionLetter;
      }
    }
  }
  return out;
}

export class CorruptAnswersJsonError extends Error {
  constructor(message = 'Stored answers payload is invalid JSON') {
    super(message);
    this.name = 'CorruptAnswersJsonError';
  }
}

export function parseAnswersJson(
  raw: string | null | undefined,
  opts: { strict?: boolean } = {}
): Record<string, string> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      if (opts.strict) throw new CorruptAnswersJsonError();
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch (err) {
    if (err instanceof CorruptAnswersJsonError) throw err;
    if (opts.strict) throw new CorruptAnswersJsonError();
    return {};
  }
}

export function normalizeIdentityPart(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeRollPart(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * Pure exam scoring engine ported from legacy scoringService.ts.
 * Supports per-question marks_override and negative_override.
 */
export function calculateExamScore(
  exam: ScoringExamConfig,
  questions: Pick<
    QuestionRow,
    'id' | 'order_index' | 'correct_option' | 'marks_override' | 'negative_override'
  >[],
  rawAnswers: Record<string, string | null | undefined>
): ScoreCalculationResult {
  const answers = normalizeAnswersMap(rawAnswers);
  let score = 0;
  let maxScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;

  const sortedQuestions = [...questions].sort((a, b) => a.order_index - b.order_index);
  const breakdown: QuestionBreakdown[] = [];

  for (const q of sortedQuestions) {
    const posMarks =
      typeof q.marks_override === 'number' && Number.isFinite(q.marks_override)
        ? q.marks_override
        : exam.positive_marks;
    const negMarks =
      typeof q.negative_override === 'number' && Number.isFinite(q.negative_override)
        ? q.negative_override
        : exam.negative_marks;

    maxScore += posMarks;
    const selected = answers[q.id] ?? null;

    if (!selected) {
      skippedCount += 1;
      breakdown.push({
        questionId: q.id,
        orderIndex: q.order_index,
        selectedOption: null,
        correctOption: q.correct_option,
        status: 'skipped',
        marksAwarded: 0,
        maxMarks: posMarks,
      });
    } else if (selected === q.correct_option) {
      correctCount += 1;
      score += posMarks;
      breakdown.push({
        questionId: q.id,
        orderIndex: q.order_index,
        selectedOption: selected,
        correctOption: q.correct_option,
        status: 'correct',
        marksAwarded: Math.round(posMarks * 100) / 100,
        maxMarks: posMarks,
      });
    } else {
      wrongCount += 1;
      score -= negMarks;
      breakdown.push({
        questionId: q.id,
        orderIndex: q.order_index,
        selectedOption: selected,
        correctOption: q.correct_option,
        status: 'wrong',
        marksAwarded: Math.round(-negMarks * 100) / 100,
        maxMarks: posMarks,
      });
    }
  }

  const roundedScore = Math.round(score * 100) / 100;
  const roundedMax = Math.round(maxScore * 100) / 100;
  const percentage =
    roundedMax > 0 ? Math.max(0, Math.round((roundedScore / roundedMax) * 1000) / 10) : 0;

  return {
    score: roundedScore,
    maxScore: roundedMax,
    correctCount,
    wrongCount,
    skippedCount,
    percentage,
    breakdown,
  };
}

export interface RankableAttempt {
  id: string;
  score: number;
  time_taken_seconds: number;
  submitted_at: number | null;
  attempt_mode?: 'ranked' | 'practice';
}

export function compareRankedAttempts(a: RankableAttempt, b: RankableAttempt): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.time_taken_seconds !== b.time_taken_seconds) {
    return a.time_taken_seconds - b.time_taken_seconds;
  }
  const sa = a.submitted_at ?? Number.MAX_SAFE_INTEGER;
  const sb = b.submitted_at ?? Number.MAX_SAFE_INTEGER;
  if (sa !== sb) return sa - sb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function rankSubmittedAttempts<T extends RankableAttempt>(
  attempts: T[]
): Array<T & { rank: number }> {
  const eligible = attempts.filter((a) => a.attempt_mode !== 'practice');
  const sorted = [...eligible].sort(compareRankedAttempts);

  let currentRank = 1;
  return sorted.map((item, idx) => {
    if (idx > 0) {
      const prev = sorted[idx - 1];
      const tied =
        item.score === prev.score &&
        item.time_taken_seconds === prev.time_taken_seconds &&
        (item.submitted_at ?? Number.MAX_SAFE_INTEGER) ===
          (prev.submitted_at ?? Number.MAX_SAFE_INTEGER);
      if (!tied) currentRank = idx + 1;
    }
    return {
      ...item,
      rank: currentRank,
    };
  });
}

/**
 * Escapes CSV cell values and neutralizes spreadsheet formula injection (=, +, -, @, tab, CR).
 */
export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Pads a normalized 0..1000 bounding box [ymin, xmin, ymax, xmax] by +3% (30 units)
 * on every side and clamps within [0, 1000].
 */
export function padNormalizedBox(
  box: [number, number, number, number],
  paddingUnits = 30
): [number, number, number, number] {
  const [rawYmin, rawXmin, rawYmax, rawXmax] = box;
  const ymin = Math.min(rawYmin, rawYmax);
  const ymax = Math.max(rawYmin, rawYmax);
  const xmin = Math.min(rawXmin, rawXmax);
  const xmax = Math.max(rawXmin, rawXmax);

  return [
    Math.max(0, Math.round(ymin - paddingUnits)),
    Math.max(0, Math.round(xmin - paddingUnits)),
    Math.min(1000, Math.round(ymax + paddingUnits)),
    Math.min(1000, Math.round(xmax + paddingUnits)),
  ];
}

export function generatePublicCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  // Rejection sampling avoids modulo bias for any alphabet size.
  const limit = 256 - (256 % alphabet.length);
  let code = '';
  while (code.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b >= limit) continue;
      code += alphabet[b % alphabet.length];
      if (code.length >= length) break;
    }
  }
  return code;
}

export function buildTelegramExamLink(
  botUsername: string | undefined,
  appShortName: string | undefined,
  publicCode: string
): string {
  const bot = (botUsername || 'PrimeQuiz_Bot').replace(/^@/, '');
  const app = (appShortName || 'app').replace(/^\/+|\/+$/g, '');
  return `https://t.me/${bot}/${app}?startapp=exam_${publicCode}`;
}

export function buildTelegramBatchLink(
  botUsername: string | undefined,
  appShortName: string | undefined,
  joinCode: string
): string {
  const bot = (botUsername || 'PrimeQuiz_Bot').replace(/^@/, '');
  const app = (appShortName || 'app').replace(/^\/+|\/+$/g, '');
  return `https://t.me/${bot}/${app}?startapp=batch_${joinCode}`;
}
