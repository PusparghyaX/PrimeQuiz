import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canSafelyRecoverDraft,
  clearExamWizardDraft,
  loadExamWizardDraft,
  saveExamWizardDraft,
} from './examDraft.ts';
import {
  bulkDeleteQuestions,
  bulkMoveQuestions,
  bulkUpdateQuestionMarks,
  duplicateQuestionInList,
  loadExamsFilter,
  saveExamsFilter,
} from './questionEditor.ts';
import type { Question } from '../types.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeQ(id: string, text: string, order: number): Question {
  return {
    id,
    order_index: order,
    question_text: text,
    option_a: 'A',
    option_b: 'B',
    option_c: 'C',
    option_d: 'D',
    correct_option: 'A',
  };
}

test('examDraft isolates drafts by teacher account and exam id', () => {
  const store = memoryStorage();
  saveExamWizardDraft('teacher-a', { editId: null, baseUpdatedAt: null, step: 1, form: { title: 'New A' }, questions: [makeQ('1', 'Q1', 1)] }, store);
  saveExamWizardDraft('teacher-a', { editId: 'exam-1', baseUpdatedAt: 1000, step: 2, form: { title: 'Edit A1' }, questions: [makeQ('2', 'Q2', 1)] }, store);
  saveExamWizardDraft('teacher-b', { editId: 'exam-1', baseUpdatedAt: 1000, step: 0, form: { title: 'Edit B1' }, questions: [] }, store);

  assert.equal(loadExamWizardDraft<{ title: string }>('teacher-a', null, undefined, store)?.form.title, 'New A');
  assert.equal(loadExamWizardDraft<{ title: string }>('teacher-a', 'exam-1', undefined, store)?.form.title, 'Edit A1');
  assert.equal(loadExamWizardDraft<{ title: string }>('teacher-b', 'exam-1', undefined, store)?.form.title, 'Edit B1');
  assert.equal(loadExamWizardDraft<{ title: string }>('teacher-b', null, undefined, store), null);

  clearExamWizardDraft('teacher-a', 'exam-1', store);
  assert.equal(loadExamWizardDraft<{ title: string }>('teacher-a', 'exam-1', undefined, store), null);
  assert.equal(loadExamWizardDraft<{ title: string }>('teacher-a', null, undefined, store)?.form.title, 'New A');
});

test('canSafelyRecoverDraft refuses stale drafts when server revision is newer', () => {
  assert.equal(canSafelyRecoverDraft({ editId: null, baseUpdatedAt: null }, 9999), true);
  assert.equal(canSafelyRecoverDraft({ editId: 'e1', baseUpdatedAt: 1000 }, 1000), true);
  assert.equal(canSafelyRecoverDraft({ editId: 'e1', baseUpdatedAt: 1000 }, 1001), false);
  assert.equal(canSafelyRecoverDraft({ editId: 'e1', baseUpdatedAt: null }, 1000), false);
});

test('exams filter persists per teacher and ignores invalid values', () => {
  const store = memoryStorage();
  saveExamsFilter('t1', { search: 'physics', statusFilter: 'draft', viewMode: 'grid' }, store);
  assert.deepEqual(loadExamsFilter('t1', store), {
    search: 'physics',
    statusFilter: 'draft',
    viewMode: 'grid',
  });
  assert.deepEqual(loadExamsFilter('t2', store), {
    search: '',
    statusFilter: 'all',
    viewMode: 'table',
  });
});

test('duplicateQuestionInList inserts a cloned copy right after the source', () => {
  const list = [makeQ('q1', 'First', 1), makeQ('q2', 'Second', 2)];
  const { questions, insertedId } = duplicateQuestionInList(list, 'q1', 'q1-copy');
  assert.equal(insertedId, 'q1-copy');
  assert.deepEqual(
    questions.map((q) => [q.id, q.order_index, q.question_text]),
    [
      ['q1', 1, 'First'],
      ['q1-copy', 2, 'First'],
      ['q2', 3, 'Second'],
    ]
  );
});

test('bulk question delete, move, and marks update behave deterministically', () => {
  const base = [makeQ('a', 'A', 1), makeQ('b', 'B', 2), makeQ('c', 'C', 3), makeQ('d', 'D', 4)];

  const movedUp = bulkMoveQuestions(base, new Set(['c']), 'up');
  assert.deepEqual(movedUp.map((q) => q.id), ['a', 'c', 'b', 'd']);

  const movedTop = bulkMoveQuestions(base, new Set(['b', 'd']), 'top');
  assert.deepEqual(movedTop.map((q) => q.id), ['b', 'd', 'a', 'c']);

  const movedBottom = bulkMoveQuestions(base, new Set(['a', 'c']), 'bottom');
  assert.deepEqual(movedBottom.map((q) => q.id), ['b', 'd', 'a', 'c']);

  const marked = bulkUpdateQuestionMarks(base, new Set(['b', 'd']), {
    marks_override: 4,
    negative_override: 1,
  });
  assert.equal(marked[0].marks_override, undefined);
  assert.equal(marked[1].marks_override, 4);
  assert.equal(marked[1].negative_override, 1);

  const deleted = bulkDeleteQuestions(base, new Set(['b', 'c']));
  assert.deepEqual(deleted.map((q) => [q.id, q.order_index]), [
    ['a', 1],
    ['d', 2],
  ]);
});
