import type { OptionLetter, Question } from '../types';

const VALID_OPTIONS = new Set<OptionLetter>(['A', 'B', 'C', 'D']);

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function normalizeNullableNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Checks every mutable field of a question draft against its initial snapshot
 * so editing Option C/D, explanation, diagrams, or marks overrides always
 * triggers the unsaved-changes guard (Issue 20).
 */
export function isQuestionDraftDirty(
  initial: Question | null,
  current: Question | null
): boolean {
  if (!current) return false;
  if (!initial) {
    return Boolean(
      normalizeText(current.question_text) ||
        normalizeText(current.option_a) ||
        normalizeText(current.option_b) ||
        normalizeText(current.option_c) ||
        normalizeText(current.option_d) ||
        normalizeText(current.explanation) ||
        normalizeText(current.question_diagram_url) ||
        normalizeText(current.option_a_diagram_url) ||
        normalizeText(current.option_b_diagram_url) ||
        normalizeText(current.option_c_diagram_url) ||
        normalizeText(current.option_d_diagram_url) ||
        normalizeNullableNumber(current.marks_override) !== null ||
        normalizeNullableNumber(current.negative_override) !== null
    );
  }
  return (
    normalizeText(initial.question_text) !== normalizeText(current.question_text) ||
    normalizeText(initial.option_a) !== normalizeText(current.option_a) ||
    normalizeText(initial.option_b) !== normalizeText(current.option_b) ||
    normalizeText(initial.option_c) !== normalizeText(current.option_c) ||
    normalizeText(initial.option_d) !== normalizeText(current.option_d) ||
    initial.correct_option !== current.correct_option ||
    normalizeText(initial.explanation) !== normalizeText(current.explanation) ||
    normalizeText(initial.question_diagram_url) !== normalizeText(current.question_diagram_url) ||
    normalizeText(initial.option_a_diagram_url) !== normalizeText(current.option_a_diagram_url) ||
    normalizeText(initial.option_b_diagram_url) !== normalizeText(current.option_b_diagram_url) ||
    normalizeText(initial.option_c_diagram_url) !== normalizeText(current.option_c_diagram_url) ||
    normalizeText(initial.option_d_diagram_url) !== normalizeText(current.option_d_diagram_url) ||
    normalizeNullableNumber(initial.marks_override) !== normalizeNullableNumber(current.marks_override) ||
    normalizeNullableNumber(initial.negative_override) !==
      normalizeNullableNumber(current.negative_override)
  );
}

/**
 * Guards async diagram uploads against writing into a different question or
 * after the editor session changed (Issue 5).
 */
export function shouldApplyDiagramUpload(params: {
  capturedSession: number;
  currentSession: number;
  capturedQuestionId: string | null;
  currentQuestionId: string | null;
}): boolean {
  if (params.capturedSession !== params.currentSession) return false;
  if (!params.capturedQuestionId || !params.currentQuestionId) return false;
  return params.capturedQuestionId === params.currentQuestionId;
}

/**
 * Returns 1-based question numbers whose OCR `correct_option` is missing or not A-D (Issue 17).
 */
export function findOcrMissingAnswerIndices(
  questions: ReadonlyArray<{ correct_option?: unknown }>
): number[] {
  const missing: number[] = [];
  questions.forEach((q, idx) => {
    const val = typeof q.correct_option === 'string' ? q.correct_option.trim().toUpperCase() : '';
    if (!VALID_OPTIONS.has(val as OptionLetter)) {
      missing.push(idx + 1);
    }
  });
  return missing;
}

export function formatMissingAnswerError(missingIndices: number[]): string {
  if (missingIndices.length === 0) return '';
  const labels = missingIndices.map((n) => `Q${n}`).join(', ');
  return `Select the correct answer (A-D) for ${labels} before adding.`;
}

/**
 * Prevents sending PUT /exams/:id/questions when an exam is locked by submissions (Issue 9).
 */
export function shouldSendQuestionsUpdate(params: {
  isNewExam: boolean;
  hasSubmissions: boolean;
  questionsChanged: boolean;
}): boolean {
  if (params.isNewExam) return true;
  if (params.hasSubmissions) return false;
  return params.questionsChanged;
}

/**
 * Question editing locks when students have submitted OR are actively
 * attempting (the Worker rejects question replacement in both cases).
 * The editor must use the same predicate, including active attempts,
 * or it leaves mutation enabled and the save fails partway through.
 */
export function isQuestionEditingLocked(counts: {
  attempt_count?: number | null;
  practice_count?: number | null;
  active_attempt_count?: number | null;
}): boolean {
  return (
    (counts.attempt_count ?? 0) > 0 ||
    (counts.practice_count ?? 0) > 0 ||
    (counts.active_attempt_count ?? 0) > 0
  );
}

/**
 * Pasted-but-not-yet-imported JSON is unsaved work: closing the editor
 * must warn instead of silently discarding it.
 */
export function isJsonImportDirty(jsonText: string): boolean {
  return jsonText.trim().length > 0;
}

/**
 * Saving questions bumps exams.updated_at on the server. The follow-up
 * exam-details save must expect that new value, not the value loaded when
 * the editor opened, or every question edit conflicts with itself.
 */
export function resolveExamSaveExpectedUpdatedAt(
  loadedUpdatedAt: number | null,
  questionsSavedUpdatedAt: number | null | undefined
): number | undefined {
  if (typeof questionsSavedUpdatedAt === 'number' && Number.isFinite(questionsSavedUpdatedAt)) {
    return questionsSavedUpdatedAt;
  }
  return loadedUpdatedAt ?? undefined;
}

export type PersistedExamsStatusFilter = 'all' | 'published' | 'scheduled' | 'draft' | 'closed';
export type PersistedExamsViewMode = 'table' | 'grid';

export interface PersistedExamsFilter {
  search: string;
  statusFilter: PersistedExamsStatusFilter;
  viewMode: PersistedExamsViewMode;
}

const EXAMS_FILTER_PREFIX = 'primequiz_exams_filter_v1_';
const VALID_STATUS_FILTERS = new Set<PersistedExamsStatusFilter>([
  'all',
  'published',
  'scheduled',
  'draft',
  'closed',
]);
const VALID_VIEW_MODES = new Set<PersistedExamsViewMode>(['table', 'grid']);

function examsFilterKey(teacherId: string): string {
  const safe = (teacherId || 'default').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${EXAMS_FILTER_PREFIX}${safe}`;
}

export function loadExamsFilter(
  teacherId: string,
  storage: Pick<Storage, 'getItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null
): PersistedExamsFilter {
  const defaults: PersistedExamsFilter = { search: '', statusFilter: 'all', viewMode: 'table' };
  if (!storage || !teacherId) return defaults;
  try {
    const raw = storage.getItem(examsFilterKey(teacherId));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedExamsFilter>;
    return {
      search: typeof parsed.search === 'string' ? parsed.search : '',
      statusFilter:
        typeof parsed.statusFilter === 'string' &&
        VALID_STATUS_FILTERS.has(parsed.statusFilter as PersistedExamsStatusFilter)
          ? (parsed.statusFilter as PersistedExamsStatusFilter)
          : 'all',
      viewMode:
        typeof parsed.viewMode === 'string' &&
        VALID_VIEW_MODES.has(parsed.viewMode as PersistedExamsViewMode)
          ? (parsed.viewMode as PersistedExamsViewMode)
          : 'table',
    };
  } catch {
    return defaults;
  }
}

export function saveExamsFilter(
  teacherId: string,
  filter: PersistedExamsFilter,
  storage: Pick<Storage, 'setItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!storage || !teacherId) return;
  try {
    storage.setItem(examsFilterKey(teacherId), JSON.stringify(filter));
  } catch {
    // Ignore storage errors
  }
}

export function duplicateQuestionInList(
  questions: Question[],
  questionId: string,
  newId: string
): { questions: Question[]; insertedId: string | null } {
  const idx = questions.findIndex((q) => q.id === questionId);
  if (idx < 0) return { questions, insertedId: null };
  const source = questions[idx];
  const copy: Question = {
    ...source,
    id: newId,
    order_index: idx + 2,
  };
  const next = [...questions.slice(0, idx + 1), copy, ...questions.slice(idx + 1)].map((q, i) => ({
    ...q,
    order_index: i + 1,
  }));
  return { questions: next, insertedId: newId };
}

export function bulkDeleteQuestions(
  questions: Question[],
  selectedIds: ReadonlySet<string>
): Question[] {
  if (selectedIds.size === 0) return questions;
  return questions
    .filter((q) => !selectedIds.has(q.id))
    .map((q, i) => ({ ...q, order_index: i + 1 }));
}

export type BulkMoveDirection = 'up' | 'down' | 'top' | 'bottom';

export function bulkMoveQuestions(
  questions: Question[],
  selectedIds: ReadonlySet<string>,
  direction: BulkMoveDirection
): Question[] {
  if (selectedIds.size === 0 || questions.length <= 1) return questions;
  const list = [...questions];

  if (direction === 'top') {
    const picked = list.filter((q) => selectedIds.has(q.id));
    const rest = list.filter((q) => !selectedIds.has(q.id));
    return [...picked, ...rest].map((q, i) => ({ ...q, order_index: i + 1 }));
  }
  if (direction === 'bottom') {
    const rest = list.filter((q) => !selectedIds.has(q.id));
    const picked = list.filter((q) => selectedIds.has(q.id));
    return [...rest, ...picked].map((q, i) => ({ ...q, order_index: i + 1 }));
  }
  if (direction === 'up') {
    for (let i = 1; i < list.length; i++) {
      if (selectedIds.has(list[i].id) && !selectedIds.has(list[i - 1].id)) {
        const tmp = list[i - 1];
        list[i - 1] = list[i];
        list[i] = tmp;
      }
    }
    return list.map((q, i) => ({ ...q, order_index: i + 1 }));
  }
  for (let i = list.length - 2; i >= 0; i--) {
    if (selectedIds.has(list[i].id) && !selectedIds.has(list[i + 1].id)) {
      const tmp = list[i + 1];
      list[i + 1] = list[i];
      list[i] = tmp;
    }
  }
  return list.map((q, i) => ({ ...q, order_index: i + 1 }));
}

export function bulkUpdateQuestionMarks(
  questions: Question[],
  selectedIds: ReadonlySet<string>,
  patch: { marks_override?: number | null; negative_override?: number | null }
): Question[] {
  if (selectedIds.size === 0) return questions;
  return questions.map((q) => {
    if (!selectedIds.has(q.id)) return q;
    const next = { ...q };
    if ('marks_override' in patch) next.marks_override = patch.marks_override ?? null;
    if ('negative_override' in patch) next.negative_override = patch.negative_override ?? null;
    return next;
  });
}

