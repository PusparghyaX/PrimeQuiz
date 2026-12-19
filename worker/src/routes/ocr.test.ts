import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildModelCandidates,
  normalizeParsedQuestions,
  parseJsonRobust,
  repairLatexJson,
  sanitizeLatexControlChars,
} from './ocr.ts';

test('repairLatexJson fixes unescaped LaTeX backslashes inside JSON strings', () => {
  const broken = '{"questions":[{"question_text":"Find $\\frac{1}{2} + \\alpha + \\sqrt{x}$","option_a":"$\\theta$","option_b":"$2$","option_c":"$3$","option_d":"$4$","correct_option":"A","diagrams":[]}]}'
    .replace('\\\\alpha', '\\alpha')
    .replace('\\\\sqrt', '\\sqrt');
  const parsed = parseJsonRobust(broken) as { questions: Array<{ question_text: string }> };
  assert.equal(parsed.questions.length, 1);
  assert.match(parsed.questions[0].question_text, /\\alpha/);
  assert.match(parsed.questions[0].question_text, /\\sqrt\{x\}/);
});

test('sanitizeLatexControlChars restores control characters accidentally eaten from LaTeX', () => {
  assert.equal(sanitizeLatexControlChars('Value of \frac{1}{2}'), 'Value of \\frac{1}{2}');
  assert.equal(sanitizeLatexControlChars('Angle \theta and \times 2'), 'Angle \\theta and \\times 2');
  assert.equal(sanitizeLatexControlChars('Decay \x08eta'), 'Decay \\beta');
});

test('buildModelCandidates prioritizes fast healthy vision models over 503 aliases', () => {
  const models = buildModelCandidates('gemini-flash-latest');
  assert.equal(models[0], 'gemini-3-flash-preview');
  assert.ok(models.includes('gemini-3.5-flash-lite'));
  assert.ok(models.includes('gemini-4-hydrogen'));
});

test('normalizeParsedQuestions cleans options and pads diagram boxes', () => {
  const qs = normalizeParsedQuestions({
    questions: [
      {
        question_text: 'Compute $\frac{a}{b}$',
        options: ['1', '2', '3', '4'],
        answer: 2,
        diagrams: [{ box_2d: [100, 100, 300, 300], target: 'question' }],
      },
    ],
  });
  assert.equal(qs.length, 1);
  assert.equal(qs[0].correct_option, 'B');
  assert.equal(qs[0].question_text, 'Compute $\\frac{a}{b}$');
  assert.deepEqual(qs[0].diagrams[0].box_2d, [70, 70, 330, 330]);
});

test('normalizeParsedQuestions flags low-confidence fields and notes for teacher review', () => {
  const qs = normalizeParsedQuestions({
    questions: [
      {
        question_text: 'Broken math $x^2 + 1',
        option_a: 'Option A',
        option_b: '',
        option_c: '3',
        option_d: '4',
        correct_option: null,
        diagrams: [
          { box_2d: [100, 100, 200, 200], target: 'question' },
          { box_2d: [300, 100, 400, 200], target: 'question' },
        ],
      },
    ],
  });
  assert.equal(qs.length, 1);
  const fields = qs[0].low_confidence_fields || [];
  assert.ok(fields.includes('question_text'));
  assert.ok(fields.includes('option_a'));
  assert.ok(fields.includes('option_b'));
  assert.ok(fields.includes('correct_option'));
  assert.ok(fields.includes('diagrams'));
  assert.ok((qs[0].confidence_notes || []).length >= 3);
});

