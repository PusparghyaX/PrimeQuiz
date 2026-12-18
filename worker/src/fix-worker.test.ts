import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import {
  EmailVerificationRequiredError,
  isDeletedTeacherBlocked,
  resolveLinkedTeacherId,
} from './auth/firebase.ts';
import { normalizeParsedQuestions } from './routes/ocr.ts';
import { notifyLiveExams } from './services/examLiveNotify.ts';
import { pruneExpiredRateLimits } from './services/rateLimit.ts';
import { sendTelegramMessage } from './services/telegramBot.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { AuthenticatedTeacher, WorkerEnv } from './types.ts';

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    SESSION_SECRET: 'test-session-secret-at-least-32-chars-long!!',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function registerTeacher(env: WorkerEnv, email: string) {
  const res = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Fix Teacher', email, password: 'strong-password-123' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { teacher: { id: string } };
  return { ...body, token: sessionTokenFromResponse(res) };
}

let examSeq = 0;
async function createExam(
  env: WorkerEnv,
  token: string,
  overrides: Record<string, unknown> = {}
) {
  examSeq += 1;
  const qid = `fq${examSeq}`;
  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: `Fix Exam ${examSeq}`,
        delivery_mode: 'website',
        status: 'published',
        duration_minutes: 30,
        positive_marks: 4,
        negative_marks: 1,
        ...overrides,
      }),
    }),
    env
  );
  assert.equal(examRes.status, 201);
  const { exam } = (await examRes.json()) as {
    exam: { id: string; public_code: string; starts_at: number | null };
  };
  const qRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: qid,
            question_text: '2+2?',
            option_a: '4',
            option_b: '3',
            option_c: '2',
            option_d: '1',
            correct_option: 'A',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(qRes.status, 200);
  return { ...exam, qid };
}

async function createBatch(env: WorkerEnv, token: string) {
  const res = await workerApp.fetch(
    req('/api/teacher/batches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Fix Batch' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const { batch } = (await res.json()) as { batch: { id: string; join_code: string } };
  return batch;
}

test('enroll never hands over another student client id; roster strips it', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'enroll@fix.edu');
  const batch = await createBatch(env, token);

  const enroll = (headers: Record<string, string>, body: unknown) =>
    workerApp.fetch(
      req(`/api/batch/${batch.join_code}/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
      env
    );

  const first = await enroll(
    { 'X-Student-Client-Id': 'web_client_victim_0001' },
    { studentName: 'Same Name', studentRoll: '' }
  );
  assert.equal(first.status, 201);
  const firstBody = (await first.json()) as {
    enrollment: { id: string; student_client_id: string | null };
  };
  assert.equal(firstBody.enrollment.student_client_id, 'web_client_victim_0001');

  // Attacker: same name, empty roll, no client id. Must get a fresh
  // enrollment, never the victim's row or client id.
  const second = await enroll({}, { studentName: 'Same Name', studentRoll: '' });
  assert.equal(second.status, 201);
  const secondBody = (await second.json()) as {
    enrollment: { id: string; student_client_id: string | null };
  };
  assert.notEqual(secondBody.enrollment.id, firstBody.enrollment.id);
  assert.notEqual(secondBody.enrollment.student_client_id, 'web_client_victim_0001');

  // Attacker with own client id + victim name/empty roll also gets own row.
  const third = await enroll(
    { 'X-Student-Client-Id': 'web_client_attacker_01' },
    { studentName: 'Same Name', studentRoll: '' }
  );
  const thirdBody = (await third.json()) as {
    enrollment: { id: string; student_client_id: string | null };
  };
  assert.notEqual(thirdBody.enrollment.id, firstBody.enrollment.id);
  assert.equal(thirdBody.enrollment.student_client_id, 'web_client_attacker_01');

  const rosterRes = await workerApp.fetch(
    req(`/api/teacher/batches/${batch.id}/students`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(rosterRes.status, 200);
  const roster = (await rosterRes.json()) as {
    students: Array<{ student_client_id: string | null }>;
  };
  assert.ok(roster.students.length >= 3);
  assert.ok(roster.students.every((s) => s.student_client_id === null));
});

test('enroll claims only unclaimed teacher-added placeholder by name+roll', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'claim@fix.edu');
  const batch = await createBatch(env, token);
  const addRes = await workerApp.fetch(
    req(`/api/teacher/batches/${batch.id}/students`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Placeholder Kid', studentRoll: 'R-9' }),
    }),
    env
  );
  assert.equal(addRes.status, 201);
  const added = (await addRes.json()) as { enrollment: { id: string } };

  const enrollRes = await workerApp.fetch(
    req(`/api/batch/${batch.join_code}/enroll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_placeholder1',
      },
      body: JSON.stringify({ studentName: 'Placeholder Kid', studentRoll: 'R-9' }),
    }),
    env
  );
  assert.equal(enrollRes.status, 200);
  const body = (await enrollRes.json()) as { enrollment: { id: string } };
  assert.equal(body.enrollment.id, added.enrollment.id);
  const row = db.tables.batch_enrollments.find((e) => e.id === added.enrollment.id);
  assert.equal(row?.student_client_id, 'web_client_placeholder1');
});

test('firebase: unverified cannot link; verified owner clears legacy password; tombstone uid-scoped', async () => {
  const { env, db } = await makeEnv();
  db.tables.teachers.push({
    id: 'tch_legacy',
    email: 'owner@fix.edu',
    password_hash: 'pbkdf2$100000$aa$bb',
    token_version: 3,
    name: 'Owner',
    institute_name: '',
    created_at: 1,
  });
  const base: AuthenticatedTeacher = {
    uid: 'fb-attacker',
    firebaseUid: 'fb-attacker',
    email: 'owner@fix.edu',
    emailVerified: false,
    name: 'Attacker',
    authSource: 'firebase',
  };
  await assert.rejects(
    resolveLinkedTeacherId(env.DB, base),
    EmailVerificationRequiredError
  );

  const verified = { ...base, uid: 'fb-owner', firebaseUid: 'fb-owner', emailVerified: true };
  const linked = await resolveLinkedTeacherId(env.DB, verified);
  assert.equal(linked, 'tch_legacy');
  const row = db.tables.teachers.find((t) => t.id === 'tch_legacy');
  assert.equal(row?.password_hash, '');
  assert.equal(row?.token_version, 4);

  // Tombstone for a deleted row id does not block a verified different uid,
  // and is cleared; the exact deleted uid stays blocked.
  db.tables.deleted_teachers.push(
    { id: 'tch_deleted_row', email: 'gone@fix.edu', deleted_at: 1 },
    { id: 'fb-deleted', email: 'gone2@fix.edu', deleted_at: 1 }
  );
  assert.equal(
    await isDeletedTeacherBlocked(env.DB, {
      uid: 'fb-new',
      firebaseUid: 'fb-new',
      email: 'gone@fix.edu',
      emailVerified: true,
    }),
    false
  );
  assert.equal(
    db.tables.deleted_teachers.some((t) => t.id === 'tch_deleted_row'),
    false
  );
  assert.equal(
    await isDeletedTeacherBlocked(env.DB, {
      uid: 'fb-deleted',
      firebaseUid: 'fb-deleted',
      email: 'gone2@fix.edu',
      emailVerified: true,
    }),
    true
  );
});

test('rate-limit prune never deletes live daily counters', async () => {
  const { env, db } = await makeEnv();
  const now = Date.now();
  db.tables.rate_limits.push(
    { key: 'daily', window_start: now - 12 * 3600_000, count: 199 },
    { key: 'hourly', window_start: now - 30 * 60_000, count: 59 },
    { key: 'ancient', window_start: now - 72 * 3600_000, count: 5 }
  );
  await pruneExpiredRateLimits(env.DB, now);
  const keys = db.tables.rate_limits.map((r) => r.key);
  assert.ok(keys.includes('daily'));
  assert.ok(keys.includes('hourly'));
  assert.ok(!keys.includes('ancient'));
});

test('question edit lock sees submitted/live attempts beyond 50 rows', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'lock@fix.edu');
  const exam = await createExam(env, token);
  const now = Date.now();
  for (let i = 0; i < 60; i += 1) {
    db.tables.attempts.push({
      id: `att_expired_${i}`,
      exam_id: exam.id,
      teacher_id: teacher.id,
      student_type: 'website',
      student_tg_id: null,
      student_client_id: `cli_exp_${i}`,
      student_name: `Expired ${i}`,
      student_roll: '',
      student_username: '',
      session_token_hash: 'x',
      status: 'in_progress',
      attempt_mode: 'ranked',
      answers_json: '{}',
      answers_seq: 0,
      score: 0,
      max_score: 4,
      correct_count: 0,
      wrong_count: 0,
      skipped_count: 0,
      started_at: now - 7200_000,
      expires_at: now - 3600_000,
      submitted_at: null,
      time_taken_seconds: 0,
      auto_submitted: 0,
    });
  }
  db.tables.attempts.push({
    id: 'att_live_beyond_50',
    exam_id: exam.id,
    teacher_id: teacher.id,
    student_type: 'website',
    student_tg_id: null,
    student_client_id: 'cli_live_beyond',
    student_name: 'Live Kid',
    student_roll: '',
    student_username: '',
    session_token_hash: 'x',
    status: 'in_progress',
    attempt_mode: 'ranked',
    answers_json: '{}',
    answers_seq: 0,
    score: 0,
    max_score: 4,
    correct_count: 0,
    wrong_count: 0,
    skipped_count: 0,
    started_at: now,
    expires_at: now + 3600_000,
    submitted_at: null,
    time_taken_seconds: 0,
    auto_submitted: 0,
  });
  const res = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: 'newq1',
            question_text: '1+1?',
            option_a: '2',
            option_b: '3',
            option_c: '4',
            option_d: '5',
            correct_option: 'A',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(res.status, 409);
});

test('finalize does not overwrite a newer autosave (answers_seq guard)', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'seq@fix.edu');
  const exam = await createExam(env, token);
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_seq_00001',
      },
      body: JSON.stringify({ studentName: 'Seq Kid', studentRoll: 'S1' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };

  // Simulate a concurrent autosave landing between submit-read and
  // finalize-update: intercept the first finalize UPDATE and bump the
  // stored answers/seq to the correct answer first.
  const realDb = env.DB;
  let injected = false;
  env.DB = {
    prepare(query: string) {
      const stmt = realDb.prepare(query);
      if (!injected && query.includes('UPDATE attempts SET') && query.includes('answers_seq <=')) {
        injected = true;
        const row = db.tables.attempts.find((a) => a.id === started.attemptId);
        if (row) {
          row.answers_json = JSON.stringify({ [exam.qid]: 'A' });
          row.answers_seq = 99;
        }
      }
      return stmt;
    },
    batch: (stmts) => realDb.batch(stmts),
  } as WorkerEnv['DB'];

  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: started.sessionToken,
        answers: { [exam.qid]: 'B' },
        seq: 1,
      }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  const body = (await submitRes.json()) as { scorecard: { score: number } };
  // Newer autosave (correct) graded, not the stale submit payload.
  assert.equal(body.scorecard.score, 4);
});

test('concurrent ranked starts create one attempt; reopen anchors ended exam; settings lock', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'reopen@fix.edu');
  const exam = await createExam(env, token);

  const start = () =>
    workerApp.fetch(
      req(`/api/exam/${exam.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'web_client_race_0001',
        },
        body: JSON.stringify({ studentName: 'Race Kid', studentRoll: 'RC1' }),
      }),
      env
    );
  const [r1, r2] = await Promise.all([start(), start()]);
  assert.ok([200, 201].includes(r1.status));
  assert.ok([200, 201].includes(r2.status));
  assert.equal(db.tables.attempts.filter((a) => a.exam_id === exam.id).length, 1);

  // End the exam by moving its start into the past (duration elapsed).
  const row = db.tables.exams.find((e) => e.id === exam.id);
  assert.ok(row);
  const oldStart = Date.now() - 2 * 3600_000;
  row.starts_at = oldStart;
  row.ends_at = null;
  row.live_notified_at = Date.now();
  row.results_notified_at = Date.now();

  // Plain title edit must NOT reopen.
  const titleRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Ended Exam' }),
    }),
    env
  );
  assert.equal(titleRes.status, 200);
  assert.equal(row.starts_at, oldStart);

  // Saving metadata/schedule with status=published on an auto-ended exam without reopen: true must NOT reopen.
  const preservedEndRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'published', starts_at: null, ends_at: null }),
    }),
    env
  );
  assert.equal(preservedEndRes.status, 200);
  assert.equal(row.starts_at, oldStart);

  // Explicit transition from closed -> published without reopen: true returns 409 REOPEN_REQUIRED.
  row.status = 'closed';
  const blockedReopenRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'published', starts_at: null, ends_at: null }),
    }),
    env
  );
  assert.equal(blockedReopenRes.status, 409);
  assert.equal(row.status, 'closed');

  // Explicit reopen: true reopens anchored at now and clears notification/rank state.
  const reopenRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'published',
        starts_at: null,
        ends_at: null,
        reopen: true,
      }),
    }),
    env
  );
  assert.equal(reopenRes.status, 200);
  assert.ok(Math.abs((row.starts_at as number) - Date.now()) < 60_000);
  assert.equal(row.live_notified_at, null);
  assert.equal(row.results_notified_at, null);

  // Settings lock: submit the attempt, then marks change is refused.
  const attempt = db.tables.attempts.find((a) => a.exam_id === exam.id);
  assert.ok(attempt);
  attempt.status = 'submitted';
  attempt.submitted_at = Date.now();
  const lockRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ positive_marks: 10 }),
    }),
    env
  );
  assert.equal(lockRes.status, 409);
  const title2 = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Still Renamable' }),
    }),
    env
  );
  assert.equal(title2.status, 200);
});

test('practice attempt expires after resume window and can restart', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'practice@fix.edu');
  const past = Date.now() - 2 * 3600_000;
  const exam = await createExam(env, token, { starts_at: past });
  const start = () =>
    workerApp.fetch(
      req(`/api/exam/${exam.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'web_client_practice1',
        },
        body: JSON.stringify({ studentName: 'Practice Kid', studentRoll: 'P1' }),
      }),
      env
    );
  const first = await start();
  assert.equal(first.status, 201);
  const firstBody = (await first.json()) as { attemptId: string; attemptMode: string };
  assert.equal(firstBody.attemptMode, 'practice');

  const row = db.tables.attempts.find((a) => a.id === firstBody.attemptId);
  assert.ok(row);
  row.expires_at = Date.now() - 8 * 24 * 3600_000;

  const second = await start();
  assert.equal(second.status, 201);
  const secondBody = (await second.json()) as { attemptId: string };
  assert.notEqual(secondBody.attemptId, firstBody.attemptId);
  assert.equal(row.status, 'submitted');
});

test('webhook fails closed without secret; CORS localhost not blanket-allowed; body cap', async () => {
  const { env } = await makeEnv();
  const noSecretEnv = { ...env, SESSION_SECRET: undefined, TELEGRAM_WEBHOOK_SECRET: undefined };
  const wh = await workerApp.fetch(
    req('/api/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { text: '/start', chat: { id: 1 } } }),
    }),
    noSecretEnv
  );
  assert.equal(wh.status, 503);

  const cors = await workerApp.fetch(
    req('/api/health', { headers: { Origin: 'http://localhost:5173' } }),
    env
  );
  assert.notEqual(cors.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const corsDev = await workerApp.fetch(
    req('/api/health', { headers: { Origin: 'http://localhost:5173' } }),
    { ...env, ALLOWED_ORIGINS: 'http://localhost:5173' }
  );
  assert.equal(corsDev.headers.get('access-control-allow-origin'), 'http://localhost:5173');

  const big = await workerApp.fetch(
    req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '99999999' },
      body: JSON.stringify({ email: 'a@b.edu', password: 'x' }),
    }),
    env
  );
  assert.equal(big.status, 413);
});

test('OCR validation happens before quota; diagram boxes clamped', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'ocr@fix.edu');
  const rateRowsBefore = db.tables.rate_limits.length;
  const res = await workerApp.fetch(
    req('/api/teacher/ocr/parse-page', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: 'not!!base64', mimeType: 'image/png' }),
    }),
    env
  );
  assert.equal(res.status, 400);
  assert.equal(db.tables.rate_limits.length, rateRowsBefore);

  const questions = normalizeParsedQuestions({
    questions: [
      {
        question_text: 'Q',
        option_a: '1',
        option_b: '2',
        option_c: '3',
        option_d: '4',
        correct_option: 'A',
        diagrams: [
          { box_2d: [2000, 2000, 3000, 3000], target: 'question' },
          { box_2d: [-500, 0, 500, 2000], target: 'question' },
        ],
      },
    ],
  });
  assert.equal(questions[0].diagrams.length, 1);
  const box = questions[0].diagrams[0].box_2d;
  assert.ok(box.every((n) => n >= 0 && n <= 1000));
});

test('telegram send retries 429/5xx; live notify unclaims on total failure', async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const fetchFn = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ parameters: { retry_after: 1 } }), { status: 429 });
    }
    if (calls === 2) return new Response('{}', { status: 500 });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const result = await sendTelegramMessage({
    botToken: 'tok',
    chatId: '1',
    text: 'hi',
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 3);
  assert.equal(sleeps[0], 1000);

  // All sends fail -> claim released for next cron.
  const now = Date.now();
  let claimedAt: number | null = null;
  const exam = {
    id: 'exam1',
    batch_id: 'batch1',
    public_code: 'ABC12345',
    title: 'T',
    status: 'published',
    starts_at: now - 1000,
    ends_at: now + 3600_000,
    duration_minutes: 60,
    created_at: now - 1000,
    live_notified_at: null,
    batch_name: 'B',
  };
  const db = {
    prepare(query: string) {
      return {
        bind(...args: unknown[]) {
          (this as { args?: unknown[] }).args = args;
          return this;
        },
        async run() {
          if (query.includes('SET live_notified_at = ?')) {
            if (claimedAt !== null) return { results: [], success: true, meta: { changes: 0 } };
            claimedAt = now;
            return { results: [], success: true, meta: { changes: 1 } };
          }
          if (query.includes('SET live_notified_at = NULL')) {
            claimedAt = null;
            return { results: [], success: true, meta: { changes: 1 } };
          }
          return { results: [], success: true, meta: { changes: 0 } };
        },
        async all() {
          if (query.includes('FROM exams e')) {
            return { results: claimedAt === null ? [exam] : [], success: true, meta: {} };
          }
          return { results: [{ student_tg_id: '111' }], success: true, meta: {} };
        },
        async first() {
          return null;
        },
      };
    },
    async batch() {
      return [];
    },
  };
  const failFetch = (async () => new Response('{}', { status: 500 })) as typeof fetch;
  const outcome = await notifyLiveExams(
    { DB: db, BOT_TOKEN: 'tok', STUDENT_APP_URL: 'https://primequiz-student.pages.dev' } as WorkerEnv,
    { now, fetchFn: failFetch, sleep: async () => undefined }
  );
  assert.equal(outcome.messagesFailed, 1);
  assert.equal(outcome.examsNotified, 0);
  assert.equal(claimedAt, null);
});

test('leaderboard returns own rank beyond top 50 with true total', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'lb@fix.edu');
  const past = Date.now() - 2 * 3600_000;
  const exam = await createExam(env, token, { starts_at: past });
  const now = Date.now();
  for (let i = 0; i < 55; i += 1) {
    db.tables.attempts.push({
      id: `att_lb_${i}`,
      exam_id: exam.id,
      teacher_id: teacher.id,
      student_type: 'website',
      student_tg_id: null,
      student_client_id: `cli_lb_${i}`,
      student_name: `Student ${i}`,
      student_roll: `R${i}`,
      student_username: '',
      session_token_hash: 'x',
      status: 'submitted',
      attempt_mode: 'ranked',
      answers_json: '{}',
      answers_seq: 1,
      score: 100 - i,
      max_score: 100,
      correct_count: 1,
      wrong_count: 0,
      skipped_count: 0,
      started_at: past,
      expires_at: past + 1800_000,
      submitted_at: past + 600_000 + i,
      time_taken_seconds: 600,
      auto_submitted: 0,
    });
  }
  db.tables.attempts.push({
    id: 'att_lb_own',
    exam_id: exam.id,
    teacher_id: teacher.id,
    student_type: 'website',
    student_tg_id: null,
    student_client_id: 'web_client_lb_own_01',
    student_name: 'Own Kid',
    student_roll: 'Rown',
    student_username: '',
    session_token_hash: 'x',
    status: 'submitted',
    attempt_mode: 'ranked',
    answers_json: '{}',
    answers_seq: 1,
    score: 1,
    max_score: 100,
    correct_count: 0,
    wrong_count: 1,
    skipped_count: 0,
    started_at: past,
    expires_at: past + 1800_000,
    submitted_at: now,
    time_taken_seconds: 900,
    auto_submitted: 0,
  });
  const res = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/leaderboard`, {
      headers: { 'X-Student-Client-Id': 'web_client_lb_own_01' },
    }),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    leaderboard: unknown[];
    totalSubmitted: number;
    ownRank: { rank: number } | null;
  };
  assert.equal(body.leaderboard.length, 50);
  assert.equal(body.totalSubmitted, 56);
  assert.equal(body.ownRank?.rank, 56);
});
