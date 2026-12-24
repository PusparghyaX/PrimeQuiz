import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExamShareLink,
  buildExamShareText,
  buildTelegramBatchLink,
  buildTelegramDirectLink,
  computeExamSummaryCounts,
  computeTopicWeakAreas,
  computeSavedAttemptRemainingSeconds,
  computeRemainingSecondsFromDeadline,
  defaultRollNumber,
  formatSubmittedDateTime,
  formatWindowTimestamp,
  resolveDeliveryChannel,
  shouldBlockWithWebsiteGate,
  formatClock,
  formatDurationVerbose,
  findOwnLeaderboardRank,
  leaderboardInitials,
  formatRankPublishTime,
  getExamAvailabilityState,
  getOptionDiagramUrl,
  getQuestionPaletteStatus,
  isRankPending,
  mergeResumeAnswers,
  needsReviewRefetch,
  parseDirectLinkTarget,
  resolveInitialRemainingSeconds,
  resolveMediaUrl,
  resolveSelectedBatchId,
  resolveSubjectLabel,
  sanitizeAnswers,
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
  // Both allows either channel.
  assert.equal(
    shouldBlockWithTelegramGate({ deliveryMode: 'both', hasTelegramInitData: false }),
    false
  );
  assert.equal(
    shouldBlockWithWebsiteGate({ deliveryMode: 'both', hasTelegramInitData: true }),
    false
  );
  // Website only blocks Telegram, allows the website.
  assert.equal(
    shouldBlockWithWebsiteGate({ deliveryMode: 'website', hasTelegramInitData: true }),
    true
  );
  assert.equal(
    shouldBlockWithWebsiteGate({ deliveryMode: 'website', hasTelegramInitData: false }),
    false
  );
  assert.equal(
    resolveDeliveryChannel({ delivery_mode: 'telegram', delivery_channel: 'both' }),
    'both'
  );
  assert.equal(resolveDeliveryChannel({}), 'both');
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
  // 2026-12-13T13:00:00Z = 6:30 PM in Asia/Kolkata, no timezone label.
  assert.equal(formatRankPublishTime(Date.UTC(2026, 11, 13, 13, 0)), '13 Dec, 6:30 PM');
  assert.match(formatWindowTimestamp(Date.UTC(2026, 11, 16, 12, 0)), /PM$/);
  assert.doesNotMatch(formatWindowTimestamp(Date.UTC(2026, 11, 16, 12, 0)), /IST|\bpm\b/);
  assert.match(formatSubmittedDateTime(Date.UTC(2026, 11, 16, 12, 0), true), /PM$/);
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
  // Stale cached effective_status LIVE must not resurrect an ended exam.
  assert.equal(
    getExamAvailabilityState(
      { ...exam, effective_status: 'LIVE' as const },
      created + 31 * 60_000
    ).status,
    'ended'
  );
  const ended = getExamAvailabilityState(exam, created + 30 * 60_000);
  assert.equal(ended.status, 'ended');
  assert.equal(ended.startMode, 'practice');
});

test('mergeResumeAnswers hydrates server answers and never wipes either side', () => {
  // Fresh device / cleared snapshot: server answers show as-is.
  assert.deepEqual(
    mergeResumeAnswers({
      serverAnswers: { q1: 'A', q2: 'C' },
      localAnswers: {},
      serverSeq: 5,
      localSeq: 0,
      validQuestionIds: ['q1', 'q2', 'q3'],
    }),
    { q1: 'A', q2: 'C' }
  );
  // Unsynced local answers survive; server-only keys are kept too.
  assert.deepEqual(
    mergeResumeAnswers({
      serverAnswers: { q1: 'A' },
      localAnswers: { q2: 'B' },
      serverSeq: 5,
      localSeq: 5,
    }),
    { q1: 'A', q2: 'B' }
  );
  // Conflict: higher seq wins; tie goes to local (possible offline edit).
  assert.equal(
    mergeResumeAnswers({
      serverAnswers: { q1: 'A' },
      localAnswers: { q1: 'B' },
      serverSeq: 9,
      localSeq: 3,
    }).q1,
    'A'
  );
  assert.equal(
    mergeResumeAnswers({
      serverAnswers: { q1: 'A' },
      localAnswers: { q1: 'B' },
      serverSeq: 3,
      localSeq: 9,
    }).q1,
    'B'
  );
  assert.equal(
    mergeResumeAnswers({
      serverAnswers: { q1: 'A' },
      localAnswers: { q1: 'B' },
      serverSeq: 4,
      localSeq: 4,
    }).q1,
    'B'
  );
  // Invalid values / unknown questions are dropped.
  assert.deepEqual(
    sanitizeAnswers({ q1: 'A', q2: 'Z', q9: 'B', q3: 2 }, ['q1', 'q2', 'q3']),
    { q1: 'A' }
  );
  assert.deepEqual(mergeResumeAnswers({ serverAnswers: null, localAnswers: null }), {});
});

test('buildExamShareText includes both links for both, one link for single channel', () => {
  assert.equal(
    buildExamShareLink({
      deliveryMode: 'telegram',
      publicCode: 'PHY101',
      tgLink: 'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101',
      origin: 'https://primequiz-student.pages.dev',
    }),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101'
  );
  assert.equal(
    buildExamShareLink({
      deliveryMode: 'website',
      publicCode: 'PHY101',
      tgLink: 'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101',
      origin: 'https://primequiz-student.pages.dev/',
    }),
    'https://primequiz-student.pages.dev/exam/PHY101'
  );
  // Telegram without a tgLink still shares the Telegram link.
  assert.equal(
    buildExamShareLink({
      deliveryMode: 'telegram',
      publicCode: 'PHY101',
      tgLink: null,
      origin: 'https://example.com',
    }),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101'
  );
  assert.equal(
    buildExamShareText({
      deliveryMode: 'both',
      publicCode: 'PHY101',
      tgLink: 'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101',
      origin: 'https://primequiz-student.pages.dev',
    }),
    'Open in Telegram: https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101\nOpen in Browser: https://primequiz-student.pages.dev/exam/PHY101'
  );
});

test('defaultRollNumber defaults to Telegram ID, web falls back to saved roll', () => {
  assert.equal(defaultRollNumber({ telegramUserId: 987654321 }), '987654321');
  assert.equal(
    defaultRollNumber({ telegramUserId: 987654321, savedRollNumber: 'OLD' }),
    '987654321'
  );
  assert.equal(
    defaultRollNumber({
      telegramUserId: 987654321,
      savedAttemptRollNumber: 'ATTEMPT-ROLL',
    }),
    'ATTEMPT-ROLL'
  );
  assert.equal(defaultRollNumber({ savedRollNumber: 'WEB-ROLL' }), 'WEB-ROLL');
  assert.equal(defaultRollNumber({}), '');
});

test('computeSavedAttemptRemainingSeconds counts ranked down to deadline, practice stays saved', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    computeSavedAttemptRemainingSeconds(
      {
        isPractice: false,
        attemptMode: 'ranked',
        remainingSeconds: 1800,
        expiresAt: now + 600_000,
        windowEndsAt: now + 900_000,
      },
      now
    ),
    600
  );
  assert.equal(
    computeSavedAttemptRemainingSeconds(
      {
        isPractice: false,
        attemptMode: 'ranked',
        remainingSeconds: 1800,
        expiresAt: now - 5_000,
        windowEndsAt: null,
      },
      now
    ),
    0
  );
  assert.equal(
    computeSavedAttemptRemainingSeconds(
      {
        isPractice: true,
        attemptMode: 'practice',
        remainingSeconds: 1234,
        expiresAt: now - 5_000,
        windowEndsAt: null,
      },
      now
    ),
    1234
  );
  assert.equal(
    computeSavedAttemptRemainingSeconds(
      {
        isPractice: false,
        attemptMode: 'ranked',
        remainingSeconds: 777,
        expiresAt: undefined,
        windowEndsAt: null,
      },
      now
    ),
    777
  );
});

test('needsReviewRefetch only for stripped, non-hidden solutions', () => {
  assert.equal(needsReviewRefetch({ reviewItems: [], solutionsHidden: false }), true);
  assert.equal(needsReviewRefetch({ reviewItems: [], solutionsHidden: true }), false);
  assert.equal(
    needsReviewRefetch({
      reviewItems: [{} as never],
      solutionsHidden: false,
    }),
    false
  );
});

test('findOwnLeaderboardRank prefers payload entry, falls back to stored result', () => {
  const entries = [
    { rank: 1, score: 90, maxScore: 100, isCurrentUser: false },
    { rank: 7, score: 70, maxScore: 100, isCurrentUser: true },
  ];
  assert.deepEqual(findOwnLeaderboardRank(entries, [], 'PHY101'), {
    rank: 7,
    score: 70,
    maxScore: 100,
    totalParticipants: null,
    inLeaderboard: true,
  });
  const results = [
    {
      examCode: 'phy101',
      rank: 63,
      score: 40,
      maxScore: 100,
      totalParticipants: 120,
      isPractice: false,
      submittedAt: 2000,
    },
    {
      examCode: 'PHY101',
      rank: 1,
      score: 99,
      maxScore: 100,
      totalParticipants: 120,
      isPractice: true,
      submittedAt: 3000,
    },
  ];
  assert.deepEqual(findOwnLeaderboardRank(entries.slice(0, 1), results, 'PHY101'), {
    rank: 63,
    score: 40,
    maxScore: 100,
    totalParticipants: 120,
    inLeaderboard: false,
  });
  assert.equal(findOwnLeaderboardRank([], [], 'PHY101'), null);
  assert.equal(
    findOwnLeaderboardRank([], [{ ...results[0], rank: null }], 'PHY101'),
    null
  );
});

test('tokenizeMath keeps currency amounts as text, real math still parses', () => {
  assert.deepEqual(tokenizeMath('It costs $5 and $10 total.'), [
    { type: 'text', value: 'It costs $5 and $10 total.' },
  ]);
  assert.deepEqual(tokenizeMath('Fees are $5, $10, and $15.'), [
    { type: 'text', value: 'Fees are $5, $10, and $15.' },
  ]);
  assert.deepEqual(tokenizeMath('Price $5 and formula $x^2$ here'), [
    { type: 'text', value: 'Price $5 and formula ' },
    { type: 'math', value: 'x^2', display: false },
    { type: 'text', value: ' here' },
  ]);
  assert.deepEqual(tokenizeMath('Solve $2x + 3y = 7$ now'), [
    { type: 'text', value: 'Solve ' },
    { type: 'math', value: '2x + 3y = 7', display: false },
    { type: 'text', value: ' now' },
  ]);
  assert.deepEqual(tokenizeMath('Value is $5 + 3$ units'), [
    { type: 'text', value: 'Value is ' },
    { type: 'math', value: '5 + 3', display: false },
    { type: 'text', value: ' units' },
  ]);
});

test('resolveSubjectLabel prefers subject, then topic, then batch name', () => {
  assert.equal(resolveSubjectLabel(' Physics ', 'Optics', 'Class 12'), 'Physics');
  assert.equal(resolveSubjectLabel(null, ' Optics ', 'Class 12'), 'Optics');
  assert.equal(resolveSubjectLabel(undefined, '  ', ' Class 12 '), 'Class 12');
  // No label from the server: generic fallback, never the exam title.
  assert.equal(resolveSubjectLabel(null, undefined, ''), 'Assessment');
  assert.equal(resolveSubjectLabel(), 'Assessment');
});

test('computeTopicWeakAreas groups topics, flags weak areas, sorts weakest first, and skips empty topics', () => {
  const stats = computeTopicWeakAreas([
    { question: { subject_topic: 'Optics' }, isCorrect: true, isUnanswered: false },
    { question: { subject_topic: 'optics' }, isCorrect: true, isUnanswered: false },
    { question: { subject_topic: 'Thermodynamics' }, isCorrect: false, isUnanswered: false },
    { question: { subject_topic: 'Thermodynamics' }, isCorrect: true, isUnanswered: false },
    { question: { subject_topic: 'Kinematics' }, isCorrect: false, isUnanswered: true },
    { question: { subject_topic: '  ' }, isCorrect: false, isUnanswered: false },
    { question: { subject_topic: null }, isCorrect: true, isUnanswered: false },
  ]);
  assert.equal(stats.length, 3);
  assert.deepEqual(stats[0], {
    topic: 'Kinematics',
    total: 1,
    correct: 0,
    wrong: 0,
    skipped: 1,
    accuracyPct: 0,
    isWeak: true,
  });
  assert.deepEqual(stats[1], {
    topic: 'Thermodynamics',
    total: 2,
    correct: 1,
    wrong: 1,
    skipped: 0,
    accuracyPct: 50,
    isWeak: true,
  });
  assert.deepEqual(stats[2], {
    topic: 'Optics',
    total: 2,
    correct: 2,
    wrong: 0,
    skipped: 0,
    accuracyPct: 100,
    isWeak: false,
  });
});

test('leaderboardInitials ignores emoji and symbols in display names', () => {
  assert.equal(leaderboardInitials('Anima Pramanik'), 'AP');
  assert.equal(leaderboardInitials('Samrat Das \u{1F970}\u{1F970}'), 'SD');
  assert.equal(leaderboardInitials('My Name is...."Sumana"'), 'MN');
  assert.equal(leaderboardInitials('\u{1F970} Samrat'), 'S');
  assert.equal(leaderboardInitials(''), '?');
});
