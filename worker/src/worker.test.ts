import assert from 'node:assert/strict';
import test from 'node:test';
import { resetRateLimits } from './auth/rateLimit.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import workerApp from './index.ts';
import { normalizeOcrCorrectOption, normalizeParsedQuestions } from './routes/ocr.ts';
import type { WorkerEnv } from './types.ts';

test('OCR answer & bounding box normalization handles letters, indices, and +3% padding', () => {
  assert.equal(normalizeOcrCorrectOption('B'), 'B');
  assert.equal(normalizeOcrCorrectOption(0), 'A');
  assert.equal(normalizeOcrCorrectOption(2), 'C');
  assert.equal(normalizeOcrCorrectOption('4'), 'D');

  const parsed = normalizeParsedQuestions({
    questions: [
      {
        question_text: 'Find acceleration $a$',
        option_a: '$2\\,m/s^2$',
        option_b: '$5\\,m/s^2$',
        option_c: '$8\\,m/s^2$',
        option_d: '$10\\,m/s^2$',
        correct_option: 'B',
        diagrams: [{ box_2d: [100, 200, 300, 400], target: 'question' }],
      },
      {
        question: 'Legacy shape with image_bbox',
        options: ['Opt 1', 'Opt 2', 'Opt 3', 'Opt 4'],
        answer: 2,
        image_bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      },
    ],
  });

  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0].diagrams[0].box_2d, [70, 170, 330, 430]);
  assert.equal(parsed[1].correct_option, 'C');
  assert.deepEqual(parsed[1].diagrams[0].box_2d, [170, 70, 630, 430]);
});

test('Worker enforces real teacher auth, multi-teacher isolation, dual-mode exam delivery, and R2 media', async () => {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN: '123456:TEST_TOKEN',
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
  };

  // 1. Register Teacher A and Teacher B using real /api/auth/register
  const regARes = await workerApp.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Prof. Pusparghya Roy',
        email: 'pusparghya@primequiz.edu',
        password: 'strong-password-123',
        institute_name: 'Prime STEM Academy',
      }),
    }),
    env
  );
  assert.equal(regARes.status, 201);
  const regA = (await regARes.json()) as { token: string; teacher: { id: string } };
  const teacherAToken = regA.token;

  // /api/auth/me verifies session and issues a refreshed sliding token
  const meRes = await workerApp.fetch(
    new Request('http://localhost/api/auth/me', {
      headers: { Authorization: `Bearer ${teacherAToken}` },
    }),
    env
  );
  assert.equal(meRes.status, 200);
  const meBody = (await meRes.json()) as { token?: string; teacher: { id: string } };
  assert.equal(meBody.teacher.id, regA.teacher.id);
  assert.ok(meBody.token && meBody.token.split('.').length === 3);

  // Login verification works & wrong password fails
  const badLogin = await workerApp.fetch(
    new Request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pusparghya@primequiz.edu', password: 'wrong' }),
    }),
    env
  );
  assert.equal(badLogin.status, 401);

  const regBRes = await workerApp.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other Teacher',
        email: 'other@school.edu',
        password: 'another-password-123',
      }),
    }),
    env
  );
  assert.equal(regBRes.status, 201);
  const { token: teacherBToken } = (await regBRes.json()) as { token: string };

  // 2. Teacher A creates Telegram exam & Website exam + questions
  const createTgExam = await workerApp.fetch(
    new Request('http://localhost/api/teacher/exams', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${teacherAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Mechanics Mock 01',
        delivery_mode: 'telegram',
        duration_minutes: 30,
        positive_marks: 4,
        negative_marks: 1,
        status: 'published',
      }),
    }),
    env
  );
  assert.equal(createTgExam.status, 201);
  const { exam: tgExam } = (await createTgExam.json()) as {
    exam: { id: string; public_code: string; tgLink: string };
  };

  const createWebExam = await workerApp.fetch(
    new Request('http://localhost/api/teacher/exams', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${teacherAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'DC Circuits Web Quiz',
        delivery_mode: 'website',
        duration_minutes: 20,
        positive_marks: 4,
        negative_marks: 1,
        require_roll_in_web: true,
        status: 'published',
      }),
    }),
    env
  );
  assert.equal(createWebExam.status, 201);
  const { exam: webExam } = (await createWebExam.json()) as {
    exam: { id: string; public_code: string };
  };

  const saveQs = await workerApp.fetch(
    new Request(`http://localhost/api/teacher/exams/${webExam.id}/questions`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${teacherAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        questions: [
          {
            id: 'q1',
            question_text: 'Find current $I = V/R$ for $12V$ across $6\\Omega$',
            option_a: '$2\\,A$',
            option_b: '$4\\,A$',
            option_c: '$6\\,A$',
            option_d: '$1\\,A$',
            correct_option: 'A',
          },
          {
            id: 'q2',
            question_text: 'Power $P = V^2/R$ for $12V$ across $6\\Omega$',
            option_a: '$12\\,W$',
            option_b: '$20\\,W$',
            option_c: '$24\\,W$',
            option_d: '$36\\,W$',
            correct_option: 'C',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(saveQs.status, 200);

  // 3. Multi-teacher isolation: Teacher B sees 0 of Teacher A's exams and gets 404 on Teacher A's exam
  const bExamsRes = await workerApp.fetch(
    new Request('http://localhost/api/teacher/exams', {
      headers: { Authorization: `Bearer ${teacherBToken}` },
    }),
    env
  );
  assert.equal(bExamsRes.status, 200);
  const bExams = (await bExamsRes.json()) as { exams: unknown[] };
  assert.equal(bExams.exams.length, 0);

  const bForbiddenRes = await workerApp.fetch(
    new Request(`http://localhost/api/teacher/exams/${tgExam.id}`, {
      headers: { Authorization: `Bearer ${teacherBToken}` },
    }),
    env
  );
  assert.equal(bForbiddenRes.status, 404);

  // 4. Telegram-only exam blocks browser start with 403 TELEGRAM_ONLY + tgLink
  const tgBlockedRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${tgExam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Web Guest' }),
    }),
    env
  );
  assert.equal(tgBlockedRes.status, 403);
  const tgBlockedBody = (await tgBlockedRes.json()) as { code: string; tgLink: string };
  assert.equal(tgBlockedBody.code, 'TELEGRAM_ONLY');
  assert.ok(
    tgBlockedBody.tgLink.includes(`https://t.me/PrimeQuiz_Bot/app?startapp=exam_${tgExam.public_code}`)
  );

  // 5. Website exam allows guest start & grades submission atomically
  const webStartRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${webExam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Aarav Mitra', studentRoll: 'ROLL-404' }),
    }),
    env
  );
  assert.equal(webStartRes.status, 201);
  const started = (await webStartRes.json()) as {
    attemptId: string;
    sessionToken: string;
    questions: Array<{ id: string; correct_option?: string }>;
  };
  assert.equal(started.questions.length, 2);
  assert.equal(started.questions[0].correct_option, undefined);

  const submitRes = await workerApp.fetch(
    new Request(`http://localhost/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: started.sessionToken,
        answers: { q1: 'A', q2: 'B' },
      }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  const submitted = (await submitRes.json()) as {
    scorecard: { score: number; maxScore: number; correctCount: number; wrongCount: number };
  };
  assert.equal(submitted.scorecard.score, 3);
  assert.equal(submitted.scorecard.maxScore, 8);
  assert.equal(submitted.scorecard.correctCount, 1);
  assert.equal(submitted.scorecard.wrongCount, 1);

  // 6. R2 media upload & immutable cache retrieval
  const uploadRes = await workerApp.fetch(
    new Request('http://localhost/api/teacher/media/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${teacherAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      }),
    }),
    env
  );
  assert.equal(uploadRes.status, 201);
  const uploaded = (await uploadRes.json()) as { url: string };
  assert.ok(uploaded.url.startsWith('/api/media/diagrams/'));

  const fetchMediaRes = await workerApp.fetch(
    new Request(`http://localhost${uploaded.url}`),
    env
  );
  assert.equal(fetchMediaRes.status, 200);
  assert.equal(fetchMediaRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');
});

test('Scheduled window hard-cutoff auto-submit, practice-after-close leaderboard exclusion, and batch enrollment feed', async () => {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN: '123456:TEST_TOKEN',
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
  };

  // Register teacher
  const regRes = await workerApp.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sir Physics',
        email: 'sir@physics.edu',
        password: 'strong-password-123',
        institute_name: 'Prime Academy',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const { token } = (await regRes.json()) as { token: string };

  // Create Batch -> receives auto join_code
  const batchRes = await workerApp.fetch(
    new Request('http://localhost/api/teacher/batches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'JEE 2026 Batch A', description: 'Physics & Math' }),
    }),
    env
  );
  assert.equal(batchRes.status, 201);
  const { batch } = (await batchRes.json()) as {
    batch: { id: string; join_code: string };
  };
  assert.ok(batch.join_code && batch.join_code.length === 6);

  const now = Date.now();

  // Helper to create an exam with 1 question
  const createExam = async (payload: Record<string, unknown>) => {
    const res = await workerApp.fetch(
      new Request('http://localhost/api/teacher/exams', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch_id: batch.id,
          delivery_mode: 'website',
          duration_minutes: 30,
          positive_marks: 4,
          negative_marks: 1,
          ...payload,
        }),
      }),
      env
    );
    assert.equal(res.status, 201);
    const { exam } = (await res.json()) as {
      exam: { id: string; public_code: string; allow_practice_after_close: number };
    };
    await workerApp.fetch(
      new Request(`http://localhost/api/teacher/exams/${exam.id}/questions`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questions: [
            {
              id: `q-${exam.id}`,
              question_text: 'Unit of force?',
              option_a: 'Newton',
              option_b: 'Joule',
              option_c: 'Watt',
              option_d: 'Pascal',
              correct_option: 'A',
            },
          ],
        }),
      }),
      env
    );
    return exam;
  };

  // 1. Live scheduled exam (started 5 min ago, ends in 10 min -> hard cutoff < 30 min duration!)
  const openEndsAt = now + 10 * 60 * 1000;
  const liveWindowExam = await createExam({
    title: 'Live Window Test',
    status: 'scheduled',
    starts_at: now - 5 * 60 * 1000,
    ends_at: openEndsAt,
  });
  assert.equal(liveWindowExam.allow_practice_after_close, 1);

  // 2. Future scheduled exam (locked until start)
  await createExam({
    title: 'Upcoming Test',
    status: 'scheduled',
    starts_at: now + 60 * 60 * 1000,
    ends_at: now + 120 * 60 * 1000,
  });

  // 3. Past ended exam (window closed 1 hour ago, default allow_practice_after_close = 1)
  const pastExam = await createExam({
    title: 'Past Practice Test',
    status: 'scheduled',
    starts_at: now - 120 * 60 * 1000,
    ends_at: now - 60 * 60 * 1000,
  });

  // Student starts Live Window Test -> ranked mode, expiresAt strictly capped at openEndsAt
  const rankedStartRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${liveWindowExam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Riya Das', studentRoll: '101' }),
    }),
    env
  );
  assert.equal(rankedStartRes.status, 201);
  const rankedStart = (await rankedStartRes.json()) as {
    attemptId: string;
    sessionToken: string;
    attemptMode: string;
    countsForLeaderboard: boolean;
    expiresAt: number;
  };
  assert.equal(rankedStart.attemptMode, 'ranked');
  assert.equal(rankedStart.countsForLeaderboard, true);
  assert.equal(rankedStart.expiresAt, openEndsAt);

  // Simulate time ending on that ranked attempt -> PATCH /save auto-submits & kicks out!
  await db
    .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
    .bind(Date.now() - 1000, rankedStart.attemptId)
    .run();

  const saveAfterCutoffRes = await workerApp.fetch(
    new Request(`http://localhost/api/attempts/${rankedStart.attemptId}/save`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: rankedStart.sessionToken,
        answers: { [`q-${liveWindowExam.id}`]: 'A' },
      }),
    }),
    env
  );
  assert.equal(saveAfterCutoffRes.status, 200);
  const kicked = (await saveAfterCutoffRes.json()) as {
    autoSubmitted: boolean;
    kickedOut: boolean;
    scorecard: { score: number; rank: number };
  };
  assert.equal(kicked.autoSubmitted, true);
  assert.equal(kicked.kickedOut, true);
  assert.equal(kicked.scorecard.score, 4);
  assert.equal(kicked.scorecard.rank, 1);

  // Student starts Past Practice Test after window closed -> allowed as unranked practice!
  const practiceStartRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${pastExam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Late Practicer', studentRoll: '202' }),
    }),
    env
  );
  assert.equal(practiceStartRes.status, 201);
  const practiceStart = (await practiceStartRes.json()) as {
    attemptId: string;
    sessionToken: string;
    attemptMode: string;
    countsForLeaderboard: boolean;
  };
  assert.equal(practiceStart.attemptMode, 'practice');
  assert.equal(practiceStart.countsForLeaderboard, false);

  const practiceSubmitRes = await workerApp.fetch(
    new Request(`http://localhost/api/attempts/${practiceStart.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: practiceStart.sessionToken,
        answers: { [`q-${pastExam.id}`]: 'A' },
      }),
    }),
    env
  );
  assert.equal(practiceSubmitRes.status, 200);
  const practiceSubmit = (await practiceSubmitRes.json()) as {
    countsForLeaderboard: boolean;
    scorecard: { score: number; rank: number | null };
  };
  assert.equal(practiceSubmit.countsForLeaderboard, false);
  assert.equal(practiceSubmit.scorecard.score, 4);
  assert.equal(practiceSubmit.scorecard.rank, null);

  // Leaderboard for Past Practice Test must NOT include practice attempt!
  const lbRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${pastExam.public_code}/leaderboard`),
    env
  );
  assert.equal(lbRes.status, 200);
  const lb = (await lbRes.json()) as { leaderboard: unknown[] };
  assert.equal(lb.leaderboard.length, 0);

  // Student enrolls in batch and receives ALL exams grouped into live / scheduled / past!
  const enrollRes = await workerApp.fetch(
    new Request(`http://localhost/api/batch/${batch.join_code}/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Ananya Sen', studentRoll: 'JEE-09' }),
    }),
    env
  );
  assert.equal(enrollRes.status, 201);
  const enrolled = (await enrollRes.json()) as {
    enrollment: { id: string };
    grouped: {
      live: Array<{ title: string; can_start: boolean; attempt_mode_on_start: string }>;
      scheduled: Array<{ title: string; can_start: boolean; attempt_mode_on_start: string | null }>;
      past: Array<{ title: string; can_start: boolean; attempt_mode_on_start: string }>;
    };
  };
  assert.equal(enrolled.grouped.live.length, 1);
  assert.equal(enrolled.grouped.live[0].can_start, true);
  assert.equal(enrolled.grouped.live[0].attempt_mode_on_start, 'ranked');

  assert.equal(enrolled.grouped.scheduled.length, 1);
  assert.equal(enrolled.grouped.scheduled[0].can_start, false);
  assert.equal(enrolled.grouped.scheduled[0].attempt_mode_on_start, null);

  assert.equal(enrolled.grouped.past.length, 1);
  assert.equal(enrolled.grouped.past[0].can_start, true);
  assert.equal(enrolled.grouped.past[0].attempt_mode_on_start, 'practice');

  // Student fetches enrolled batches feed via enrollmentIds
  const myBatchesRes = await workerApp.fetch(
    new Request(`http://localhost/api/student/batches?enrollmentIds=${enrolled.enrollment.id}`),
    env
  );
  assert.equal(myBatchesRes.status, 200);
  const myBatches = (await myBatchesRes.json()) as { batches: Array<{ exams: unknown[] }> };
  assert.equal(myBatches.batches.length, 1);
  assert.equal(myBatches.batches[0].exams.length, 3);

  // Verify cross-origin OPTIONS preflight from Cloudflare Pages returns 204 and allows PATCH
  const corsRes = await workerApp.fetch(
    new Request(`http://localhost/api/attempts/test-id/save`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://primequiz-student.pages.dev',
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'Content-Type, X-Attempt-Token',
      },
    }),
    env
  );
  assert.equal(corsRes.status, 204);
  assert.equal(
    corsRes.headers.get('access-control-allow-origin'),
    'https://primequiz-student.pages.dev'
  );
  assert.ok(corsRes.headers.get('access-control-allow-methods')?.includes('PATCH'));
});

test('Bug fixes #1-#10: website single-attempt lock, concurrency lock + resume, skipped_count=0, durable leaderboard match, duration cap, SESSION_SECRET fail-closed, sanitized 500', async () => {
  const { db, bucket } = await createLocalRuntime();
  const baseEnv: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN: '123456:TEST_TOKEN',
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
  };

  // Bug #7: Missing or placeholder SESSION_SECRET must fail closed (503), never derive from BOT_TOKEN
  const unconfiguredEnv: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN: '123456:TEST_TOKEN',
    SESSION_SECRET: '',
  };
  const missingSecretRes = await workerApp.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'No Secret Teacher',
        email: 'nosecret@primequiz.edu',
        password: 'password-1234',
      }),
    }),
    unconfiguredEnv
  );
  assert.equal(missingSecretRes.status, 503);
  const missingSecretBody = (await missingSecretRes.json()) as { error: string };
  assert.equal(missingSecretBody.error, 'Server authentication is not properly configured.');

  // Register teacher & create a single-attempt website exam (20 min, 2 questions)
  const regRes = await workerApp.fetch(
    new Request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dr. Verma',
        email: 'verma@primequiz.edu',
        password: 'strong-password-123',
      }),
    }),
    baseEnv
  );
  assert.equal(regRes.status, 201);
  const { token } = (await regRes.json()) as { token: string };

  const examRes = await workerApp.fetch(
    new Request('http://localhost/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Strict Single-Attempt Web Exam',
        delivery_mode: 'website',
        duration_minutes: 20,
        positive_marks: 4,
        negative_marks: 1,
        allow_multiple_attempts: false,
        status: 'published',
      }),
    }),
    baseEnv
  );
  assert.equal(examRes.status, 201);
  const { exam } = (await examRes.json()) as { exam: { id: string; public_code: string } };

  await workerApp.fetch(
    new Request(`http://localhost/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: 'q1',
            question_text: '2 + 2 = ?',
            option_a: '3',
            option_b: '4',
            option_c: '5',
            option_d: '6',
            correct_option: 'B',
          },
          {
            id: 'q2',
            question_text: '3 + 3 = ?',
            option_a: '5',
            option_b: '6',
            option_c: '7',
            option_d: '8',
            correct_option: 'B',
          },
        ],
      }),
    }),
    baseEnv
  );

  const clientA = 'web_client_alpha_000001';
  const clientB = 'web_client_bravo_000002';

  // Student A starts attempt
  const startA1 = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': clientA,
      },
      body: JSON.stringify({ studentName: 'Rohan Das', studentRoll: 'ROLL-01' }),
    }),
    baseEnv
  );
  assert.equal(startA1.status, 201);
  const attemptA1 = (await startA1.json()) as { attemptId: string; sessionToken: string };

  // Bug #3: Newly created in_progress attempt has skipped_count = 0 (not question count)
  const storedAttempt = db.tables.attempts.find((a) => a.id === attemptA1.attemptId);
  assert.equal(storedAttempt?.skipped_count, 0);
  assert.equal(storedAttempt?.student_client_id, clientA);

  // Bug #2 & #9: Concurrent second start without resume token is blocked with 409 ATTEMPT_IN_PROGRESS
  const concurrentA = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': clientA,
      },
      body: JSON.stringify({ studentName: 'Alias Name', studentRoll: 'ROLL-999' }),
    }),
    baseEnv
  );
  assert.equal(concurrentA.status, 409);
  const concurrentBody = (await concurrentA.json()) as { code: string; attemptId: string };
  assert.equal(concurrentBody.code, 'ATTEMPT_IN_PROGRESS');
  assert.equal(concurrentBody.attemptId, attemptA1.attemptId);

  // Legitimate resume WITH matching sessionToken returns 200 and same attemptId without creating a 2nd row
  const resumeA = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': clientA,
      },
      body: JSON.stringify({
        studentName: 'Rohan Das',
        studentRoll: 'ROLL-01',
        resumeSessionToken: attemptA1.sessionToken,
      }),
    }),
    baseEnv
  );
  assert.equal(resumeA.status, 200);
  const resumedBody = (await resumeA.json()) as { attemptId: string; resumed: boolean };
  assert.equal(resumedBody.resumed, true);
  assert.equal(resumedBody.attemptId, attemptA1.attemptId);
  assert.equal(db.tables.attempts.length, 1);

  // Bug #8: Simulate long elapsed time (> duration_minutes * 60) -> capped strictly at 20*60 = 1200s
  if (storedAttempt) {
    storedAttempt.started_at = Date.now() - 45 * 60 * 1000;
  }
  const submitA = await workerApp.fetch(
    new Request(`http://localhost/api/attempts/${attemptA1.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: attemptA1.sessionToken,
        answers: { q1: 'B', q2: 'B' },
      }),
    }),
    baseEnv
  );
  assert.equal(submitA.status, 200);
  const submitABody = (await submitA.json()) as { scorecard: { timeTakenSeconds: number } };
  assert.equal(submitABody.scorecard.timeTakenSeconds, 20 * 60);

  // Bug #1: Same browser changing name/roll is blocked from farming leaderboard (409 ALREADY_ATTEMPTED)
  const farmSameClient = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': clientA,
      },
      body: JSON.stringify({ studentName: 'Fake Farming Name', studentRoll: 'FAKE-99' }),
    }),
    baseEnv
  );
  assert.equal(farmSameClient.status, 409);
  assert.equal(((await farmSameClient.json()) as { code: string }).code, 'ALREADY_ATTEMPTED');

  // Bug #1: Different browser reusing the same roll number is also blocked (409 ALREADY_ATTEMPTED)
  const farmSameRoll = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': clientB,
      },
      body: JSON.stringify({ studentName: 'Different Name', studentRoll: 'roll-01' }),
    }),
    baseEnv
  );
  assert.equal(farmSameRoll.status, 409);
  assert.equal(((await farmSameRoll.json()) as { code: string }).code, 'ALREADY_ATTEMPTED');

  // Different genuine student (different clientId, name, roll) can start and submit
  const startB = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': clientB,
      },
      body: JSON.stringify({ studentName: 'Priya Nair', studentRoll: 'ROLL-02' }),
    }),
    baseEnv
  );
  assert.equal(startB.status, 201);
  const attemptB = (await startB.json()) as { attemptId: string; sessionToken: string };
  await workerApp.fetch(
    new Request(`http://localhost/api/attempts/${attemptB.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: attemptB.sessionToken,
        answers: { q1: 'B' },
      }),
    }),
    baseEnv
  );

  // Bug #5: Leaderboard computes is_current_user accurately from durable X-Student-Client-Id without leaking IDs
  const lbForA = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/leaderboard`, {
      headers: { 'X-Student-Client-Id': clientA },
    }),
    baseEnv
  );
  assert.equal(lbForA.status, 200);
  const lbBody = (await lbForA.json()) as {
    leaderboard: Array<{
      attempt_id: string;
      is_current_user: boolean;
      student_client_id?: string;
      student_tg_id?: string;
    }>;
  };
  assert.equal(lbBody.leaderboard.length, 2);
  const rowA = lbBody.leaderboard.find((r) => r.attempt_id === attemptA1.attemptId);
  const rowB = lbBody.leaderboard.find((r) => r.attempt_id === attemptB.attemptId);
  assert.equal(rowA?.is_current_user, true);
  assert.equal(rowB?.is_current_user, false);
  assert.equal(rowA?.student_client_id, undefined);
  assert.equal(rowA?.student_tg_id, undefined);

  // Bug #6: Module-level CORS allows X-Student-Client-Id header
  const corsClientIdRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/start`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://primequiz-student.pages.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, X-Student-Client-Id',
      },
    }),
    baseEnv
  );
  assert.equal(corsClientIdRes.status, 204);
  assert.ok(
    corsClientIdRes.headers.get('access-control-allow-headers')?.includes('X-Student-Client-Id')
  );

  // Bug #10: Unhandled errors return generic 500 without leaking internal error message
  const brokenDbEnv: WorkerEnv = {
    ...baseEnv,
    DB: {
      prepare() {
        throw new Error('SECRET_INTERNAL_SQLITE_DIAGNOSTIC_STRING');
      },
      async batch() {
        return [];
      },
    },
  };
  const errRes = await workerApp.fetch(
    new Request(`http://localhost/api/exam/${exam.public_code}/meta`),
    brokenDbEnv
  );
  assert.equal(errRes.status, 500);
  const errBody = (await errRes.json()) as { error: string };
  assert.equal(errBody.error, 'Internal server error');
  assert.ok(!errBody.error.includes('SECRET_INTERNAL_SQLITE_DIAGNOSTIC_STRING'));
});

test('Audit regression suite: auth hardening, expiry grading, atomic submit, practice pause, per-exam ranks, roll masking, and rate limiting', async () => {
  resetRateLimits();
  try {
    const { db, bucket } = await createLocalRuntime();
    const env: WorkerEnv = {
      DB: db,
      MEDIA_BUCKET: bucket,
      BOT_TOKEN: '123456:TEST_TOKEN',
      BOT_USERNAME: 'PrimeQuiz_Bot',
      APP_SHORT_NAME: 'app',
      SESSION_SECRET: 'audit-regression-session-secret-0123456789',
      ALLOWED_ORIGINS: 'https://teacher.primequiz.example,https://student.primequiz.example',
      RESEND_API_KEY: 're_test_dummy_key',
    };

    // 1. Register Teacher and test password reset origin hardening (P1)
    const regRes = await workerApp.fetch(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Dr. Audit',
          email: 'audit@primequiz.edu',
          password: 'password-before-change',
        }),
      }),
      env
    );
    assert.equal(regRes.status, 201);
    const { token: initialToken, teacher } = (await regRes.json()) as {
      token: string;
      teacher: { id: string };
    };

    // Untrusted redirectOrigin MUST be rejected when TEACHER_PORTAL_URL is unset
    const evilResetRes = await workerApp.fetch(
      new Request('http://localhost/api/auth/request-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'audit@primequiz.edu',
          redirectOrigin: 'https://evil-phish.attacker.invalid',
        }),
      }),
      env
    );
    assert.equal(evilResetRes.status, 400);

    // When TEACHER_PORTAL_URL is set, canonical origin is used and attacker origin is ignored
    const envWithPortal: WorkerEnv = {
      ...env,
      TEACHER_PORTAL_URL: 'https://teacher.primequiz.example/portal',
    };
    const originalFetch = globalThis.fetch;
    let capturedEmailBody = '';
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { text?: string; html?: string };
      capturedEmailBody = parsed.text || parsed.html || '';
      return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
    }) as typeof fetch;
    try {
      const safeResetRes = await workerApp.fetch(
        new Request('http://localhost/api/auth/request-reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'audit@primequiz.edu',
            redirectOrigin: 'https://evil-phish.attacker.invalid',
          }),
        }),
        envWithPortal
      );
      assert.equal(safeResetRes.status, 200);
      assert.ok(capturedEmailBody.includes('https://teacher.primequiz.example/auth-recovery?token='));
      assert.ok(!capturedEmailBody.includes('evil-phish.attacker.invalid'));
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 2. Create two exams and verify atomic question replacement preserves existing questions on conflict
    const createExam = async (title: string, extra: Record<string, unknown> = {}) => {
      const res = await workerApp.fetch(
        new Request('http://localhost/api/teacher/exams', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${initialToken}`,
          },
          body: JSON.stringify({
            title,
            delivery_mode: 'website',
            duration_minutes: 30,
            marks_correct: 4,
            marks_wrong: -1,
            marks_skipped: 0,
            status: 'live',
            allow_multiple_attempts: 1,
            allow_practice_after_close: 1,
            ...extra,
          }),
        }),
        env
      );
      assert.equal(res.status, 201);
      return (await res.json()) as { exam: { id: string; public_code: string } };
    };

    const { exam: exam1 } = await createExam('Audit Exam One');
    const { exam: exam2 } = await createExam('Audit Exam Two');

    const saveQ1 = await workerApp.fetch(
      new Request(`http://localhost/api/teacher/exams/${exam1.id}/questions`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({
          questions: [
            {
              id: 'q_exam1_a',
              question_text: '2 + 2 = ?',
              option_a: '3',
              option_b: '4',
              option_c: '5',
              option_d: '6',
              correct_option: 'B',
            },
            {
              id: 'q_exam1_b',
              question_text: '3 + 3 = ?',
              option_a: '5',
              option_b: '6',
              option_c: '7',
              option_d: '8',
              correct_option: 'B',
            },
          ],
        }),
      }),
      env
    );
    assert.equal(saveQ1.status, 200);

    const saveQ2 = await workerApp.fetch(
      new Request(`http://localhost/api/teacher/exams/${exam2.id}/questions`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({
          questions: [
            {
              id: 'q_exam2_a',
              question_text: '10 - 1 = ?',
              option_a: '9',
              option_b: '8',
              option_c: '7',
              option_d: '6',
              correct_option: 'A',
            },
          ],
        }),
      }),
      env
    );
    assert.equal(saveQ2.status, 200);

    // Attempting to overwrite exam2 with a question ID belonging to exam1 MUST fail with 409
    // and leave exam2's original question intact
    const conflictRes = await workerApp.fetch(
      new Request(`http://localhost/api/teacher/exams/${exam2.id}/questions`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({
          questions: [
            {
              id: 'q_exam1_a',
              question_text: 'Conflicting ID',
              option_a: 'A',
              option_b: 'B',
              option_c: 'C',
              option_d: 'D',
              correct_option: 'A',
            },
          ],
        }),
      }),
      env
    );
    assert.equal(conflictRes.status, 409);

    const exam2AfterConflict = await workerApp.fetch(
      new Request(`http://localhost/api/teacher/exams/${exam2.id}`, {
        headers: { Authorization: `Bearer ${initialToken}` },
      }),
      env
    );
    assert.equal(exam2AfterConflict.status, 200);
    const exam2AfterBody = (await exam2AfterConflict.json()) as {
      questions: Array<{ id: string }>;
    };
    assert.equal(exam2AfterBody.questions.length, 1);
    assert.equal(exam2AfterBody.questions[0].id, 'q_exam2_a');

    // 3. Expired attempt MUST ignore late client answers (P1) and grade server-persisted answers
    const startExpRes = await workerApp.fetch(
      new Request(`http://localhost/api/exam/${exam1.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'client-expired-001',
        },
        body: JSON.stringify({ studentName: 'Late Student', studentRoll: 'ROLL9001' }),
      }),
      env
    );
    assert.equal(startExpRes.status, 201);
    const expStart = (await startExpRes.json()) as { attemptId: string; sessionToken: string };

    // Save only q_exam1_a while still in time
    const validSaveRes = await workerApp.fetch(
      new Request(`http://localhost/api/attempts/${expStart.attemptId}/save`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionToken: expStart.sessionToken,
          answers: { q_exam1_a: 'B' },
        }),
      }),
      env
    );
    assert.equal(validSaveRes.status, 200);

    // Force attempt to be expired by 60 seconds (> 5s grace window)
    await db
      .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
      .bind(Date.now() - 60_000, expStart.attemptId)
      .run();

    // Try sneaking in q_exam1_b during late submit
    const lateSubmitRes = await workerApp.fetch(
      new Request(`http://localhost/api/attempts/${expStart.attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionToken: expStart.sessionToken,
          answers: { q_exam1_a: 'B', q_exam1_b: 'B' },
        }),
      }),
      env
    );
    assert.equal(lateSubmitRes.status, 200);
    const lateSubmitBody = (await lateSubmitRes.json()) as {
      lateAnswersIgnored?: boolean;
      scorecard: { score: number; correctCount: number };
    };
    assert.equal(lateSubmitBody.lateAnswersIgnored, true);
    assert.equal(lateSubmitBody.scorecard.correctCount, 1);
    assert.equal(lateSubmitBody.scorecard.score, 4);

    // 4. Concurrent submit + submit + save race condition (P1)
    const startRaceRes = await workerApp.fetch(
      new Request(`http://localhost/api/exam/${exam1.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'client-race-002',
        },
        body: JSON.stringify({ studentName: 'Top Scorer', studentRoll: 'ROLL2026' }),
      }),
      env
    );
    assert.equal(startRaceRes.status, 201);
    const raceStart = (await startRaceRes.json()) as { attemptId: string; sessionToken: string };

    // Ranked attempt MUST reject practice-extend with 403
    const rankedExtendRes = await workerApp.fetch(
      new Request(`http://localhost/api/attempts/${raceStart.attemptId}/practice-extend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionToken: raceStart.sessionToken, pauseDurationMs: 10_000 }),
      }),
      env
    );
    assert.equal(rankedExtendRes.status, 403);

    const [sub1Res, sub2Res, lateRaceSaveRes] = await Promise.all([
      workerApp.fetch(
        new Request(`http://localhost/api/attempts/${raceStart.attemptId}/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionToken: raceStart.sessionToken,
            answers: { q_exam1_a: 'B', q_exam1_b: 'B' },
          }),
        }),
        env
      ),
      workerApp.fetch(
        new Request(`http://localhost/api/attempts/${raceStart.attemptId}/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionToken: raceStart.sessionToken,
            answers: { q_exam1_a: 'B', q_exam1_b: 'B' },
          }),
        }),
        env
      ),
      workerApp.fetch(
        new Request(`http://localhost/api/attempts/${raceStart.attemptId}/save`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionToken: raceStart.sessionToken,
            answers: { q_exam1_a: 'A' },
          }),
        }),
        env
      ),
    ]);
    assert.equal(sub1Res.status, 200);
    assert.equal(sub2Res.status, 200);
    const sub1Body = (await sub1Res.json()) as {
      alreadySubmitted?: boolean;
      scorecard: { score: number };
    };
    const sub2Body = (await sub2Res.json()) as {
      alreadySubmitted?: boolean;
      scorecard: { score: number };
    };
    assert.equal(sub1Body.scorecard.score, 8);
    assert.equal(sub2Body.scorecard.score, 8);
    assert.equal(
      Boolean(sub1Body.alreadySubmitted) !== Boolean(sub2Body.alreadySubmitted),
      true,
      'Exactly one concurrent submit should win the atomic transition'
    );
    assert.ok([200, 409].includes(lateRaceSaveRes.status));
    // Verify saved answers in DB were NOT corrupted by the racing PATCH
    const persistedAttempt = await db
      .prepare('SELECT answers_json, score, status FROM attempts WHERE id = ?')
      .bind(raceStart.attemptId)
      .first<{ answers_json: string; score: number; status: string }>();
    assert.equal(persistedAttempt?.status, 'submitted');
    assert.equal(persistedAttempt?.score, 8);

    // 5. Leaderboard masks other students' roll numbers while showing current user's full roll
    const lbRes = await workerApp.fetch(
      new Request(`http://localhost/api/exam/${exam1.public_code}/leaderboard`, {
        headers: { 'X-Student-Client-Id': 'client-race-002' },
      }),
      env
    );
    assert.equal(lbRes.status, 200);
    const lbData = (await lbRes.json()) as {
      leaderboard: Array<{
        student_name: string;
        student_roll: string;
        is_current_user: boolean;
      }>;
    };
    const selfRow = lbData.leaderboard.find((r) => r.student_name === 'Top Scorer');
    const otherRow = lbData.leaderboard.find((r) => r.student_name === 'Late Student');
    assert.equal(selfRow?.is_current_user, true);
    assert.equal(selfRow?.student_roll, 'ROLL2026');
    assert.equal(otherRow?.is_current_user, false);
    assert.equal(otherRow?.student_roll, '***001');

    // 6. Filtered teacher results preserve true per-exam rank, and multi-exam CSV ranks per exam
    const startExam2Res = await workerApp.fetch(
      new Request(`http://localhost/api/exam/${exam2.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'client-exam2-003',
        },
        body: JSON.stringify({ studentName: 'Exam2 Winner', studentRoll: 'E2-100' }),
      }),
      env
    );
    const e2Start = (await startExam2Res.json()) as { attemptId: string; sessionToken: string };
    await workerApp.fetch(
      new Request(`http://localhost/api/attempts/${e2Start.attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionToken: e2Start.sessionToken,
          answers: { q_exam2_a: 'A' },
        }),
      }),
      env
    );

    // Filtering exam1 results to only "Late Student" (score 4) MUST still show rank 2, not rank 1
    const filteredResultsRes = await workerApp.fetch(
      new Request(
        `http://localhost/api/teacher/results?exam_id=${exam1.id}&search=Late`,
        { headers: { Authorization: `Bearer ${initialToken}` } }
      ),
      env
    );
    assert.equal(filteredResultsRes.status, 200);
    const filteredBody = (await filteredResultsRes.json()) as {
      results: Array<{ student_name: string; rank: number | null }>;
    };
    assert.equal(filteredBody.results.length, 1);
    assert.equal(filteredBody.results[0].student_name, 'Late Student');
    assert.equal(filteredBody.results[0].rank, 2);

    // Multi-exam CSV export MUST rank Exam2 Winner as rank 1 (per-exam) and Top Scorer as rank 1 (per-exam)
    const csvRes = await workerApp.fetch(
      new Request('http://localhost/api/teacher/results/export', {
        headers: { Authorization: `Bearer ${initialToken}` },
      }),
      env
    );
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    const csvLines = csvText.trim().split('\n');
    const exam2WinnerLine = csvLines.find((l) => l.includes('Exam2 Winner'));
    const topScorerLine = csvLines.find((l) => l.includes('Top Scorer'));
    const lateStudentLine = csvLines.find((l) => l.includes('Late Student'));
    assert.ok(exam2WinnerLine?.startsWith('1,'), `Expected Exam2 Winner rank 1, got: ${exam2WinnerLine}`);
    assert.ok(topScorerLine?.startsWith('1,'), `Expected Top Scorer rank 1, got: ${topScorerLine}`);
    assert.ok(lateStudentLine?.startsWith('2,'), `Expected Late Student rank 2, got: ${lateStudentLine}`);

    // 7. Practice pause deadline extension works for practice attempts
    const { exam: endedExam } = await createExam('Ended Practice Exam', {
      status: 'closed',
      allow_practice_after_close: 1,
    });
    await workerApp.fetch(
      new Request(`http://localhost/api/teacher/exams/${endedExam.id}/questions`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({
          questions: [
            {
              id: 'q_prac_1',
              question_text: 'Practice Q',
              option_a: 'A',
              option_b: 'B',
              option_c: 'C',
              option_d: 'D',
              correct_option: 'A',
            },
          ],
        }),
      }),
      env
    );
    const pracStartRes = await workerApp.fetch(
      new Request(`http://localhost/api/exam/${endedExam.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'client-practice-004',
        },
        body: JSON.stringify({ studentName: 'Practice Student' }),
      }),
      env
    );
    assert.equal(pracStartRes.status, 201);
    const pracStart = (await pracStartRes.json()) as {
      attemptId: string;
      sessionToken: string;
      expiresAt: number;
      attemptMode: string;
    };
    assert.equal(pracStart.attemptMode, 'practice');

    // Pull expires_at back by 120s so extending by 45s is strictly observable below duration ceiling
    const shortenedExpiresAt = pracStart.expiresAt - 120_000;
    await db
      .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
      .bind(shortenedExpiresAt, pracStart.attemptId)
      .run();

    const extendRes = await workerApp.fetch(
      new Request(`http://localhost/api/attempts/${pracStart.attemptId}/practice-extend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionToken: pracStart.sessionToken, pauseDurationMs: 45_000 }),
      }),
      env
    );
    assert.equal(extendRes.status, 200);
    const extendBody = (await extendRes.json()) as { expiresAt: number };
    assert.equal(extendBody.expiresAt, shortenedExpiresAt + 45_000);

    // 8. Password change revokes old JWT (P2) & deleting account prevents ghost recreation (P2)
    const chgRes = await workerApp.fetch(
      new Request('http://localhost/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initialToken}`,
        },
        body: JSON.stringify({
          currentPassword: 'password-before-change',
          newPassword: 'password-after-change',
        }),
      }),
      env
    );
    assert.equal(chgRes.status, 200);
    const { token: freshToken } = (await chgRes.json()) as { token: string };

    // Old token MUST now be rejected with 401
    const revokedProfileRes = await workerApp.fetch(
      new Request('http://localhost/api/teacher/profile', {
        headers: { Authorization: `Bearer ${initialToken}` },
      }),
      env
    );
    assert.equal(revokedProfileRes.status, 401);

    // Fresh token works
    const activeProfileRes = await workerApp.fetch(
      new Request('http://localhost/api/teacher/profile', {
        headers: { Authorization: `Bearer ${freshToken}` },
      }),
      env
    );
    assert.equal(activeProfileRes.status, 200);

    // Delete account, then try reusing freshToken — MUST return 401 and NOT recreate row
    const delAccountRes = await workerApp.fetch(
      new Request('http://localhost/api/teacher/account', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${freshToken}` },
      }),
      env
    );
    assert.equal(delAccountRes.status, 200);

    const ghostProfileRes = await workerApp.fetch(
      new Request('http://localhost/api/teacher/profile', {
        headers: { Authorization: `Bearer ${freshToken}` },
      }),
      env
    );
    assert.equal(ghostProfileRes.status, 401);

    const teacherRowAfterDelete = await db
      .prepare('SELECT id FROM teachers WHERE id = ?')
      .bind(teacher.id)
      .first<{ id: string }>();
    assert.equal(teacherRowAfterDelete, null);

    // 9. Auth rate limiting returns 429 after repeated failed logins
    resetRateLimits();
    let hit429 = false;
    for (let i = 0; i < 15; i += 1) {
      const loginTry = await workerApp.fetch(
        new Request('http://localhost/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.77',
          },
          body: JSON.stringify({
            email: 'bruteforce@primequiz.edu',
            password: 'wrong-password',
          }),
        }),
        env
      );
      if (loginTry.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Expected repeated login attempts to trigger HTTP 429 rate limit');
  } finally {
    resetRateLimits();
  }
});




