import type { OptionLetter, ParsedOcrQuestion, Question } from '../types';

export const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D'];

const OPTION_FIELDS = ['option_a', 'option_b', 'option_c', 'option_d'] as const;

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
  if (!q.question_text.trim()) return 'question text is missing';
  for (const letter of OPTION_LETTERS) {
    const text = q[`option_${letter.toLowerCase()}` as (typeof OPTION_FIELDS)[number]];
    if (!text.trim()) return `option ${letter} is missing`;
    if (isPlaceholderOption(letter, text)) return `option ${letter} is still a placeholder`;
  }
  if (!OPTION_LETTERS.includes(q.correct_option as OptionLetter)) {
    return 'no correct answer selected';
  }
  return null;
}

function dedupeKey(q: Question): string {
  return [
    q.question_text,
    q.option_a,
    q.option_b,
    q.option_c,
    q.option_d,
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

export interface JsonImportResult {
  questions: Question[];
  skipped: number;
  /** Questions whose answer was missing/invalid/ambiguous — imported
   *  with no answer selected so the teacher must choose, never
   *  silently defaulted to A. */
  missingAnswers: number;
  emptyOptions: number;
  /** Numeric answers were read as 1–4 (1-indexed) rather than 0–3. */
  oneIndexedAnswers: boolean;
}

function numericAnswer(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string' && /^[0-4]$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

export function parseJsonQuestions(list: unknown[]): JsonImportResult {
  const items = list.map((raw) =>
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  );
  // Numeric answers are ambiguous: documented format is 0–3, but many
  // sources use 1–4. A 4 with no 0 anywhere means 1-indexed; both 0 and
  // 4 present is contradictory, so those answers are left unselected.
  const numerics = items
    .map((item) => numericAnswer(item.correct_option ?? item.answer))
    .filter((n): n is number => n !== null);
  const hasZero = numerics.includes(0);
  const hasFour = numerics.includes(4);
  const oneIndexedAnswers = hasFour && !hasZero;
  const ambiguousNumerics = hasZero && hasFour;

  let skipped = 0;
  let missingAnswers = 0;
  let emptyOptions = 0;
  const questions: Question[] = [];

  const diagramUrl = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

  for (const item of items) {
    const questionText = String(item.question_text ?? item.question ?? '').trim();
    if (!questionText) {
      skipped += 1;
      continue;
    }
    const opts = Array.isArray(item.options) ? item.options : [];
    const optionTexts = OPTION_FIELDS.map((field, i) => {
      const rawOpt = item[field] ?? opts[i];
      const text =
        rawOpt && typeof rawOpt === 'object'
          ? String((rawOpt as Record<string, unknown>).text ?? '').trim()
          : String(rawOpt ?? '').trim();
      if (!text) emptyOptions += 1;
      return text;
    });

    const rawAns = item.correct_option ?? item.answer;
    let correct: OptionLetter | '' = '';
    const num = numericAnswer(rawAns);
    if (num !== null) {
      if (ambiguousNumerics) {
        correct = '';
      } else if (oneIndexedAnswers) {
        correct = num >= 1 && num <= 4 ? OPTION_LETTERS[num - 1] : '';
      } else {
        correct = num >= 0 && num <= 3 ? OPTION_LETTERS[num] : '';
      }
    } else if (typeof rawAns === 'string') {
      const cleaned = rawAns.trim().replace(/^\(|\)$/g, '').trim();
      const letterMatch = /^(?:option\s*)?([A-D])$/i.exec(cleaned);
      if (letterMatch) {
        correct = letterMatch[1].toUpperCase() as OptionLetter;
      } else {
        // Answer given as the full option text.
        const idx = optionTexts.findIndex(
          (t) => t && t.toLowerCase() === cleaned.toLowerCase()
        );
        if (idx >= 0) correct = OPTION_LETTERS[idx];
      }
    }
    if (!correct) missingAnswers += 1;

    questions.push({
      id: crypto.randomUUID(),
      question_text: questionText,
      question_diagram_url: diagramUrl(
        item.question_diagram_url ?? item.diagram_url ?? item.image_url
      ),
      option_a: optionTexts[0],
      option_a_diagram_url: diagramUrl(item.option_a_diagram_url),
      option_b: optionTexts[1],
      option_b_diagram_url: diagramUrl(item.option_b_diagram_url),
      option_c: optionTexts[2],
      option_c_diagram_url: diagramUrl(item.option_c_diagram_url),
      option_d: optionTexts[3],
      option_d_diagram_url: diagramUrl(item.option_d_diagram_url),
      correct_option: correct,
      explanation: String(item.explanation ?? '').trim(),
    });
  }

  return { questions, skipped, missingAnswers, emptyOptions, oneIndexedAnswers };
}
