import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import {
  deleteMediaKeys,
  findReferencedMediaKeys,
  safeTeacherMediaPrefix,
} from './services/mediaCleanup.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import type { WorkerEnv } from './types.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    SESSION_SECRET: 'test-session-secret-for-audit-recheck',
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
  const token = sessionTokenFromResponse(res);
  const body = (await res.json()) as { teacher: { id: string } };
  return { token, teacher: body.teacher };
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
        title: 'Recheck Exam',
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
  const qRes = await putQuestions(env, token, exam.id, 'What is 5 + 5?');
  assert.equal(qRes.status, 200);
  return exam;
}

function putQuestions(env: WorkerEnv, token: string, examId: string, text: string) {
  return workerApp.fetch(
    req(`/api/teacher/exams/${examId}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: `q-${examId}-1`,
            question_text: text,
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
}

function startExam(env: WorkerEnv, publicCode: string, clientId: string) {
  return workerApp.fetch(
    req(`/api/exam/${publicCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': clientId },
      body: JSON.stringify({ studentName: 'Race Student', studentRoll: 'R1' }),
    }),
    env
  );
}

test('recheck 1a: student start commits before teacher replacement, teacher claim loses with 409', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'race-a@test.edu');
  const exam = await createExamWithQuestion(env, token);

  const before = await db
    .prepare('SELECT question_revision, question_write_claim FROM exams WHERE id = ?')
    .bind(exam.id)
    .first<{ question_revision: number; question_write_claim: string | null }>();

  // Pause the teacher replacement after its advisory lock check (which
  // passes, no attempts yet) but before its atomic claim batch, let the
  // student start pass the revision guard and commit, then release the
  // teacher. The claim must now fail instead of replacing questions
  // under the live attempt.
  let releaseTeacher!: () => void;
  let teacherPaused!: () => void;
  const paused = new Promise<void>((resolve) => {
    teacherPaused = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    releaseTeacher = resolve;
  });
  const origPrepare = db.prepare.bind(db);
  let pauseArmed = true;
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    const stmt = origPrepare(sql);
    if (
      pauseArmed &&
      sql.includes('question_diagram_url') &&
      sql.includes('FROM questions WHERE exam_id IN')
    ) {
      pauseArmed = false;
      const origAll = stmt.all.bind(stmt);
      stmt.all = (async (...args: unknown[]) => {
        const res = await origAll(...(args as []));
        teacherPaused();
        await gate;
        return res;
      }) as typeof stmt.all;
    }
    return stmt;
  }) as typeof db.prepare;

  try {
    const teacherPromise = putQuestions(env, token, exam.id, 'Edited during race?');
    await paused;

    const startRes = await startExam(env, exam.public_code, 'web_client_race_a');
    assert.equal(startRes.status, 201, 'student start must win the race');

    releaseTeacher();
    const teacherRes = await teacherPromise;
    assert.equal(teacherRes.status, 409, 'teacher replacement must lose the race');
  } finally {
    releaseTeacher();
    (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
  }

  const questions = await db
    .prepare('SELECT question_text FROM questions WHERE exam_id = ?')
    .bind(exam.id)
    .all<{ question_text: string }>();
  assert.deepEqual(
    questions.results.map((q) => q.question_text),
    ['What is 5 + 5?'],
    'questions must be untouched after the lost claim'
  );
  const after = await db
    .prepare('SELECT question_revision, question_write_claim FROM exams WHERE id = ?')
    .bind(exam.id)
    .first<{ question_revision: number; question_write_claim: string | null }>();
  assert.equal(after?.question_revision, before?.question_revision);
  assert.equal(after?.question_write_claim ?? null, null);
});

test('recheck 1b: teacher replacement commits first, stale student start gets EXAM_QUESTIONS_UPDATED', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'race-b@test.edu');

  // Both insert branches: single ranked attempt claim and the
  // allow-multiple/practice conditional insert.
  for (const overrides of [{}, { allow_multiple_attempts: true }]) {
    const exam = await createExamWithQuestion(env, token, overrides);
    const origPrepare = db.prepare.bind(db);
    let swapped = false;
    (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      if (!swapped && sql.includes('FROM questions') && sql.includes('ORDER BY order_index')) {
        const origAll = stmt.all.bind(stmt);
        stmt.all = (async (...args: unknown[]) => {
          const res = await origAll(...(args as []));
          swapped = true;
          // Teacher commits a full replacement after the student loaded
          // the old questions/revision but before the attempt insert.
          const putRes = await putQuestions(env, token, exam.id, 'Replacement question?');
          assert.equal(putRes.status, 200);
          return res;
        }) as typeof stmt.all;
      }
      return stmt;
    }) as typeof db.prepare;

    try {
      const startRes = await startExam(
        env,
        exam.public_code,
        `web_client_race_b_${overrides.allow_multiple_attempts ? 'multi' : 'single'}`
      );
      assert.equal(startRes.status, 409);
      const body = (await startRes.json()) as { code?: string };
      assert.equal(body.code, 'EXAM_QUESTIONS_UPDATED');
    } finally {
      (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
    }

    const attempts = await db
      .prepare('SELECT id FROM attempts WHERE exam_id = ?')
      .bind(exam.id)
      .all<{ id: string }>();
    assert.equal(attempts.results.length, 0, 'no attempt row may land on a stale revision');
  }
});

async function insertSubmittedAttempt(
  db: WorkerEnv['DB'],
  row: {
    id: string;
    examId: string;
    teacherId: string;
    name: string;
    score: number;
    submittedAt: number;
    mode?: string;
  }
) {
  await db
    .prepare(
      `INSERT INTO attempts (
        id, exam_id, teacher_id, student_type, student_name, student_roll,
        student_username, session_token_hash, status, attempt_mode,
        auto_submitted, answers_json, score, max_score, correct_count,
        wrong_count, skipped_count, started_at, expires_at, submitted_at,
        time_taken_seconds
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id,
      row.examId,
      row.teacherId,
      'website',
      row.name,
      '',
      '',
      'hash',
      'submitted',
      row.mode ?? 'ranked',
      0,
      '{}',
      row.score,
      100,
      0,
      0,
      0,
      row.submittedAt - 60000,
      row.submittedAt,
      row.submittedAt,
      60
    )
    .run();
}

test('recheck 2: teacher result ranks are global across offset pages and search filters', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'ranks@test.edu');
  const exam = await createExamWithQuestion(env, token);

  // Recency order is A, B, C but score order is B, C, A.
  await insertSubmittedAttempt(db, {
    id: 'att-a', examId: exam.id, teacherId: teacher.id, name: 'Alpha', score: 10, submittedAt: 3000,
  });
  await insertSubmittedAttempt(db, {
    id: 'att-b', examId: exam.id, teacherId: teacher.id, name: 'Beta', score: 30, submittedAt: 2000,
  });
  await insertSubmittedAttempt(db, {
    id: 'att-c', examId: exam.id, teacherId: teacher.id, name: 'Gamma', score: 20, submittedAt: 1000,
  });
  await insertSubmittedAttempt(db, {
    id: 'att-p', examId: exam.id, teacherId: teacher.id, name: 'Practice', score: 99, submittedAt: 4000, mode: 'practice',
  });

  const page1Res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&limit=2&offset=0`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(page1Res.status, 200);
  const page1 = (await page1Res.json()) as {
    results: Array<{ id: string; rank: number | null }>;
    truncated: boolean;
  };
  assert.equal(page1.truncated, true);
  const rankById1 = new Map(page1.results.map((r) => [r.id, r.rank]));
  assert.equal(rankById1.get('att-p'), null, 'practice attempts stay unranked');
  assert.equal(rankById1.get('att-a'), 3, 'newest low scorer keeps global rank 3 on page 1');

  const page2Res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&limit=2&offset=2`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const page2 = (await page2Res.json()) as {
    results: Array<{ id: string; rank: number | null }>;
  };
  const rankById2 = new Map(page2.results.map((r) => [r.id, r.rank]));
  assert.equal(rankById2.get('att-b'), 1);
  assert.equal(rankById2.get('att-c'), 2, 'rank continuity across pages');

  const searchRes = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&search=alpha`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const searched = (await searchRes.json()) as {
    results: Array<{ id: string; rank: number | null }>;
  };
  assert.equal(searched.results.length, 1);
  assert.equal(searched.results[0].rank, 3, 'filtered view keeps the true global rank');
});

test('recheck 2b: teacher result ranks stay global beyond the 25000 row cap', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'ranks-cap@test.edu');
  const exam = await createExamWithQuestion(env, token);

  const total = 25001;
  const tables = (
    db as unknown as { tables: { attempts: Array<Record<string, unknown>> } }
  ).tables;
  for (let i = 0; i < total; i += 1) {
    tables.attempts.push({
      id: `cap-${i}`,
      exam_id: exam.id,
      teacher_id: teacher.id,
      student_type: 'website',
      student_tg_id: null,
      student_name: `Student ${i}`,
      student_roll: '',
      student_username: '',
      session_token_hash: 'hash',
      status: 'submitted',
      attempt_mode: 'ranked',
      auto_submitted: 0,
      answers_json: '{}',
      // Oldest attempt has the highest score (rank 1); the newest has
      // the lowest score (rank 25001) and lands on the first page.
      score: total - i,
      max_score: total,
      correct_count: 0,
      wrong_count: 0,
      skipped_count: 0,
      started_at: 1000000 + i,
      expires_at: 1000000 + i,
      submitted_at: 1000000 + i,
      time_taken_seconds: 60,
    });
  }

  const page1Res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&limit=25000&offset=0`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(page1Res.status, 200);
  const page1 = (await page1Res.json()) as {
    results: Array<{ id: string; rank: number | null }>;
    truncated: boolean;
    returnedCount: number;
  };
  assert.equal(page1.truncated, true);
  assert.equal(page1.returnedCount, 25000);
  assert.equal(page1.results[0].id, `cap-${total - 1}`);
  assert.equal(page1.results[0].rank, total, 'rank beyond the cap is still global');

  const page2Res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${exam.id}&limit=25000&offset=25000`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  const page2 = (await page2Res.json()) as {
    results: Array<{ id: string; rank: number | null }>;
  };
  assert.equal(page2.results.length, 1);
  assert.equal(page2.results[0].id, 'cap-0');
  assert.equal(page2.results[0].rank, 1);
});

test('recheck 3: media cleanup checks candidate keys with indexed lookups, no global scan', async () => {
  const { env, db, bucket } = await makeEnv();
  const { teacher } = await registerTeacher(env, 'media@test.edu');
  const prefix = safeTeacherMediaPrefix(teacher.id);
  const canonicalKey = `${prefix}canonical.png`;
  const absoluteKey = `${prefix}absolute.png`;
  const encodedKey = `${prefix}encoded.png`;
  const freeKey = `${prefix}free.png`;

  const insertQuestion = async (id: string, col: string, url: string) => {
    await db
      .prepare(
        `INSERT INTO questions (
          id, exam_id, order_index, question_text, question_diagram_url,
          option_a, option_a_diagram_url, option_b, option_b_diagram_url,
          option_c, option_c_diagram_url, option_d, option_d_diagram_url,
          correct_option, explanation, marks_override, negative_override
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        'legacy-exam',
        1,
        'Legacy?',
        col === 'question_diagram_url' ? url : null,
        '1',
        col === 'option_a_diagram_url' ? url : null,
        '2',
        col === 'option_b_diagram_url' ? url : null,
        '3',
        col === 'option_c_diagram_url' ? url : null,
        '4',
        col === 'option_d_diagram_url' ? url : null,
        'A',
        '',
        null,
        null
      )
      .run();
  };
  // Legacy cross-teacher references in every stored URL form.
  await insertQuestion('mq1', 'option_b_diagram_url', `/api/media/${canonicalKey}`);
  await insertQuestion(
    'mq2',
    'question_diagram_url',
    `https://primequiz-api.example.dev/api/media/${absoluteKey}?v=2`
  );
  await insertQuestion(
    'mq3',
    'option_d_diagram_url',
    `/api/media/${encodeURIComponent(encodedKey).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())}`
  );

  const sqlSeen: string[] = [];
  const origPrepare = db.prepare.bind(db);
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    sqlSeen.push(sql);
    return origPrepare(sql);
  }) as typeof db.prepare;
  let referenced: Set<string>;
  try {
    referenced = await findReferencedMediaKeys(db, [
      canonicalKey,
      absoluteKey,
      encodedKey,
      freeKey,
    ]);
  } finally {
    (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
  }
  assert.deepEqual(
    [...referenced].sort(),
    [absoluteKey, canonicalKey, encodedKey].sort()
  );
  assert.ok(sqlSeen.length > 0);
  for (const sql of sqlSeen) {
    const isMediaInstrLookup =
      sql.includes('instr(') && sql.includes("'/api/media/'") && sql.includes('LIMIT 1');
    const isSnapshotRefIndexLookup =
      sql.includes('FROM snapshot_media_refs') &&
      sql.includes('WHERE media_key = ?') &&
      sql.includes('LIMIT 1');
    assert.ok(
      isMediaInstrLookup || isSnapshotRefIndexLookup,
      `reference check must be a candidate-key lookup, got: ${sql}`
    );
  }

  await bucket.put(canonicalKey, new Uint8Array([1]));
  await bucket.put(freeKey, new Uint8Array([2]));
  const summary = await deleteMediaKeys(env, teacher.id, [canonicalKey, freeKey]);
  assert.equal(summary.deletedCount, 1);
  assert.ok(await bucket.get(canonicalKey), 'referenced media survives cleanup');
  assert.equal(await bucket.get(freeKey), null, 'unreferenced media is deleted');
});

test('recheck 4: student batch feed loads exams and counts grouped, not per batch', async () => {
  const { env, db } = await makeEnv();
  const { teacher } = await registerTeacher(env, 'feed@test.edu');
  const now = Date.now();

  for (let b = 1; b <= 3; b += 1) {
    await db
      .prepare(
        'INSERT INTO batches (id, teacher_id, name, description, join_code, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(`batch-${b}`, teacher.id, `Batch ${b}`, '', `FEED${b}`, now)
      .run();
    for (let e = 1; e <= 2; e += 1) {
      const examId = `feed-exam-${b}-${e}`;
      await db
        .prepare(
          `INSERT INTO exams (
            id, teacher_id, batch_id, public_code, title, description,
            delivery_mode, duration_minutes, positive_marks, negative_marks,
            starts_at, ends_at, allow_multiple_attempts, show_solutions_after,
            send_tg_receipt, require_roll_in_web, allow_practice_after_close,
            status, created_at, updated_at, question_revision
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          examId,
          teacher.id,
          `batch-${b}`,
          `FEEDCODE${b}${e}`,
          `Batch ${b} Exam ${e}`,
          '',
          'website',
          30,
          4,
          1,
          now - 60000,
          now + 3600000,
          0,
          1,
          1,
          0,
          1,
          e === 2 ? 'draft' : 'published',
          now - e * 1000,
          now,
          1
        )
        .run();
      await db
        .prepare(
          `INSERT INTO questions (
            id, exam_id, order_index, question_text, option_a, option_b,
            option_c, option_d, correct_option, explanation
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(`fq-${b}-${e}`, examId, 1, 'Q?', '1', '2', '3', '4', 'A', '')
        .run();
      await insertSubmittedAttempt(db, {
        id: `feed-att-${b}-${e}`,
        examId,
        teacherId: teacher.id,
        name: 'Feed Student',
        score: 4,
        submittedAt: now - 1000,
      });
    }
  }

  const sqlSeen: string[] = [];
  const origPrepare = db.prepare.bind(db);
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    sqlSeen.push(sql);
    return origPrepare(sql);
  }) as typeof db.prepare;
  let body: {
    batches: Array<{
      batch: { id: string };
      exams: Array<{ title: string; question_count: number; attempt_count: number }>;
    }>;
  };
  try {
    const res = await workerApp.fetch(
      req('/api/student/batches?joinCodes=FEED1,FEED2,FEED3'),
      env
    );
    assert.equal(res.status, 200);
    body = (await res.json()) as typeof body;
  } finally {
    (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
  }

  assert.equal(body.batches.length, 3);
  for (let b = 1; b <= 3; b += 1) {
    const feed = body.batches.find((entry) => entry.batch.id === `batch-${b}`);
    assert.ok(feed, `feed for batch-${b}`);
    assert.deepEqual(
      feed.exams.map((e) => e.title),
      [`Batch ${b} Exam 1`],
      'draft exam excluded, exams grouped under their own batch'
    );
    assert.equal(feed.exams[0].question_count, 1);
    assert.equal(feed.exams[0].attempt_count, 1);
  }

  const examLoads = sqlSeen.filter((sql) => /FROM exams WHERE batch_id IN/.test(sql));
  const questionCounts = sqlSeen.filter((sql) => /FROM questions WHERE exam_id IN/.test(sql));
  const attemptCounts = sqlSeen.filter(
    (sql) => /FROM attempts/.test(sql) && /GROUP BY exam_id/.test(sql)
  );
  assert.equal(examLoads.length, 1, 'one grouped exam load for all batches');
  assert.equal(questionCounts.length, 1, 'one grouped question count query');
  assert.equal(attemptCounts.length, 1, 'one grouped attempt count query');
});

test('recheck 5: outbox enqueue failure is surfaced distinctly from pending cleanup', async () => {
  const { env, db, bucket } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'outbox@test.edu');
  const prefix = safeTeacherMediaPrefix(teacher.id);
  const key = `${prefix}orphan.png`;
  await bucket.put(key, new Uint8Array([1]));

  const origDelete = bucket.delete.bind(bucket);
  (bucket as unknown as { delete: typeof bucket.delete }).delete = (async () => {
    throw new Error('Simulated storage outage');
  }) as typeof bucket.delete;

  const origPrepare = db.prepare.bind(db);
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    const stmt = origPrepare(sql);
    if (sql.includes('INSERT OR IGNORE INTO media_cleanup_outbox')) {
      stmt.run = (async () => {
        throw new Error('Simulated outbox insert failure');
      }) as typeof stmt.run;
    }
    return stmt;
  }) as typeof db.prepare;

  try {
    const summary = await deleteMediaKeys(env, teacher.id, [key]);
    assert.deepEqual(summary.failedKeys, [key]);
    assert.deepEqual(
      summary.enqueueFailedKeys,
      [key],
      'lost retry must be reported distinctly'
    );
    assert.equal(summary.cleanupPending, true);
    assert.equal(summary.deletedCount, 0);

    // The teacher-facing delete response surfaces the same distinction.
    const exam = await createExamWithQuestion(env, token);
    await db
      .prepare('UPDATE questions SET question_diagram_url = ? WHERE exam_id = ?')
      .bind(`/api/media/${key}`, exam.id)
      .run();
    const delRes = await workerApp.fetch(
      req(`/api/teacher/exams/${exam.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as {
      cleanupPending?: boolean;
      cleanupFailedCount?: number;
      cleanupEnqueueFailedCount?: number;
    };
    assert.equal(delBody.cleanupPending, true);
    assert.equal(delBody.cleanupFailedCount, 1);
    assert.equal(delBody.cleanupEnqueueFailedCount, 1);
  } finally {
    (db as unknown as { prepare: typeof db.prepare }).prepare = origPrepare;
    (bucket as unknown as { delete: typeof bucket.delete }).delete = origDelete;
  }

  const outbox = await db
    .prepare('SELECT key FROM media_cleanup_outbox WHERE key = ?')
    .bind(key)
    .first<{ key: string }>();
  assert.equal(outbox, null, 'no retry row exists when the enqueue itself failed');
});

test('recheck 6: review endpoint returns identical status and shape for unknown and unauthorized IDs', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'review@test.edu');
  const exam = await createExamWithQuestion(env, token);
  const startRes = await startExam(env, exam.public_code, 'web_client_review_1');
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };
  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Attempt-Token': started.sessionToken },
      body: JSON.stringify({ answers: {} }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);

  const unknownRes = await workerApp.fetch(
    req('/api/attempts/00000000-0000-4000-8000-000000000000/review'),
    env
  );
  const unauthorizedRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`),
    env
  );
  const wrongTokenRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': 'wrong-token' },
    }),
    env
  );
  assert.equal(unknownRes.status, unauthorizedRes.status);
  assert.equal(unknownRes.status, wrongTokenRes.status);
  const unknownBody = await unknownRes.json();
  assert.deepEqual(unknownBody, await unauthorizedRes.json());
  assert.deepEqual(unknownBody, await wrongTokenRes.json());

  const ownerRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': started.sessionToken },
    }),
    env
  );
  assert.equal(ownerRes.status, 200, 'owner proof still opens the review');
});

test('recheck 7: server results include batch_name with subject and topic null', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'subject@test.edu');
  const batchRes = await workerApp.fetch(
    req('/api/teacher/batches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Physics Batch 12' }),
    }),
    env
  );
  assert.equal(batchRes.status, 201);
  const { batch } = (await batchRes.json()) as { batch: { id: string } };

  const exam = await createExamWithQuestion(env, token, { batch_id: batch.id });
  const clientId = 'web_client_subject_1';
  const startRes = await startExam(env, exam.public_code, clientId);
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };
  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Attempt-Token': started.sessionToken },
      body: JSON.stringify({ answers: {} }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);

  const resultsRes = await workerApp.fetch(
    req('/api/student/results', { headers: { 'X-Student-Client-Id': clientId } }),
    env
  );
  assert.equal(resultsRes.status, 200);
  const body = (await resultsRes.json()) as {
    results: Array<{
      exam: {
        title: string;
        batch_id: string | null;
        batch_name: string | null;
        subject: string | null;
        topic: string | null;
      };
    }>;
  };
  assert.equal(body.results.length, 1);
  assert.equal(body.results[0].exam.batch_id, batch.id);
  assert.equal(body.results[0].exam.batch_name, 'Physics Batch 12');
  assert.equal(body.results[0].exam.subject, null);
  assert.equal(body.results[0].exam.topic, null);
});
