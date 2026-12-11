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
  assert.equal(qs[0].correct_option, 'C');
  assert.equal(qs[0].question_text, 'Compute $\\frac{a}{b}$');
  assert.deepEqual(qs[0].diagrams[0].box_2d, [70, 70, 330, 330]);
});
