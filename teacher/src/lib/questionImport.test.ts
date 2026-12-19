import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapOcrQuestion,
  parseJsonQuestions,
  partitionNewQuestions,
  publishBlocker,
} from './questionImport.ts';
import type { Question } from '../types.ts';

function q(overrides: Partial<Question> = {}): Question {
  return {
    id: 'x',
    question_text: '2+2?',
    option_a: '3',
    option_b: '4',
    option_c: '5',
    option_d: '6',
    correct_option: 'B',
    explanation: '',
    ...overrides,
  };
}

test('publishBlocker flags placeholders, empty options and missing answers', () => {
  assert.equal(publishBlocker(q()), null);
  assert.match(publishBlocker(q({ option_a: 'Option A' })) || '', /placeholder/);
  assert.match(publishBlocker(q({ option_c: '  ' })) || '', /option C is missing/);
  assert.match(publishBlocker(q({ correct_option: '' })) || '', /no correct answer/);
  // Real option text that merely contains the words is fine.
  assert.equal(publishBlocker(q({ option_a: 'Option A is wrong' })), null);
});

test('partitionNewQuestions drops exact duplicates', () => {
  const existing = [q()];
  const { added, duplicates } = partitionNewQuestions(existing, [
    q({ id: 'y' }),
    q({ id: 'z', question_text: '3+3?' }),
    q({ id: 'w', question_text: '3+3?' }),
  ]);
  assert.equal(added.length, 1);
  assert.equal(duplicates, 2);
});

test('mapOcrQuestion leaves missing options empty, never placeholder', () => {
  const mapped = mapOcrQuestion({
    question_text: 'Q?',
    option_a: '',
    option_b: 'b',
    option_c: '',
    option_d: 'd',
    correct_option: null,
    explanation: '',
    diagrams: [],
  });
  assert.equal(mapped.option_a, '');
  assert.equal(mapped.correct_option, '');
  assert.ok(publishBlocker(mapped));
});

const base = { question_text: 'Q?', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd' };

test('JSON numeric answers: 0-3 stays 0-indexed', () => {
  const r = parseJsonQuestions([
    { ...base, correct_option: 0 },
    { ...base, question_text: 'Q2?', correct_option: 3 },
  ]);
  assert.deepEqual(r.questions.map((x) => x.correct_option), ['A', 'D']);
  assert.equal(r.oneIndexedAnswers, false);
});

test('JSON numeric answers: presence of 4 means 1-indexed', () => {
  const r = parseJsonQuestions([
    { ...base, correct_option: 1 },
    { ...base, question_text: 'Q2?', correct_option: 4 },
  ]);
  assert.deepEqual(r.questions.map((x) => x.correct_option), ['A', 'D']);
  assert.equal(r.oneIndexedAnswers, true);
});

test('JSON invalid/missing answers are flagged, never defaulted to A', () => {
  const r = parseJsonQuestions([
    { ...base },
    { ...base, question_text: 'Q2?', correct_option: 9 },
    { ...base, question_text: 'Q3?', correct_option: 'Z' },
    { ...base, question_text: 'Q4?', correct_option: 'Option C' },
    { ...base, question_text: 'Q5?', answer: 'b' },
  ]);
  assert.deepEqual(
    r.questions.map((x) => x.correct_option),
    ['', '', '', 'C', 'B']
  );
  assert.equal(r.missingAnswers, 3);
});

test('JSON empty options stay empty and are counted', () => {
  const r = parseJsonQuestions([{ question_text: 'Q?', options: ['a', 'b'], correct_option: 'A' }]);
  assert.equal(r.questions[0].option_c, '');
  assert.equal(r.emptyOptions, 2);
  assert.ok(publishBlocker(r.questions[0]));
});

test('JSON import populates itemErrors per question for skipped, option, and answer issues', () => {
  const r = parseJsonQuestions([
    { question_text: '', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A' },
    { question_text: 'Valid Q', option_a: '1', option_b: '2', option_c: '3', option_d: '4', correct_option: 'B' },
    { question_text: 'Broken Q', options: ['Option A', '2', '', '4'], correct_option: 'Z' },
  ]);
  assert.equal(r.skipped, 1);
  assert.equal(r.itemErrors.length, 2);
  assert.equal(r.itemErrors[0].itemNumber, 1);
  assert.equal(r.itemErrors[0].skipped, true);
  assert.equal(r.itemErrors[1].itemNumber, 3);
  assert.equal(r.itemErrors[1].skipped, false);
  assert.ok(r.itemErrors[1].errors.some((e) => /placeholder/i.test(e)));
  assert.ok(r.itemErrors[1].errors.some((e) => /missing/i.test(e)));
  assert.ok(r.itemErrors[1].errors.some((e) => /answer/i.test(e)));
});

