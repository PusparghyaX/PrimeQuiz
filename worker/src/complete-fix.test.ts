import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { processMediaCleanupOutbox } from './services/mediaCleanup.ts';
import { formatExamEndTime } from './services/examLiveNotify.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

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
  return { env, db, bucket };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function registerTeacher(env: WorkerEnv, email: string) {
  const res = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Teacher', email, password: 'strong-password-123' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { teacher: { id: string } };
  return { ...body, token: sessionTokenFromResponse(res) };
}

async function createExamWithQuestion(
  env: WorkerEnv,
  token: string,
  overrides: Record<string, unknown> = {}
) {
  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Complete Fix Exam',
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
  const { exam } = (await examRes.json()) as { exam: { id: string; public_code: string } };
  const qRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: `q-${exam.id}-1`,
            question_text: 'What is 5 + 5?',
            option_a: '10',
            option_b: '11',
            option_c: '9',
            option_d: '12',
            correct_option: 'A',
            explanation: '5 + 5 = 10',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(qRes.status, 200);
  return exam;
}

test('Issue 1: snapshot grading is immune to later question edits and revision race returns 409', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue1@test.edu');
  const exam = await createExamWithQuestion(env, token);

  // Start attempt -> captures immutable attempt_question_snapshots
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_issue1_001',
      },
      body: JSON.stringify({ studentName: 'Ananya', studentRoll: 'R101' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as {
    attemptId: string;
    sessionToken: string;
    questions: Array<{ id: string }>;
  };
  const qId = started.questions[0].id;

  // Even if the live questions row is altered or deleted directly in DB,
  // submission MUST still grade against the attempt's snapshot!
  await db
    .prepare('UPDATE questions SET correct_option = ?, option_a = ? WHERE id = ?')
    .bind('D', 'Mutated', qId)
    .run();

  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Attempt-Token': started.sessionToken,
      },
      body: JSON.stringify({ answers: { [qId]: 'A' } }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  const submitted = (await submitRes.json()) as {
    scorecard: { score: number; correctCount: number };
  };
  assert.equal(submitted.scorecard.correctCount, 1);
  assert.equal(submitted.scorecard.score, 4);

  // Controlled interleaving: bump questions_revision after questions read so start sees mismatch
  const exam2 = await createExamWithQuestion(env, token, { title: 'Race Exam' });
  const origPrepare = db.prepare.bind(db);
  let bumped = false;
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    const stmt = origPrepare(sql);
    if (!bumped && sql.includes('FROM questions') && sql.includes('ORDER BY order_index')) {
      const origAll = stmt.all.bind(stmt);
      stmt.all = (async (...args: unknown[]) => {
        const res = await origAll(...(args as []));
        bumped = true;
        await origPrepare(
          'UPDATE exams SET question_revision = question_revision + 1 WHERE id = ?'
        )
          .bind(exam2.id)
          .run();
        return res;
      }) as typeof stmt.all;
    }
    return stmt;
  }) as typeof db.prepare;

  try {
    const raceRes = await workerApp.fetch(
      req(`/api/exam/${exam2.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': 'web_client_issue1_002',
        },
        body: JSON.stringify({ studentName: 'Rohan', studentRoll: 'R102' }),
      }),
      env
    );
    assert.equal(raceRes.status, 409);
    const body = (await raceRes.json()) as { code?: string };
    assert.equal(body.code, 'EXAM_QUESTIONS_UPDATED');
  } finally {
    (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
  }
});

test('Issue 3: practice attempt past expires_at within 7-day window locks grading fields but allows title edit', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue3@test.edu');
  const exam = await createExamWithQuestion(env, token, {
    status: 'closed',
    allow_practice_after_close: true,
  });

  // Start practice attempt
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_issue3_001',
      },
      body: JSON.stringify({ studentName: 'Practice Stu', studentRoll: 'P1', mode: 'practice' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const { attemptId } = (await startRes.json()) as { attemptId: string };

  // Move expires_at into the past (1 hour ago), still well inside the 7-day practice resume window
  const oneHourAgo = Date.now() - 3_600_000;
  await db
    .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
    .bind(oneHourAgo, attemptId)
    .run();

  // Grading-field edit (positive_marks) MUST be blocked with 409
  const blockedRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ positive_marks: 10 }),
    }),
    env
  );
  assert.equal(blockedRes.status, 409);

  // Non-grading metadata edit (title) MUST succeed with 200
  const allowedRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Practice Exam' }),
    }),
    env
  );
  assert.equal(allowedRes.status, 200);
});

test('Issue 6: cross-teacher media reference is rejected with 403 and legacy shared media survives first delete', async () => {
  const { env, db, bucket } = await makeEnv();
  const teacherA = await registerTeacher(env, 'ownerA@test.edu');
  const teacherB = await registerTeacher(env, 'ownerB@test.edu');

  // Teacher A uploads a diagram via JSON base64
  const b64 = Buffer.from(TINY_PNG).toString('base64');
  const upRes = await workerApp.fetch(
    req('/api/teacher/media/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${teacherA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${b64}` }),
    }),
    env
  );
  assert.equal(upRes.status, 201);
  const { url: mediaUrl, key: mediaKey } = (await upRes.json()) as { url: string; key: string };

  const examA1 = await createExamWithQuestion(env, teacherA.token, { title: 'Exam A1' });
  const examA2 = await createExamWithQuestion(env, teacherA.token, { title: 'Exam A2' });
  const examB = await createExamWithQuestion(env, teacherB.token, { title: 'Exam B' });

  // Teacher B tries to attach Teacher A's media URL -> 403
  const forbiddenRes = await workerApp.fetch(
    req(`/api/teacher/exams/${examB.id}/questions`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${teacherB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        questions: [
          {
            id: 'qb-hijack',
            question_text: 'Hijack test',
            question_diagram_url: mediaUrl,
            option_a: '1',
            option_b: '2',
            option_c: '3',
            option_d: '4',
            correct_option: 'A',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(forbiddenRes.status, 403);

  // Simulate legacy shared reference in DB (Exam A1, Exam A2, and Exam B all reference mediaUrl)
  await db
    .prepare('UPDATE questions SET question_diagram_url = ? WHERE exam_id IN (?, ?, ?)')
    .bind(mediaUrl, examA1.id, examA2.id, examB.id)
    .run();

  // Teacher A deletes Exam A1 -> media object MUST survive because Exam A2 & Exam B still reference it
  const delA1 = await workerApp.fetch(
    req(`/api/teacher/exams/${examA1.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${teacherA.token}` },
    }),
    env
  );
  assert.equal(delA1.status, 200);
  assert.ok(await bucket.get(mediaKey), 'shared media must survive while another exam references it');

  // Teacher B deletes Exam B -> media MUST still survive (Teacher B cannot delete Teacher A's object, and Exam A2 still references it)
  const delB = await workerApp.fetch(
    req(`/api/teacher/exams/${examB.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${teacherB.token}` },
    }),
    env
  );
  assert.equal(delB.status, 200);
  assert.ok(await bucket.get(mediaKey), 'media must survive while Exam A2 still references it');

  // Teacher A deletes Exam A2 -> last reference gone and owner deletes -> media object is removed
  const delA2 = await workerApp.fetch(
    req(`/api/teacher/exams/${examA2.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${teacherA.token}` },
    }),
    env
  );
  assert.equal(delA2.status, 200);
  assert.equal(await bucket.get(mediaKey), null, 'media must be deleted once owner removes last reference');
});

test('Issue 10: /api/teacher/results pagination & truncated metadata + CSV export truncation header', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue10@test.edu');
  const exam = await createExamWithQuestion(env, token);

  // Create 3 submitted attempts
  for (let i = 1; i <= 3; i++) {
    const s = await workerApp.fetch(
      req(`/api/exam/${exam.public_code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Student-Client-Id': `web_client_p10_00${i}`,
        },
        body: JSON.stringify({ studentName: `Student ${i}`, studentRoll: `R${i}` }),
      }),
      env
    );
    const { attemptId, sessionToken, questions } = (await s.json()) as {
      attemptId: string;
      sessionToken: string;
      questions: Array<{ id: string }>;
    };
    await workerApp.fetch(
      req(`/api/attempts/${attemptId}/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Attempt-Token': sessionToken,
        },
        body: JSON.stringify({ answers: { [questions[0].id]: 'A' } }),
      }),
      env
    );
  }

  const page1Res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&limit=2&offset=0`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(page1Res.status, 200);
  const page1 = (await page1Res.json()) as {
    results: unknown[];
    truncated: boolean;
    returnedCount: number;
    nextOffset: number | null;
  };
  assert.equal(page1.results.length, 2);
  assert.equal(page1.truncated, true);
  assert.equal(page1.returnedCount, 2);
  assert.equal(page1.nextOffset, 2);

  const page2Res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&limit=2&offset=2`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const page2 = (await page2Res.json()) as {
    results: unknown[];
    truncated: boolean;
    nextOffset: number | null;
  };
  assert.equal(page2.results.length, 1);
  assert.equal(page2.truncated, false);
  assert.equal(page2.nextOffset, null);

  const csvRes = await workerApp.fetch(
    req(`/api/teacher/results/export?examId=${exam.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get('X-Results-Truncated'), 'false');
  assert.equal(csvRes.headers.get('X-Results-Returned'), '3');
});

test('Issue 12: CORS permits prod & project preview subdomains and rejects unrelated pages.dev origins', async () => {
  const { env } = await makeEnv();

  const checkOrigin = async (origin: string) => {
    const res = await workerApp.fetch(
      req('/api/health', {
        method: 'GET',
        headers: { Origin: origin },
      }),
      env
    );
    return res.headers.get('Access-Control-Allow-Origin');
  };

  assert.equal(
    await checkOrigin('https://primequiz-teacher.pages.dev'),
    'https://primequiz-teacher.pages.dev'
  );
  assert.equal(
    await checkOrigin('https://abc123.primequiz-teacher.pages.dev'),
    'https://abc123.primequiz-teacher.pages.dev'
  );
  assert.equal(
    await checkOrigin('https://pr-9.primequiz-student.pages.dev'),
    'https://pr-9.primequiz-student.pages.dev'
  );
  assert.equal(await checkOrigin('https://evil.pages.dev'), null);
  assert.equal(await checkOrigin('https://evil-primequiz-teacher.pages.dev'), null);
});

test('Issue 13: oversized multipart upload without Content-Length is rejected 413; valid PNG multipart succeeds', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue13@test.edu');

  // Valid PNG multipart
  const validForm = new FormData();
  validForm.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'diagram.png');
  const okRes = await workerApp.fetch(
    req('/api/teacher/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: validForm,
    }),
    env
  );
  assert.equal(okRes.status, 201);

  // Oversized multipart body (> 6 MB) streamed without Content-Length header
  const boundary = '----PrimeQuizBoundaryTest';
  const bigChunk = new Uint8Array(7 * 1024 * 1024);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="huge.png"\r\nContent-Type: image/png\r\n\r\n`
        )
      );
      controller.enqueue(bigChunk);
      controller.enqueue(new TextEncoder().encode(`\r\n--${boundary}--\r\n`));
      controller.close();
    },
  });
  const bigReq = new Request('http://localhost/api/teacher/media/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: stream,
    // @ts-expect-error duplex is required by undici for ReadableStream request bodies
    duplex: 'half',
  });
  const bigRes = await workerApp.fetch(bigReq, env);
  assert.equal(bigRes.status, 413);
});

test('Issue 14: failed R2 delete queues media_cleanup_outbox and scheduled retry succeeds', async () => {
  const { env, db, bucket } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue14@test.edu');

  const b64 = Buffer.from(TINY_PNG).toString('base64');
  const upRes = await workerApp.fetch(
    req('/api/teacher/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${b64}` }),
    }),
    env
  );
  const { url: mediaUrl, key: mediaKey } = (await upRes.json()) as { url: string; key: string };

  const exam = await createExamWithQuestion(env, token);
  await db
    .prepare('UPDATE questions SET question_diagram_url = ? WHERE exam_id = ?')
    .bind(mediaUrl, exam.id)
    .run();

  // Force bucket.delete to fail once
  const origDelete = bucket.delete.bind(bucket);
  let failDeletes = true;
  (bucket as unknown as { delete: typeof bucket.delete }).delete = (async (keys: string | string[]) => {
    if (failDeletes) throw new Error('Simulated R2 outage');
    return origDelete(keys);
  }) as typeof bucket.delete;

  const delRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(delRes.status, 200);
  const delBody = (await delRes.json()) as { deleted: boolean; cleanupPending?: boolean; cleanupFailedCount?: number };
  assert.equal(delBody.deleted, true);
  assert.equal(delBody.cleanupPending, true);
  assert.equal(delBody.cleanupFailedCount, 1);

  // Verify outbox row exists
  const outboxBefore = await db
    .prepare('SELECT key FROM media_cleanup_outbox WHERE key = ?')
    .bind(mediaKey)
    .first<{ key: string }>();
  assert.equal(outboxBefore?.key, mediaKey);

  // Restore R2 and force next_retry_at into the past, then run outbox processor
  failDeletes = false;
  await db
    .prepare('UPDATE media_cleanup_outbox SET next_retry_at = ? WHERE key = ?')
    .bind(0, mediaKey)
    .run();
  const stats = await processMediaCleanupOutbox(env, { now: Date.now() });
  assert.equal(stats.deleted, 1);
  assert.equal(await bucket.get(mediaKey), null);

  const outboxAfter = await db
    .prepare('SELECT key FROM media_cleanup_outbox WHERE key = ?')
    .bind(mediaKey)
    .first<{ key: string }>();
  assert.equal(outboxAfter, null);
});

test('Issue 15: /student/results computes ranks accurately in O(1) query count across many exams', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue15@test.edu');
  const clientId = 'web_client_issue15_main';

  // Create 5 exams and submit attempts for main student + competitor
  for (let i = 0; i < 5; i++) {
    const exam = await createExamWithQuestion(env, token, { title: `Batch Exam ${i}` });
    const s1 = await workerApp.fetch(
      req(`/api/exam/${exam.public_code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': clientId },
        body: JSON.stringify({ studentName: 'Main Student', studentRoll: 'M1' }),
      }),
      env
    );
    const d1 = (await s1.json()) as {
      attemptId: string;
      sessionToken: string;
      questions: Array<{ id: string }>;
    };
    await workerApp.fetch(
      req(`/api/attempts/${d1.attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Attempt-Token': d1.sessionToken },
        body: JSON.stringify({ answers: { [d1.questions[0].id]: 'B' } }), // wrong -> -1
      }),
      env
    );

    const s2 = await workerApp.fetch(
      req(`/api/exam/${exam.public_code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': `web_client_comp_${i}` },
        body: JSON.stringify({ studentName: 'Top Student', studentRoll: `T${i}` }),
      }),
      env
    );
    const d2 = (await s2.json()) as {
      attemptId: string;
      sessionToken: string;
      questions: Array<{ id: string }>;
    };
    await workerApp.fetch(
      req(`/api/attempts/${d2.attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Attempt-Token': d2.sessionToken },
        body: JSON.stringify({ answers: { [d2.questions[0].id]: 'A' } }), // correct -> +4
      }),
      env
    );
    // Close the exam so ranks are published
    await db
      .prepare('UPDATE exams SET status = ? WHERE id = ?')
      .bind('closed', exam.id)
      .run();
  }

  // Count SQL prepare calls for /api/student/results
  let queryCount = 0;
  const origPrepare = db.prepare.bind(db);
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    queryCount += 1;
    return origPrepare(sql);
  }) as typeof db.prepare;

  try {
    const res = await workerApp.fetch(
      req('/api/student/results', {
        headers: { 'X-Student-Client-Id': clientId },
      }),
      env
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      results: Array<{ scorecard: { rank: number | null; totalSubmitted: number } }>;
    };
    assert.equal(body.results.length, 5);
    for (const r of body.results) {
      assert.equal(r.scorecard.rank, 2, 'Main student scored lower than Top Student, so rank must be 2');
      assert.equal(r.scorecard.totalSubmitted, 2);
    }
    // O(1) batched query count (definitely NOT 1 + 2*5 = 11+ queries!)
    assert.ok(queryCount <= 5, `Expected O(1) query count (<= 5), saw ${queryCount}`);
  } finally {
    (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
  }
});

test('Issue 18: practice remainingSeconds is persisted on PATCH and restored on resume after nominal expiry', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue18@test.edu');
  const exam = await createExamWithQuestion(env, token, {
    status: 'closed',
    allow_practice_after_close: true,
    duration_minutes: 30,
  });

  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_issue18_001',
      },
      body: JSON.stringify({ studentName: 'Practice Timer', studentRoll: 'PT1', mode: 'practice' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as {
    attemptId: string;
    sessionToken: string;
    questions: Array<{ id: string }>;
  };

  // Save remainingSeconds = 915 via PATCH /save
  const patchRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/save`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Attempt-Token': started.sessionToken,
      },
      body: JSON.stringify({
        answers: { [started.questions[0].id]: 'A' },
        remainingSeconds: 915,
      }),
    }),
    env
  );
  assert.equal(patchRes.status, 200);

  // Push nominal expires_at into the past, then resume
  await db
    .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
    .bind(Date.now() - 120_000, started.attemptId)
    .run();

  const resumeRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_issue18_001',
      },
      body: JSON.stringify({ studentName: 'Practice Timer', studentRoll: 'PT1', mode: 'practice' }),
    }),
    env
  );
  assert.equal(resumeRes.status, 200);
  const resumed = (await resumeRes.json()) as {
    resumed: boolean;
    remainingSeconds: number | null;
  };
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.remainingSeconds, 915);
});

test('Issue 22: /student/results/validate enforces identity/token ownership', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'issue22@test.edu');
  const exam = await createExamWithQuestion(env, token);

  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_owner_22',
      },
      body: JSON.stringify({ studentName: 'Owner', studentRoll: '22' }),
    }),
    env
  );
  const started = (await startRes.json()) as {
    attemptId: string;
    sessionToken: string;
    questions: Array<{ id: string }>;
  };
  await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Attempt-Token': started.sessionToken },
      body: JSON.stringify({ answers: { [started.questions[0].id]: 'A' } }),
    }),
    env
  );

  // Unrelated client probing attemptId -> empty list
  const probeRes = await workerApp.fetch(
    req('/api/student/results/validate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_stranger_99',
      },
      body: JSON.stringify({ attemptIds: [started.attemptId] }),
    }),
    env
  );
  assert.equal(probeRes.status, 200);
  const probeBody = (await probeRes.json()) as { existingAttemptIds: string[] };
  assert.deepEqual(probeBody.existingAttemptIds, []);

  // Matching client succeeds
  const ownerRes = await workerApp.fetch(
    req('/api/student/results/validate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_owner_22',
      },
      body: JSON.stringify({ attemptIds: [started.attemptId] }),
    }),
    env
  );
  const ownerBody = (await ownerRes.json()) as { existingAttemptIds: string[] };
  assert.deepEqual(ownerBody.existingAttemptIds, [started.attemptId]);

  // Valid attemptToken also succeeds even without X-Student-Client-Id
  const tokenRes = await workerApp.fetch(
    req('/api/student/results/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attemptIds: [started.attemptId],
        attemptTokens: { [started.attemptId]: started.sessionToken },
      }),
    }),
    env
  );
  const tokenBody = (await tokenRes.json()) as { existingAttemptIds: string[] };
  assert.deepEqual(tokenBody.existingAttemptIds, [started.attemptId]);
});

test('Issue 23 & 25: notification timezone formatting, 401 on malformed Bearer, non-colliding web identities, and solutions gating', async () => {
  const { env } = await makeEnv();
  const sampleMs = Date.UTC(2026, 5, 15, 12, 0, 0);
  const ist = formatExamEndTime(sampleMs, 'Asia/Kolkata');
  const ny = formatExamEndTime(sampleMs, 'America/New_York');
  assert.notEqual(ist, ny);
  assert.ok(/5:30 PM/.test(ist), ist);
  assert.ok(!ist.includes('IST'), ist);
  assert.ok(/8:00 AM/.test(ny), ny);

  // Malformed Bearer token must return 401, never 503
  const badAuthRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      headers: { Authorization: 'Bearer not-a-valid-jwt-token' },
    }),
    env
  );
  assert.equal(badAuthRes.status, 401);

  // Two web students with identical name and no roll but different clientIds must not collide
  const { token } = await registerTeacher(env, 'issue25@test.edu');
  const exam = await createExamWithQuestion(env, token, { show_solutions_after: false });

  const sA = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': 'web_client_same_a' },
      body: JSON.stringify({ studentName: 'Same Name', studentRoll: '' }),
    }),
    env
  );
  const sB = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': 'web_client_same_b' },
      body: JSON.stringify({ studentName: 'Same Name', studentRoll: '' }),
    }),
    env
  );
  assert.equal(sA.status, 201);
  assert.equal(sB.status, 201);
  const dA = (await sA.json()) as { attemptId: string; sessionToken: string };
  const dB = (await sB.json()) as { attemptId: string; sessionToken: string };
  assert.notEqual(dA.attemptId, dB.attemptId);

  // Submit A and verify solutions do NOT leak when show_solutions_after = 0
  const subA = await workerApp.fetch(
    req(`/api/attempts/${dA.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Attempt-Token': dA.sessionToken },
      body: JSON.stringify({ answers: {} }),
    }),
    env
  );
  assert.equal(subA.status, 200);
  const revA = await workerApp.fetch(
    req(`/api/attempts/${dA.attemptId}/review`, {
      headers: { 'X-Attempt-Token': dA.sessionToken },
    }),
    env
  );
  assert.equal(revA.status, 200);
  const revBody = (await revA.json()) as {
    exam: { show_solutions_after: boolean };
    solutions: unknown;
  };
  assert.equal(revBody.exam.show_solutions_after, false);
  assert.equal(revBody.solutions, null, 'solutions must not leak when show_solutions_after = 0');
});
