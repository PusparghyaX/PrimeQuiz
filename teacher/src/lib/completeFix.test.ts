import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findOcrMissingAnswerIndices,
  formatMissingAnswerError,
  isJsonImportDirty,
  isQuestionDraftDirty,
  isQuestionEditingLocked,
  resolveExamSaveExpectedUpdatedAt,
  shouldApplyDiagramUpload,
  shouldSendQuestionsUpdate,
} from './questionEditor.ts';
import {
  buildLeaderboardCopyText,
  buildResultsCsvRows,
  formatCsvRank,
  formatDisplayRank,
} from './resultsFormat.ts';
import { getStudentAppUrlConfigStatus } from './share.ts';
import { formatDateTime } from './time.ts';
import type { AttemptSummary, Question } from '../types.ts';

function makeQuestion(overrides: Partial<Question> = {}): Question {
  return {
    id: 'q-1',
    question_text: 'What is 2 + 2?',
    question_diagram_url: null,
    option_a: '3',
    option_a_diagram_url: null,
    option_b: '4',
    option_b_diagram_url: null,
    option_c: '5',
    option_c_diagram_url: null,
    option_d: '6',
    option_d_diagram_url: null,
    correct_option: 'B',
    explanation: '',
    ...overrides,
  };
}

function makeAttempt(overrides: Partial<AttemptSummary> = {}): AttemptSummary {
  return {
    id: 'att-1',
    exam_id: 'ex-1',
    exam_title: 'Physics Mock',
    exam_code: 'PHY101',
    student_type: 'website',
    student_name: 'Riya Sen',
    student_roll: '12',
    student_username: '',
    status: 'submitted',
    attempt_mode: 'ranked',
    score: 16,
    max_score: 20,
    percentage: 80,
    rank: 1,
    correct_count: 4,
    wrong_count: 0,
    skipped_count: 1,
    started_at: 1_750_000_000_000,
    submitted_at: 1_750_000_600_000,
    time_taken_seconds: 600,
    ...overrides,
  };
}

test('Issue 5: stale diagram upload session or switched question is discarded', () => {
  assert.equal(
    shouldApplyDiagramUpload({
      capturedSession: 4,
      currentSession: 4,
      capturedQuestionId: 'q-1',
      currentQuestionId: 'q-1',
    }),
    true
  );
  // Teacher switched to another question before upload finished
  assert.equal(
    shouldApplyDiagramUpload({
      capturedSession: 4,
      currentSession: 5,
      capturedQuestionId: 'q-1',
      currentQuestionId: 'q-2',
    }),
    false
  );
  // Teacher closed editor before upload finished
  assert.equal(
    shouldApplyDiagramUpload({
      capturedSession: 4,
      currentSession: 5,
      capturedQuestionId: 'q-1',
      currentQuestionId: null,
    }),
    false
  );
});

test('Issue 9: edit lock prevents sending PUT /questions when exam has submissions', () => {
  assert.equal(
    shouldSendQuestionsUpdate({
      isNewExam: true,
      hasSubmissions: false,
      questionsChanged: false,
    }),
    true
  );
  assert.equal(
    shouldSendQuestionsUpdate({
      isNewExam: false,
      hasSubmissions: true,
      questionsChanged: true,
    }),
    false
  );
  assert.equal(
    shouldSendQuestionsUpdate({
      isNewExam: false,
      hasSubmissions: false,
      questionsChanged: true,
    }),
    true
  );
  assert.equal(
    shouldSendQuestionsUpdate({
      isNewExam: false,
      hasSubmissions: false,
      questionsChanged: false,
    }),
    false
  );
});

test('Issue 11: rank display, copy text, and CSV never fabricate positional ranks or rank practice attempts', () => {
  const rankedWithRank = makeAttempt({ id: 'a1', rank: 2, student_name: 'Asha' });
  const rankedNullRank = makeAttempt({ id: 'a2', rank: null, student_name: 'Bikram' });
  const practiceRow = makeAttempt({
    id: 'a3',
    attempt_mode: 'practice',
    rank: 1,
    student_name: 'Chitra',
  });

  assert.equal(formatDisplayRank(rankedWithRank), '#2');
  assert.equal(formatDisplayRank(rankedNullRank), '-');
  assert.equal(formatDisplayRank(practiceRow), '-');

  assert.equal(formatCsvRank(rankedWithRank), 2);
  assert.equal(formatCsvRank(rankedNullRank), '');
  assert.equal(formatCsvRank(practiceRow), '');

  const copied = buildLeaderboardCopyText('Physics Mock', 'all', [rankedNullRank, rankedWithRank]);
  assert.ok(copied.includes('- · Bikram'), 'null rank must render as dash, not #1');
  assert.ok(!copied.includes('#1 · Bikram'), 'must never fabricate #1');

  const csvRows = buildResultsCsvRows([rankedNullRank, practiceRow]);
  assert.equal(csvRows[1][0], '');
  assert.equal(csvRows[2][0], '');
  assert.equal(csvRows[2][1], 'Practice');
});

test('Issue 16: getStudentAppUrlConfigStatus flags unconfigured custom/preview domains', () => {
  const custom = getStudentAppUrlConfigStatus({
    fallbackOrigin: 'https://portal.myschool.edu',
    configuredOverride: '',
    serverStudentUrl: 'https://primequiz-student.pages.dev',
    serverStudentUrlConfigured: false,
  });
  assert.equal(custom.isMisconfigured, true);
  assert.ok(custom.reason && custom.reason.includes('VITE_STUDENT_APP_URL'));

  const serverConfigured = getStudentAppUrlConfigStatus({
    fallbackOrigin: 'https://portal.myschool.edu',
    configuredOverride: '',
    serverStudentUrl: 'https://exams.myschool.edu',
    serverStudentUrlConfigured: true,
  });
  assert.equal(serverConfigured.isMisconfigured, false);
  assert.equal(serverConfigured.origin, 'https://exams.myschool.edu');

  const officialPages = getStudentAppUrlConfigStatus({
    fallbackOrigin: 'https://abc123.primequiz-teacher.pages.dev',
    configuredOverride: '',
  });
  assert.equal(officialPages.isMisconfigured, false);
  assert.equal(officialPages.origin, 'https://primequiz-student.pages.dev');

  const localDev = getStudentAppUrlConfigStatus({
    fallbackOrigin: 'http://localhost:3000',
    configuredOverride: '',
  });
  assert.equal(localDev.isMisconfigured, false);
});

test('Issue 17: findOcrMissingAnswerIndices catches null/invalid OCR answers and names exact question numbers', () => {
  const missing = findOcrMissingAnswerIndices([
    { correct_option: 'A' },
    { correct_option: null },
    { correct_option: 'E' },
    { correct_option: 'D' },
    { correct_option: '' },
  ]);
  assert.deepEqual(missing, [2, 3, 5]);
  const msg = formatMissingAnswerError(missing);
  assert.ok(msg.includes('Q2, Q3, Q5'));
});

test('Issue 20: isQuestionDraftDirty detects option C, explanation, diagram, and override edits', () => {
  const initial = makeQuestion({
    question_text: '',
    option_a: '',
    option_b: '',
    option_c: '',
    option_d: '',
    explanation: '',
  });
  assert.equal(isQuestionDraftDirty(initial, { ...initial }), false);
  assert.equal(isQuestionDraftDirty(initial, { ...initial, option_c: 'Only C typed' }), true);
  assert.equal(
    isQuestionDraftDirty(initial, { ...initial, explanation: 'Added explanation' }),
    true
  );
  assert.equal(
    isQuestionDraftDirty(initial, {
      ...initial,
      option_d_diagram_url: '/api/media/opt-d.webp',
    }),
    true
  );
  assert.equal(
    isQuestionDraftDirty(initial, { ...initial, marks_override: 5 }),
    true
  );
});

test('Issue 23: formatDateTime respects configured timezone and defaults to Asia/Kolkata', () => {
  const sampleTs = Date.UTC(2026, 5, 15, 12, 0, 0);
  const ist = formatDateTime(sampleTs, 'Asia/Kolkata');
  const ny = formatDateTime(sampleTs, 'America/New_York');
  assert.notEqual(ist, ny);
  assert.ok(/05:30 PM/.test(ist), `Expected 05:30 PM, got: ${ist}`);
  assert.ok(!ist.includes('IST'), `No IST label expected, got: ${ist}`);
  assert.ok(/08:00 AM/.test(ny), `Expected 08:00 AM, got: ${ny}`);
});

test('active attempts lock question editing like submissions do', () => {
  assert.equal(isQuestionEditingLocked({}), false);
  assert.equal(
    isQuestionEditingLocked({ attempt_count: 0, practice_count: 0, active_attempt_count: 0 }),
    false
  );
  // The audit case: only an in-progress attempt, nothing submitted yet.
  assert.equal(
    isQuestionEditingLocked({ attempt_count: 0, practice_count: 0, active_attempt_count: 1 }),
    true
  );
  assert.equal(isQuestionEditingLocked({ attempt_count: 2 }), true);
  assert.equal(isQuestionEditingLocked({ practice_count: 1 }), true);
  assert.equal(
    isQuestionEditingLocked({ attempt_count: null, active_attempt_count: undefined }),
    false
  );
});

test('pasted JSON counts as unsaved work until imported or cleared', () => {
  assert.equal(isJsonImportDirty(''), false);
  assert.equal(isJsonImportDirty('   \n  '), false);
  assert.equal(isJsonImportDirty('[{"question_text":"2+2?"}]'), true);
  assert.equal(isJsonImportDirty('not even json yet'), true);
});

test('exam save: questions save version is used for details save, no self conflict', () => {
  assert.equal(resolveExamSaveExpectedUpdatedAt(1000, 2000), 2000);
  assert.equal(resolveExamSaveExpectedUpdatedAt(1000, undefined), 1000);
  assert.equal(resolveExamSaveExpectedUpdatedAt(null, null), undefined);
});
