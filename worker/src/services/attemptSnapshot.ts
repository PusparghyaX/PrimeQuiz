import type { AttemptRow, ExamRow, QuestionRow } from '../types.ts';
import { DIAGRAM_URL_COLUMNS, mediaKeyFromUrl } from './mediaCleanup.ts';

export interface GradingSnapshot {
  positive_marks: number;
  negative_marks: number;
  duration_minutes: number;
}

export function extractSnapshotMediaKeys(questions: QuestionRow[]): string[] {
  const keys = new Set<string>();
  for (const q of questions) {
    for (const col of DIAGRAM_URL_COLUMNS) {
      const key = mediaKeyFromUrl(q[col]);
      if (key) keys.add(key);
    }
  }
  return [...keys];
}

export function serializeQuestionSnapshot(questions: QuestionRow[]): string {
  return JSON.stringify(
    questions.map((q) => ({
      id: q.id,
      exam_id: q.exam_id,
      order_index: q.order_index,
      question_text: q.question_text,
      question_diagram_url: q.question_diagram_url ?? null,
      option_a: q.option_a,
      option_a_diagram_url: q.option_a_diagram_url ?? null,
      option_b: q.option_b,
      option_b_diagram_url: q.option_b_diagram_url ?? null,
      option_c: q.option_c,
      option_c_diagram_url: q.option_c_diagram_url ?? null,
      option_d: q.option_d,
      option_d_diagram_url: q.option_d_diagram_url ?? null,
      correct_option: q.correct_option,
      explanation: q.explanation ?? '',
      marks_override: q.marks_override ?? null,
      negative_override: q.negative_override ?? null,
    }))
  );
}

export function serializeGradingSnapshot(
  exam: Pick<ExamRow, 'positive_marks' | 'negative_marks' | 'duration_minutes'>
): string {
  const snapshot: GradingSnapshot = {
    positive_marks: exam.positive_marks,
    negative_marks: exam.negative_marks,
    duration_minutes: exam.duration_minutes,
  };
  return JSON.stringify(snapshot);
}

/**
 * Returns the exact questions captured when the attempt started.
 * Falls back to live exam questions only for legacy attempts created
 * before snapshot storage existed.
 */
export function resolveAttemptQuestions(
  attempt: Pick<AttemptRow, 'question_snapshot_json'>,
  liveQuestions: QuestionRow[]
): QuestionRow[] {
  if (!attempt.question_snapshot_json) return liveQuestions;
  try {
    const parsed = JSON.parse(attempt.question_snapshot_json);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as QuestionRow[];
    }
  } catch {
    // Fall back to live questions if a legacy row is malformed.
  }
  return liveQuestions;
}

/**
 * Applies the grading config captured when the attempt started over the
 * exam row, so later grading edits cannot silently re-grade an attempt.
 */
export function resolveAttemptExamGrading<T extends ExamRow>(
  attempt: Pick<AttemptRow, 'grading_snapshot_json'>,
  exam: T
): T {
  if (!attempt.grading_snapshot_json) return exam;
  try {
    const parsed = JSON.parse(attempt.grading_snapshot_json) as Partial<GradingSnapshot>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.positive_marks === 'number' &&
      Number.isFinite(parsed.positive_marks) &&
      typeof parsed.negative_marks === 'number' &&
      Number.isFinite(parsed.negative_marks) &&
      typeof parsed.duration_minutes === 'number' &&
      Number.isFinite(parsed.duration_minutes)
    ) {
      return {
        ...exam,
        positive_marks: parsed.positive_marks,
        negative_marks: parsed.negative_marks,
        duration_minutes: parsed.duration_minutes,
      };
    }
  } catch {
    // Fall back to live exam settings if snapshot is unreadable.
  }
  return exam;
}
