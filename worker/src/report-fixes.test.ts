import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from './auth/session.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionCookieHeader, sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const TEACHER_ORIGIN = 'https://primequiz-teacher.pages.dev';
const STUDENT_ORIGIN = 'https://primequiz-student.pages.dev';

async function makeEnv(extra: Partial<WorkerEnv> = {}) {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: `${TEACHER_ORIGIN},${STUDENT_ORIGIN}`,
    STUDENT_APP_URL: 'https://quiz.example.com',
    SESSION_SECRET: 'test-session-secret-at-least-32-chars-long',
    ...extra,
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

test('register and login responses include studentAppUrl and configured flag', async () => {
  const { env } = await makeEnv();

  const regRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({
        name: 'URL Teacher',
        email: 'urlteacher@primequiz.edu',
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const regBody = (await regRes.json()) as {
    studentAppUrl?: string;
    studentAppUrlConfigured?: boolean;
  };
  assert.equal(regBody.studentAppUrl, 'https://quiz.example.com');
  assert.equal(regBody.studentAppUrlConfigured, true);

  const loginRes = await workerApp.fetch(
    req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({
        email: 'urlteacher@primequiz.edu',
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(loginRes.status, 200);
  const loginBody = (await loginRes.json()) as {
    studentAppUrl?: string;
    studentAppUrlConfigured?: boolean;
  };
  assert.equal(loginBody.studentAppUrl, 'https://quiz.example.com');
  assert.equal(loginBody.studentAppUrlConfigured, true);
});

test('teacher overview counts running practice only in submissions and students, not performance', async () => {
  const { env, db } = await makeEnv();

  const regRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({
        name: 'Metrics Teacher',
        email: 'metrics@primequiz.edu',
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const regJson = (await regRes.json()) as { teacher: { id: string } };
  const teacherId = regJson.teacher.id;
  const cookie = sessionCookieHeader(sessionTokenFromResponse(regRes));

  const createExamRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: TEACHER_ORIGIN,
        Cookie: cookie,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({
        title: 'Physics Mock',
        duration_minutes: 30,
        status: 'draft',
        questions: [
          {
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
  assert.equal(createExamRes.status, 201);
  const examJson = (await createExamRes.json()) as { exam: { id: string } };
  const examId = examJson.exam.id;

  const now = Date.now();
  // Seed ranked attempts spanning all 5 score bands + practice & in_progress noise.
  const seeded = [
    { id: 'att_1', name: 'A', score: 20, max: 100, mode: 'ranked', status: 'submitted' }, // <40
    { id: 'att_2', name: 'B', score: 50, max: 100, mode: 'ranked', status: 'submitted' }, // 40-59
    { id: 'att_3', name: 'C', score: 65, max: 100, mode: 'ranked', status: 'submitted' }, // 60-74
    { id: 'att_4', name: 'D', score: 80, max: 100, mode: 'ranked', status: 'submitted' }, // 75-89
    { id: 'att_5', name: 'E', score: 95, max: 100, mode: 'ranked', status: 'submitted' }, // 90+
    { id: 'att_p', name: 'Practice', score: 100, max: 100, mode: 'practice', status: 'submitted' },
    { id: 'att_i', name: 'Active', score: 0, max: 100, mode: 'ranked', status: 'in_progress' },
  ];

  for (let i = 0; i < seeded.length; i++) {
    const row = seeded[i];
    await db
      .prepare(
        `INSERT INTO attempts
         (id, exam_id, teacher_id, student_type, student_client_id, student_name, student_roll,
          answers_json, score, max_score, correct_count, wrong_count, skipped_count,
          time_taken_seconds, started_at, submitted_at, status, attempt_mode, normalized_roll)
         VALUES (?, ?, ?, 'web', ?, ?, '', '{}', ?, ?, 1, 0, 0, 120, ?, ?, ?, ?, '')`
      )
      .bind(
        row.id,
        examId,
        teacherId,
        `web:${row.id}`,
        row.name,
        row.score,
        row.max,
        now - 2000 + i,
        row.status === 'submitted' ? now - 1000 + i : null,
        row.status,
        row.mode
      )
      .run();
  }

  const ovRes = await workerApp.fetch(
    req('/api/teacher/overview', {
      headers: { Origin: TEACHER_ORIGIN, Cookie: cookie },
    }),
    env
  );
  assert.equal(ovRes.status, 200);
  const ov = (await ovRes.json()) as {
    metrics: {
      totalSubmissions: number;
      rankedSubmissions: number;
      practiceSubmissions: number;
      totalStudents: number;
      avgPercentage: number;
      passRate: number | null;
      scoreDistribution: Array<{ label: string; count: number }>;
      performanceSubmissions: number;
      telegramSubmissions: number;
      websiteSubmissions: number;
    };
    students: Array<{ student_name: string; examsCount: number; avgPct: number }>;
  };

  assert.equal(ov.metrics.totalSubmissions, 6);
  assert.equal(ov.metrics.rankedSubmissions, 5);
  assert.equal(ov.metrics.practiceSubmissions, 1);
  assert.equal(ov.metrics.totalStudents, 7); // includes ranked in-progress student
  // Ranked 20 + 50 + 65 + 80 + 95 plus practice 100, divided by 6.
  assert.equal(ov.metrics.avgPercentage, 68.3);
  // 5 of 6 scored >= 40%.
  assert.equal(ov.metrics.passRate, 83);
  assert.deepEqual(
    ov.metrics.scoreDistribution.map((b) => [b.label, b.count]),
    [
      ['<40', 1],
      ['40-59', 1],
      ['60-74', 1],
      ['75-89', 1],
      ['90+', 2],
    ]
  );
  assert.equal(ov.batchComparison[0].submissionCount, 6);
  assert.equal(ov.batchComparison[0].avgPct, 68.3);
  assert.equal(ov.batchComparison[0].passRate, 83);

  const questionRow = await db.prepare('SELECT id FROM questions WHERE exam_id = ?').bind(examId).first<{ id: string }>();
  const telegramSeeded = [
    { id: 'att_tg1_old', tgId: '1001', name: 'Old Name', username: 'old_one', mode: 'ranked', status: 'submitted', score: 50, at: now },
    { id: 'att_tg1_new', tgId: '1001', name: 'Telegram One', username: 'tg_one', mode: 'practice', status: 'in_progress', score: 0, at: now + 1000, answers: JSON.stringify({ [questionRow!.id]: 'A' }) },
    { id: 'att_tg2', tgId: '1002', name: 'Telegram Two', username: '', mode: 'practice', status: 'submitted', score: 100, at: now + 2000 },
    { id: 'att_tg3', tgId: '1003', name: 'Telegram Three', username: 'tg_three', mode: 'ranked', status: 'in_progress', score: 0, at: now + 3000 },
  ];
  for (const row of telegramSeeded) {
    await db
      .prepare(
        `INSERT INTO attempts
         (id, exam_id, teacher_id, student_type, student_tg_id, student_client_id, student_name, student_roll,
          student_username, answers_json, score, max_score, correct_count, wrong_count, skipped_count,
          time_taken_seconds, started_at, submitted_at, status, attempt_mode, normalized_roll)
         VALUES (?, ?, ?, 'telegram', ?, NULL, ?, '', ?, ?, ?, 100, 1, 0, 0, 120, ?, ?, ?, ?, '')`
      )
      .bind(
        row.id,
        examId,
        teacherId,
        row.tgId,
        row.name,
        row.username,
        row.answers || '{}',
        row.score,
        row.at,
        row.status === 'submitted' ? row.at : null,
        row.status,
        row.mode
      )
      .run();
  }

  const tgRes = await workerApp.fetch(
    req('/api/teacher/telegram-students', {
      headers: { Origin: TEACHER_ORIGIN, Cookie: cookie },
    }),
    env
  );
  assert.equal(tgRes.status, 200);
  const tg = (await tgRes.json()) as {
    students: Array<{
      student_tg_id: string;
      student_name: string;
      student_username: string;
      student_photo_url: string | null;
    }>;
  };
  assert.deepEqual(
    tg.students.map((student) => [student.student_tg_id, student.student_name, student.student_username]),
    [
      ['1001', 'Telegram One', 'tg_one'],
      ['1003', 'Telegram Three', 'tg_three'],
      ['1002', 'Telegram Two', ''],
    ]
  );
  assert.equal(tg.students[0].student_photo_url, '/api/attempts/att_tg1_new/photo');

  const ov2Res = await workerApp.fetch(
    req('/api/teacher/overview', {
      headers: { Origin: TEACHER_ORIGIN, Cookie: cookie },
    }),
    env
  );
  const ov2 = (await ov2Res.json()) as typeof ov;
  // Running practice counts in Submissions and Students only, never in
  // Performance. Submitted practice still counts in Performance:
  // (410 + 50 ranked + 100 practice) / 8 submitted = 70, 7 of 8 pass.
  assert.equal(ov2.metrics.totalSubmissions, 9);
  assert.equal(ov2.metrics.practiceSubmissions, 3);
  assert.equal(ov2.metrics.performanceSubmissions, 8);
  assert.equal(ov2.metrics.totalStudents, 10);
  assert.equal(ov2.metrics.avgPercentage, 70);
  assert.equal(ov2.metrics.passRate, 88);
  assert.deepEqual(
    ov2.metrics.scoreDistribution.map((b) => [b.label, b.count]),
    [
      ['<40', 1],
      ['40-59', 2],
      ['60-74', 1],
      ['75-89', 1],
      ['90+', 3],
    ]
  );
  // Channel split is part of Performance: submitted Telegram only.
  assert.equal(ov2.metrics.telegramSubmissions, 2);
  // Top students exclude the running practice attempt.
  const tgOne = ov2.students.find((st) => st.student_name === 'Old Name');
  assert.equal(tgOne?.examsCount, 1);
  assert.equal(tgOne?.avgPct, 50);
  assert.equal(ov2.batchComparison[0].submissionCount, 9);
  assert.equal(ov2.batchComparison[0].avgPct, 70);
  assert.equal(ov2.batchComparison[0].passRate, 88);
});

test('OCR endpoint refunds quota when all upstream model calls fail', async () => {
  const { env, db } = await makeEnv({ GEMINI_API_KEY: 'test-gemini-key' });

  const regRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({
        name: 'OCR Teacher',
        email: 'ocrrefund@primequiz.edu',
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const regJson = (await regRes.json()) as { teacher: { id: string } };
  const cookie = sessionCookieHeader(sessionTokenFromResponse(regRes));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('upstream overloaded', { status: 503 });
  try {
    const res = await workerApp.fetch(
      req('/api/teacher/ocr/parse-page', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: TEACHER_ORIGIN,
          Cookie: cookie,
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: JSON.stringify({
          imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64'),
          mimeType: 'image/png',
        }),
      }),
      env
    );
    assert.equal(res.status, 502);

    const quotaRow = await db
      .prepare('SELECT count FROM rate_limits WHERE key = ?')
      .bind(`ocr:day:${regJson.teacher.id}`)
      .first<{ count: number }>();
    assert.equal(quotaRow?.count ?? 0, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
