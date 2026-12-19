import type { OptionLetter, ParsedOcrQuestion, Question } from '../types';

export const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D'];

const OPTION_FIELDS = ['option_a', 'option_b', 'option_c', 'option_d'] as const;
const OPTION_DIAGRAM_FIELDS = [
  'option_a_diagram_url',
  'option_b_diagram_url',
  'option_c_diagram_url',
  'option_d_diagram_url',
] as const;

export type NumericIndexingMode = 'auto' | 'zero' | 'one';

/**
 * True when an option still holds the old OCR/JSON placeholder text
 * ("Option A" in the A slot, etc.) instead of a real option. Such a
 * question must never go live.
 */
export function isPlaceholderOption(letter: OptionLetter, text: string): boolean {
  return text.trim().toLowerCase() === `option ${letter.toLowerCase()}`;
}

/** First problem that blocks publishing, or null when publishable. */
export function publishBlocker(q: Question): string | null {
  const hasStemDiagram = Boolean(q.question_diagram_url?.trim());
  if (!q.question_text.trim() && !hasStemDiagram) {
    return 'question text or diagram is missing';
  }
  for (let i = 0; i < OPTION_LETTERS.length; i++) {
    const letter = OPTION_LETTERS[i];
    const text = q[OPTION_FIELDS[i]] || '';
    const diag = q[OPTION_DIAGRAM_FIELDS[i]] || '';
    if (!text.trim() && !String(diag).trim()) return `option ${letter} is missing`;
    if (text.trim() && isPlaceholderOption(letter, text)) {
      return `option ${letter} is still a placeholder`;
    }
  }
  if (!OPTION_LETTERS.includes(q.correct_option as OptionLetter)) {
    return 'no correct answer selected';
  }
  return null;
}

function dedupeKey(q: Question): string {
  return [
    q.question_text,
    q.question_diagram_url || '',
    q.option_a,
    q.option_a_diagram_url || '',
    q.option_b,
    q.option_b_diagram_url || '',
    q.option_c,
    q.option_c_diagram_url || '',
    q.option_d,
    q.option_d_diagram_url || '',
    q.correct_option,
  ]
    .map((s) => s.trim().toLowerCase().replace(/\s+/g, ' '))
    .join('\u0000');
}

/**
 * Split incoming questions into genuinely new ones and exact duplicates
 * (of existing questions or of each other), so re-adding the same OCR
 * page / JSON import cannot duplicate questions.
 */
export function partitionNewQuestions(
  existing: Question[],
  incoming: Question[]
): { added: Question[]; duplicates: number } {
  const seen = new Set(existing.map(dedupeKey));
  const added: Question[] = [];
  let duplicates = 0;
  for (const q of incoming) {
    const key = dedupeKey(q);
    if (seen.has(key)) {
      duplicates += 1;
    } else {
      seen.add(key);
      added.push(q);
    }
  }
  return { added, duplicates };
}

/** Map one OCR-extracted question; missing options stay empty (flagged
 *  by publishBlocker) instead of becoming placeholder text. */
export function mapOcrQuestion(
  q: ParsedOcrQuestion,
  diagramUrls: Partial<Record<string, string | null>> = {}
): Question {
  const validCorrect =
    q.correct_option && OPTION_LETTERS.includes(q.correct_option) ? q.correct_option : '';
  return {
    id: crypto.randomUUID(),
    question_text: q.question_text || '',
    question_diagram_url: diagramUrls.question ?? null,
    option_a: (q.option_a || '').trim(),
    option_a_diagram_url: diagramUrls.option_A ?? null,
    option_b: (q.option_b || '').trim(),
    option_b_diagram_url: diagramUrls.option_B ?? null,
    option_c: (q.option_c || '').trim(),
    option_c_diagram_url: diagramUrls.option_C ?? null,
    option_d: (q.option_d || '').trim(),
    option_d_diagram_url: diagramUrls.option_D ?? null,
    correct_option: validCorrect,
    explanation: q.explanation || '',
  };
}

export interface NumericAnswerPreviewItem {
  questionNumber: number;
  questionText: string;
  rawValue: number;
  mappedLetter: OptionLetter | '';
}

export interface QuestionImportErrorItem {
  itemNumber: number;
  questionText: string;
  skipped: boolean;
  errors: string[];
}

export interface JsonImportResult {
  questions: Question[];
  skipped: number;
  /** Questions whose answer was missing/invalid/ambiguous - imported
   *  with no answer selected so the teacher must choose, never
   *  silently defaulted to A. */
  missingAnswers: number;
  emptyOptions: number;
  /** Numeric answers were read as 1-4 (1-indexed) rather than 0-3. */
  oneIndexedAnswers: boolean;
  /** Numeric answers were present but cannot disambiguate 0-3 vs 1-4 automatically. */
  ambiguousIndexing: boolean;
  /** Both 0 and 4 appeared in the same file, making numeric answers contradictory under auto mode. */
  contradictoryIndexing: boolean;
  /** True when the file contains numeric answer values (0..4). */
  hasNumericAnswers: boolean;
  /** First few numeric answer items for previewing how answers map. */
  numericPreview: NumericAnswerPreviewItem[];
  /** Per-question error breakdown for import preview. */
  itemErrors: QuestionImportErrorItem[];
}

function numericAnswer(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string' && /^[0-4]$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

export function parseJsonQuestions(
  list: unknown[],
  options: { numericMode?: NumericIndexingMode } = {}
): JsonImportResult {
  const items = list.map((raw) =>
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  );
  const numerics = items
    .map((item) => numericAnswer(item.correct_option ?? item.answer))
    .filter((n): n is number => n !== null);
  const hasZero = numerics.includes(0);
  const hasFour = numerics.includes(4);
  const contradictoryNumerics = hasZero && hasFour;
  const maxNumeric = numerics.length > 0 ? Math.max(...numerics) : -1;
  const hasNumericAnswers = numerics.length > 0;

  const mode: NumericIndexingMode = options.numericMode ?? 'auto';
  const ambiguousIndexing =
    hasNumericAnswers && (contradictoryNumerics || (maxNumeric <= 3 && !hasZero));

  let oneIndexedAnswers = false;
  if (mode === 'one') {
    oneIndexedAnswers = true;
  } else if (mode === 'zero') {
    oneIndexedAnswers = false;
  } else {
    // Auto mode: treat as 1-indexed only when 4 appears without 0.
    oneIndexedAnswers = hasFour && !hasZero;
  }

  let skipped = 0;
  let missingAnswers = 0;
  let emptyOptions = 0;
  const questions: Question[] = [];
  const numericPreview: NumericAnswerPreviewItem[] = [];
  const itemErrors: QuestionImportErrorItem[] = [];

  const diagramUrl = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

  for (let itemIdx = 0; itemIdx < items.length; itemIdx++) {
    const item = items[itemIdx];
    const itemNumber = itemIdx + 1;
    const errorsForItem: string[] = [];
    const questionText = String(item.question_text ?? item.question ?? '').trim();
    const stemDiagram = diagramUrl(
      item.question_diagram_url ?? item.diagram_url ?? item.image_url
    );
    if (!questionText && !stemDiagram) {
      skipped += 1;
      itemErrors.push({
        itemNumber,
        questionText: '(Empty item)',
        skipped: true,
        errors: ['Missing question text and diagram (skipped)'],
      });
      continue;
    }
    const opts = Array.isArray(item.options) ? item.options : [];
    const optionDiagrams = OPTION_DIAGRAM_FIELDS.map((diagField, i) => {
      const rawOpt = item[OPTION_FIELDS[i]] ?? opts[i];
      const nestedDiag =
        rawOpt && typeof rawOpt === 'object'
          ? diagramUrl((rawOpt as Record<string, unknown>).diagram_url)
          : null;
      return diagramUrl(item[diagField]) ?? nestedDiag;
    });

    const optionTexts = OPTION_FIELDS.map((field, i) => {
      const rawOpt = item[field] ?? opts[i];
      const text =
        rawOpt && typeof rawOpt === 'object'
          ? String((rawOpt as Record<string, unknown>).text ?? '').trim()
          : String(rawOpt ?? '').trim();
      const letter = OPTION_LETTERS[i];
      if (!text && !optionDiagrams[i]) {
        emptyOptions += 1;
        errorsForItem.push(`Option ${letter} is missing`);
      } else if (text && isPlaceholderOption(letter, text)) {
        errorsForItem.push(`Option ${letter} is still a placeholder`);
      }
      return text;
    });

    const rawAns = item.correct_option ?? item.answer;
    let correct: OptionLetter | '' = '';
    const num = numericAnswer(rawAns);
    if (num !== null) {
      if (mode === 'auto' && contradictoryNumerics) {
        correct = '';
        errorsForItem.push('Answer numbering conflicts (both 0 and 4 appear in file)');
      } else if (oneIndexedAnswers) {
        correct = num >= 1 && num <= 4 ? OPTION_LETTERS[num - 1] : '';
        if (!correct) errorsForItem.push(`Invalid 1-indexed answer (${num})`);
      } else {
        correct = num >= 0 && num <= 3 ? OPTION_LETTERS[num] : '';
        if (!correct) errorsForItem.push(`Invalid 0-indexed answer (${num})`);
      }
      if (numericPreview.length < 4) {
        numericPreview.push({
          questionNumber: questions.length + 1,
          questionText: questionText || '[Diagram question]',
          rawValue: num,
          mappedLetter: correct,
        });
      }
    } else if (typeof rawAns === 'string') {
      const cleaned = rawAns.trim().replace(/^\(|\)$/g, '').trim();
      const letterMatch = /^(?:option\s*)?([A-D])$/i.exec(cleaned);
      if (letterMatch) {
        correct = letterMatch[1].toUpperCase() as OptionLetter;
      } else {
        const idx = optionTexts.findIndex(
          (t) => t && t.toLowerCase() === cleaned.toLowerCase()
        );
        if (idx >= 0) {
          correct = OPTION_LETTERS[idx];
        } else if (cleaned) {
          errorsForItem.push(`Unrecognized answer "${cleaned}"`);
        }
      }
    }
    if (!correct) {
      missingAnswers += 1;
      if (!errorsForItem.some((e) => e.toLowerCase().includes('answer'))) {
        errorsForItem.push('Correct answer is missing');
      }
    }

    if (errorsForItem.length > 0) {
      itemErrors.push({
        itemNumber,
        questionText: questionText || '[Diagram question]',
        skipped: false,
        errors: errorsForItem,
      });
    }

    questions.push({
      id: crypto.randomUUID(),
      question_text: questionText,
      question_diagram_url: stemDiagram,
      option_a: optionTexts[0],
      option_a_diagram_url: optionDiagrams[0],
      option_b: optionTexts[1],
      option_b_diagram_url: optionDiagrams[1],
      option_c: optionTexts[2],
      option_c_diagram_url: optionDiagrams[2],
      option_d: optionTexts[3],
      option_d_diagram_url: optionDiagrams[3],
      correct_option: correct,
      explanation: String(item.explanation ?? '').trim(),
    });
  }

  return {
    questions,
    skipped,
    missingAnswers,
    emptyOptions,
    oneIndexedAnswers,
    ambiguousIndexing,
    contradictoryIndexing: contradictoryNumerics,
    hasNumericAnswers,
    numericPreview,
    itemErrors,
  };
}
