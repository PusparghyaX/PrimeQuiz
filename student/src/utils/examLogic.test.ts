import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelegramBatchLink,
  buildTelegramDirectLink,
  computeExamSummaryCounts,
  computeRemainingSecondsFromDeadline,
  formatClock,
  formatDurationVerbose,
  formatRankPublishTime,
  getExamAvailabilityState,
  getOptionDiagramUrl,
  getQuestionPaletteStatus,
  isRankPending,
  parseDirectLinkTarget,
  resolveInitialRemainingSeconds,
  resolveMediaUrl,
  resolveSelectedBatchId,
  shouldRefetchFeeds,
  scoreAttempt,
  shouldBlockWithTelegramGate,
  validateCandidateIdentity,
} from './examLogic.ts';
import { containsMathDelimiters, tokenizeMath } from './mathTokens.ts';
import type { ExamQuestion } from '../types.ts';

test('parseDirectLinkTarget resolves exam and batch deep links across Telegram, paths, and query params', () => {
  const fromStart = parseDirectLinkTarget({
    startParam: 'exam_phy-optics-01',
    pathname: '/exam/ignored-code',
    search: '?exam=also-ignored',
  });
  assert.equal(fromStart.examCode, 'phy-optics-01');
  assert.equal(fromStart.batchCode, null);
  assert.equal(fromStart.forceTelegramGate, false);

  const fromBatchStart = parseDirectLinkTarget({
    startParam: 'batch_blpu9p',
    pathname: '/',
    search: '',
  });
  assert.equal(fromBatchStart.batchCode, 'BLPU9P');
  assert.equal(fromBatchStart.examCode, null);

  const fromBatchPath = parseDirectLinkTarget({
    startParam: null,
    pathname: '/batch/phy12a/',
    search: '',
  });
  assert.equal(fromBatchPath.batchCode, 'PHY12A');
  assert.equal(fromBatchPath.examCode, null);

  const fromPath = parseDirectLinkTarget({
    startParam: '',
    pathname: '/exam/Chem-Org-02/',
    search: '?enforce_tg=1',
  });
  assert.equal(fromPath.examCode, 'chem-org-02');
  assert.equal(fromPath.forceTelegramGate, true);

  const fromQuery = parseDirectLinkTarget({
    startParam: null,
    pathname: '/',
    search: '?exam=math-calc-03&a=att_99',
  });
  assert.equal(fromQuery.examCode, 'math-calc-03');
  assert.equal(fromQuery.attemptId, 'att_99');

  const fromBatchQuery = parseDirectLinkTarget({
    startParam: null,
    pathname: '/',
    search: '?batch=jee26',
  });
  assert.equal(fromBatchQuery.batchCode, 'JEE26');

  const none = parseDirectLinkTarget({
    startParam: null,
    pathname: '/',
    search: '',
  });
  assert.equal(none.examCode, null);
  assert.equal(none.batchCode, null);
  assert.equal(none.attemptId, null);
});

test('getExamAvailabilityState transitions scheduled -> live -> practice open / closed accurately', () => {
  const now = 1_700_000_000_000;

  // Before start -> locked upcoming
  const upcoming = getExamAvailabilityState(
    {
      status: 'upcoming',
      starts_at: now + 600_000,
      ends_at: now + 3_600_000,
      allow_practice_after_close: true,
    },
    now
  );
  assert.equal(upcoming.status, 'upcoming');
  assert.equal(upcoming.canStart, false);
  assert.equal(upcoming.startMode, null);

  // Inside scheduled window -> live ranked
  const live = getExamAvailabilityState(
    {
      status: 'upcoming',
      starts_at: now - 60_000,
      ends_at: now + 600_000,
      allow_practice_after_close: true,
    },
    now
  );
  assert.equal(live.status, 'live');
  assert.equal(live.canStart, true);
  assert.equal(live.startMode, 'ranked');

  // After window close with practice enabled -> practice open
  const practice = getExamAvailabilityState(
    {
      status: 'live',
      starts_at: now - 3_600_000,
      ends_at: now - 10_000,
      allow_practice_after_close: true,
    },
    now
  );
  assert.equal(practice.status, 'ended');
  assert.equal(practice.canStart, true);
  assert.equal(practice.startMode, 'practice');

  // After window close with practice disabled -> closed
  const closed = getExamAvailabilityState(
    {
      status: 'ended',
      starts_at: now - 3_600_000,
      ends_at: now - 10_000,
      allow_practice_after_close: false,
    },
    now
  );
  assert.equal(closed.status, 'ended');
  assert.equal(closed.canStart, false);
  assert.equal(closed.startMode, null);
});

test('resolveMediaUrl prefixes relative Worker media paths across origins and preserves absolute/data URLs', () => {
  assert.equal(
    resolveMediaUrl('/api/media/diagrams/abc.webp', 'https://primequiz-api.workers.dev/'),
    'https://primequiz-api.workers.dev/api/media/diagrams/abc.webp'
  );
  assert.equal(
    resolveMediaUrl('https://cdn.example.com/a.png', 'https://primequiz-api.workers.dev'),
    null
  );
  assert.equal(
    resolveMediaUrl('data:image/svg+xml;utf8,<svg/>', 'https://primequiz-api.workers.dev'),
    'data:image/svg+xml;utf8,<svg/>'
  );
  assert.equal(resolveMediaUrl(null, 'https://primequiz-api.workers.dev'), null);
});

test('computeRemainingSecondsFromDeadline respects hard cutoff and server clock offset', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeRemainingSecondsFromDeadline(now + 120_000, 0, now), 120);
  // If server clock is 10s ahead of local clock, only 110s remain
  assert.equal(computeRemainingSecondsFromDeadline(now + 120_000, 10_000, now), 110);
  // Clamps to 0 after deadline
  assert.equal(computeRemainingSecondsFromDeadline(now - 5_000, 0, now), 0);
});

test('shouldBlockWithTelegramGate strictly locks Telegram-mode exams outside Telegram', () => {
  assert.equal(
    shouldBlockWithTelegramGate({
      deliveryMode: 'telegram',
      hasTelegramInitData: false,
      forceTelegramGate: false,
    }),
    true
  );
  assert.equal(
    shouldBlockWithTelegramGate({
      deliveryMode: 'website',
      hasTelegramInitData: false,
      forceTelegramGate: false,
    }),
    false
  );
  assert.equal(
    shouldBlockWithTelegramGate({
      deliveryMode: 'telegram',
      hasTelegramInitData: true,
      forceTelegramGate: true,
    }),
    false
  );
});

test('buildTelegramDirectLink and buildTelegramBatchLink format BotFather deep links cleanly', () => {
  assert.equal(
    buildTelegramDirectLink('PHY101', '@PrimeQuiz_Bot', '/app/'),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101'
  );
  assert.equal(
    buildTelegramBatchLink('blpu9p', '@PrimeQuiz_Bot', '/app/'),
    'https://t.me/PrimeQuiz_Bot/app?startapp=batch_BLPU9P'
  );
});

test('scoreAttempt calculates positive, negative, skipped, percentage, and accuracy', () => {
  const questions: ExamQuestion[] = [
    {
      id: 'q1',
      index: 0,
      subject_topic: 'Optics',
      question_text: 'Q1',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_option: 'B',
    },
    {
      id: 'q2',
      index: 1,
      subject_topic: 'Optics',
      question_text: 'Q2',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_option: 'C',
    },
    {
      id: 'q3',
      index: 2,
      subject_topic: 'Circuits',
      question_text: 'Q3',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_option: 'A',
    },
    {
      id: 'q4',
      index: 3,
      subject_topic: 'Circuits',
      question_text: 'Q4',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_option: 'D',
    },
  ];
  const result = scoreAttempt(
    questions,
    { q1: 'B', q2: 'A', q3: 'A' },
    { marks_per_question: 4, negative_marks: 1 }
  );
  assert.equal(result.score, 7);
  assert.equal(result.maxScore, 16);
  assert.equal(result.correctCount, 2);
  assert.equal(result.incorrectCount, 1);
  assert.equal(result.unansweredCount, 1);
  assert.equal(result.percentage, 43.8);
  assert.equal(result.accuracy, 66.7);
});

test('palette statuses, summary counts, option diagrams, and time formatting', () => {
  assert.equal(
    getQuestionPaletteStatus({
      selectedOption: 'A',
      isMarked: true,
      isVisited: true,
      isCurrent: false,
    }),
    'answered-marked'
  );
  const counts = computeExamSummaryCounts(
    [{ id: '1' }, { id: '2' }, { id: '3' }],
    { '1': 'A', '2': 'C' },
    ['2', '3']
  );
  assert.deepEqual(counts, {
    total: 3,
    answered: 2,
    marked: 2,
    answeredAndMarked: 1,
    unanswered: 1,
  });
  const sampleQuestion: ExamQuestion = {
    id: 'q1',
    index: 0,
    subject_topic: 'Test',
    question_text: 'Pick diagram',
    options: { A: 'Opt A', B: 'Opt B', C: 'Opt C', D: 'Opt D' },
    option_b_diagram_url: 'data:image/svg+xml;utf8,<svg></svg>',
  };
  assert.equal(getOptionDiagramUrl(sampleQuestion, 'B'), 'data:image/svg+xml;utf8,<svg></svg>');
  assert.equal(formatClock(125), '02:05');
  assert.equal(formatDurationVerbose(95), '1m 35s');
});

test('validateCandidateIdentity checks name and optional/required roll number', () => {
  const invalidBoth = validateCandidateIdentity({
    name: 'A',
    rollNumber: '',
    requireRoll: true,
    isTelegramAuthenticated: false,
  });
  assert.equal(invalidBoth.valid, false);
  const telegramAuto = validateCandidateIdentity({
    name: '',
    rollNumber: '',
    requireRoll: true,
    isTelegramAuthenticated: true,
  });
  assert.equal(telegramAuto.valid, true);
});


test('parseDirectLinkTarget resolves bot tab deep links', () => {
  assert.equal(
    parseDirectLinkTarget({ startParam: null, pathname: '/', search: '?tab=exams' }).tab,
    'exams'
  );
  assert.equal(
    parseDirectLinkTarget({ startParam: null, pathname: '/', search: '?tab=results' }).tab,
    'results'
  );
  assert.equal(
    parseDirectLinkTarget({ startParam: null, pathname: '/', search: '?tab=leaderboard' }).tab,
    'leaderboard'
  );
  assert.equal(
    parseDirectLinkTarget({ startParam: 'tab_results', pathname: '/', search: '' }).tab,
    'results'
  );
  assert.equal(
    parseDirectLinkTarget({ startParam: null, pathname: '/', search: '?tab=bogus' }).tab,
    null
  );
  // Exam links still win over tab params
  const exam = parseDirectLinkTarget({
    startParam: null,
    pathname: '/',
    search: '?tab=exams&exam=phy-01',
  });
  assert.equal(exam.examCode, 'phy-01');
  assert.equal(exam.tab, null);
});

test('isRankPending: only unpublished ranked ranks are pending', () => {
  assert.equal(isRankPending({ rankPublished: false, isPractice: false }), true);
  assert.equal(isRankPending({ rankPublished: true, isPractice: false }), false);
  assert.equal(isRankPending({ rankPublished: undefined, isPractice: false }), false);
  assert.equal(isRankPending({ rankPublished: false, isPractice: true }), false);
  // 2026-12-13T13:00:00Z = 6:30 pm IST
  assert.match(formatRankPublishTime(Date.UTC(2026, 11, 13, 13, 0)), /6:30 pm IST/);
  assert.equal(formatRankPublishTime(null), '');
});

test('shouldRefetchFeeds: stale/focus refetch, never during live attempt', () => {
  assert.equal(shouldRefetchFeeds({ lastLoadedAt: null, now: 1000, inLiveAttempt: false }), true);
  assert.equal(shouldRefetchFeeds({ lastLoadedAt: 1000, now: 2000, inLiveAttempt: false }), false);
  assert.equal(shouldRefetchFeeds({ lastLoadedAt: 1000, now: 31000, inLiveAttempt: false }), true);
  assert.equal(shouldRefetchFeeds({ lastLoadedAt: null, now: 1000, inLiveAttempt: true }), false);
});

test('resolveSelectedBatchId: stale batch filter clears instead of hiding exams', () => {
  assert.equal(resolveSelectedBatchId('', ['a']), '');
  assert.equal(resolveSelectedBatchId('a', ['a', 'b']), 'a');
  assert.equal(resolveSelectedBatchId('gone', ['a', 'b']), '');
  assert.equal(resolveSelectedBatchId('a', []), '');
});

test('resolveInitialRemainingSeconds prevents 0s auto-submit on resumed practice attempts without localStorage', () => {
  // Practice resumed after expiresAt without localStorage -> falls back to full duration
  assert.equal(
    resolveInitialRemainingSeconds({
      isPractice: true,
      restoredRemainingSeconds: null,
      deadlineSeconds: 0,
      durationSeconds: 1800,
    }),
    1800
  );
  // Practice resumed with saved remaining seconds -> preserves saved timer
  assert.equal(
    resolveInitialRemainingSeconds({
      isPractice: true,
      restoredRemainingSeconds: 742,
      deadlineSeconds: 0,
      durationSeconds: 1800,
    }),
    742
  );
  // Ranked exam strictly obeys server deadline even when 0
  assert.equal(
    resolveInitialRemainingSeconds({
      isPractice: false,
      restoredRemainingSeconds: 500,
      deadlineSeconds: 0,
      durationSeconds: 1800,
    }),
    0
  );
});

test('tokenizeMath parses inline, display, bracket, and paren LaTeX delimiters safely', () => {
  assert.equal(containsMathDelimiters('Plain text without math'), false);
  assert.equal(containsMathDelimiters('Area is $A = \\pi r^2$'), true);
  assert.equal(containsMathDelimiters('Force \\(F = ma\\)'), true);

  assert.deepEqual(tokenizeMath('Find $\\frac{1}{2}mv^2$ and $$E = mc^2$$!'), [
    { type: 'text', value: 'Find ' },
    { type: 'math', value: '\\frac{1}{2}mv^2', display: false },
    { type: 'text', value: ' and ' },
    { type: 'math', value: 'E = mc^2', display: true },
    { type: 'text', value: '!' },
  ]);

  assert.deepEqual(tokenizeMath('Use \\(x^2\\) or \\[\\int_0^1 x\\,dx\\]'), [
    { type: 'text', value: 'Use ' },
    { type: 'math', value: 'x^2', display: false },
    { type: 'text', value: ' or ' },
    { type: 'math', value: '\\int_0^1 x\\,dx', display: true },
  ]);
});

test('getExamAvailabilityState ends no-ends_at exam after duration from created_at', () => {
  const created = 1_700_000_000_000;
  const exam = {
    status: 'live' as const,
    starts_at: null,
    ends_at: null,
    created_at: created,
    duration_minutes: 30,
    allow_practice_after_close: true,
  };
  assert.equal(getExamAvailabilityState(exam, created + 29 * 60_000).status, 'live');
  const ended = getExamAvailabilityState(exam, created + 30 * 60_000);
  assert.equal(ended.status, 'ended');
  assert.equal(ended.startMode, 'practice');
});
