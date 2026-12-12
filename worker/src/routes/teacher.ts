import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import {
  isPracticeAfterCloseEnabled,
  normalizeExamStatusInput,
  resolveExamLifecycleStatus,
  validateExamSchedule,
} from '../services/schedule.ts';
import {
  buildTelegramBatchLink,
  buildTelegramExamLink,
  calculateExamScore,
  escapeCsvCell,
  generatePublicCode,
  rankSubmittedAttempts,
} from '../services/scoring.ts';
import { getMediaStore } from '../services/mediaStore.ts';
import type {
  AttemptRow,
  BatchEnrollmentRow,
  BatchRow,
  DeliveryMode,
  ExamRow,
  ExamStatus,
  OptionLetter,
  QuestionRow,
  TeacherRow,
  WorkerEnv,
  WorkerVariables,
} from '../types.ts';

export const teacherRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

teacherRoutes.use('*', requireTeacherAuth);

const DIAGRAM_URL_COLUMNS = [
  'question_diagram_url',
  'option_a_diagram_url',
  'option_b_diagram_url',
  'option_c_diagram_url',
  'option_d_diagram_url',
] as const;

function mediaKeyFromUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  const marker = '/api/media/';
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return null;
  const key = decodeURIComponent(trimmed.slice(idx + marker.length).split(/[?#]/)[0]);
  return key.startsWith('diagrams/') && !key.includes('..') ? key : null;
}

async function deleteMediaKeys(
  env: WorkerEnv,
  keys: Iterable<string>
): Promise<{ deleted: number; failed: string[] }> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return { deleted: 0, failed: [] };
  const store = getMediaStore(env);
  const results = await Promise.allSettled(unique.map((key) => store.delete(key)));
  const failed: string[] = [];
  let deleted = 0;
  results.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      deleted += 1;
    } else {
      const key = unique[idx];
      failed.push(key);
      console.error('[PrimeQuiz Worker] Failed to delete media key:', key, res.reason);
    }
  });
  return { deleted, failed };
}

async function collectExamMediaKeys(
  db: WorkerEnv['DB'],
  examIds: string[]
): Promise<string[]> {
  if (examIds.length === 0) return [];
  const placeholders = examIds.map(() => '?').join(', ');
  const rows = await db
    .prepare(
      `SELECT ${DIAGRAM_URL_COLUMNS.join(', ')} FROM questions WHERE exam_id IN (${placeholders})`
    )
    .bind(...examIds)
    .all<Record<string, string | null>>();
  const keys: string[] = [];
  for (const row of rows.results ?? []) {
    for (const col of DIAGRAM_URL_COLUMNS) {
      const key = mediaKeyFromUrl(row[col]);
      if (key) keys.push(key);
    }
  }
  return keys;
}



async function findTeacherById(db: WorkerEnv['DB'], uid: string): Promise<TeacherRow | null> {
  return db
    .prepare('SELECT id, email, name, institute_name, created_at FROM teachers WHERE id = ?')
    .bind(uid)
    .first<TeacherRow>();
}

async function ensureFirebaseTeacherExists(
  db: WorkerEnv['DB'],
  auth: { uid: string; email: string; name: string; authMethod?: 'worker_jwt' | 'firebase' },
  fallbackName?: string
): Promise<TeacherRow | null> {
  const existing = await findTeacherById(db, auth.uid);
  if (existing) return existing;

  // Never silently recreate deleted Worker-JWT accounts.
  if (auth.authMethod !== 'firebase') {
    return null;
  }

  const now = Date.now();
  const displayName = (fallbackName || auth.name || 'Instructor').trim().slice(0, 120);
  await db
    .prepare(
      'INSERT INTO teachers (id, email, name, institute_name, token_version, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .bind(auth.uid, auth.email, displayName, '', 1, now)
    .run();

  return {
    id: auth.uid,
    email: auth.email,
    name: displayName,
    institute_name: '',
    created_at: now,
  };
}

// 1. Profile Sync & Settings
teacherRoutes.post('/sync-profile', async (c) => {
  const auth = c.get('teacher');
  let body: { name?: string; institute_name?: string } = {};
  try {
    body = (await c.req.json()) as { name?: string; institute_name?: string };
  } catch {
    // Empty body allowed
  }

  const teacher = await ensureFirebaseTeacherExists(c.env.DB, auth, body.name);
  if (!teacher) {
    return c.json({ error: 'Account not found' }, 404);
  }

  if (
    (typeof body.name === 'string' && body.name.trim()) ||
    typeof body.institute_name === 'string'
  ) {
    const nextName =
      typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : teacher.name;
    const nextInst =
      typeof body.institute_name === 'string'
        ? body.institute_name.trim().slice(0, 160)
        : teacher.institute_name;

    await c.env.DB.prepare('UPDATE teachers SET name = ?, institute_name = ? WHERE id = ?')
      .bind(nextName, nextInst, auth.uid)
      .run();

    return c.json({
      teacher: { ...teacher, name: nextName, institute_name: nextInst },
      botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
      appShortName: c.env.APP_SHORT_NAME || 'app',
    });
  }

  return c.json({
    teacher,
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
  });
});

teacherRoutes.get('/profile', async (c) => {
  const auth = c.get('teacher');
  const teacher = await findTeacherById(c.env.DB, auth.uid);
  if (!teacher) {
    return c.json({ error: 'Account not found' }, 404);
  }
  return c.json({
    teacher,
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
  });
});

teacherRoutes.put('/profile', async (c) => {
  const auth = c.get('teacher');
  const existing = await findTeacherById(c.env.DB, auth.uid);
  if (!existing) {
    return c.json({ error: 'Account not found' }, 404);
  }
  const body = (await c.req.json()) as { name?: string; institute_name?: string };

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const instituteName =
    typeof body.institute_name === 'string' ? body.institute_name.trim().slice(0, 160) : '';

  if (!name) {
    return c.json({ error: 'Name is required' }, 400);
  }

  await c.env.DB.prepare('UPDATE teachers SET name = ?, institute_name = ? WHERE id = ?')
    .bind(name, instituteName, auth.uid)
    .run();

  const updated = await findTeacherById(c.env.DB, auth.uid);

  return c.json({ teacher: updated });
});

// 2. Overview Dashboard Stats
teacherRoutes.get('/overview', async (c) => {
  const auth = c.get('teacher');
  const batchId = (c.req.query('batchId') || '').trim();

  const batchesRes = await c.env.DB.prepare(
    'SELECT id, teacher_id, name, description, created_at FROM batches WHERE teacher_id = ? ORDER BY created_at DESC'
  )
    .bind(auth.uid)
    .all<BatchRow>();

  const examsRes = batchId
    ? await c.env.DB.prepare(
        'SELECT * FROM exams WHERE teacher_id = ? AND batch_id = ? ORDER BY updated_at DESC'
      )
        .bind(auth.uid, batchId)
        .all<ExamRow>()
    : await c.env.DB.prepare('SELECT * FROM exams WHERE teacher_id = ? ORDER BY updated_at DESC')
        .bind(auth.uid)
        .all<ExamRow>();

  const attemptsRes = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE teacher_id = ? ORDER BY started_at DESC'
  )
    .bind(auth.uid)
    .all<AttemptRow>();

  const examIds = new Set(examsRes.results.map((e) => e.id));
  const examMap = new Map(examsRes.results.map((e) => [e.id, e]));
  const filteredAttempts = batchId
    ? attemptsRes.results.filter((a) => examIds.has(a.exam_id))
    : attemptsRes.results;

  const submitted = filteredAttempts.filter((a) => a.status === 'submitted');
  const avgPct =
    submitted.length > 0
      ? Math.round(
          (submitted.reduce(
            (acc, a) => acc + (a.max_score > 0 ? Math.max(0, (a.score / a.max_score) * 100) : 0),
            0
          ) /
            submitted.length) *
            10
        ) / 10
      : 0;

  const telegramCount = submitted.filter((a) => a.student_type === 'telegram').length;
  const websiteCount = submitted.filter((a) => a.student_type === 'website').length;

  const recentAttempts = submitted.slice(0, 12).map((a) => {
    const exam = examMap.get(a.exam_id);
    return {
      ...a,
      exam_title: exam?.title || 'Untitled Exam',
      exam_code: exam?.public_code || '',
      percentage:
        a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0,
    };
  });

  // Group submitted attempts by student for the Home "Students · by performance" ranked list
  const studentMap = new Map<
    string,
    {
      key: string;
      student_name: string;
      student_roll: string;
      student_username: string;
      student_type: 'telegram' | 'website';
      examsCount: number;
      pctSum: number;
      lastSubmittedAt: number;
      attempts: Array<{
        id: string;
        exam_id: string;
        exam_title: string;
        score: number;
        max_score: number;
        percentage: number;
        submitted_at: number | null;
      }>;
    }
  >();

  for (const a of submitted) {
    if (a.attempt_mode === 'practice') continue;
    const exam = examMap.get(a.exam_id);
    const key =
      a.student_type === 'telegram' && a.student_tg_id
        ? `tg:${a.student_tg_id}`
        : `web:${(a.student_roll || a.student_name).trim().toLowerCase()}`;
    const pct =
      a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0;

    let entry = studentMap.get(key);
    if (!entry) {
      entry = {
        key,
        student_name: a.student_name,
        student_roll: a.student_roll || '',
        student_username: a.student_username || '',
        student_type: a.student_type,
        examsCount: 0,
        pctSum: 0,
        lastSubmittedAt: a.submitted_at || a.started_at,
        attempts: [],
      };
      studentMap.set(key, entry);
    }
    entry.examsCount += 1;
    entry.pctSum += pct;
    if ((a.submitted_at || a.started_at) > entry.lastSubmittedAt) {
      entry.lastSubmittedAt = a.submitted_at || a.started_at;
    }
    entry.attempts.push({
      id: a.id,
      exam_id: a.exam_id,
      exam_title: exam?.title || 'Untitled Exam',
      score: a.score,
      max_score: a.max_score,
      percentage: pct,
      submitted_at: a.submitted_at,
    });
  }

  const students = Array.from(studentMap.values())
    .map((s) => ({
      ...s,
      avgPct: s.examsCount > 0 ? Math.round((s.pctSum / s.examsCount) * 10) / 10 : 0,
    }))
    .sort((a, b) => b.avgPct - a.avgPct || b.examsCount - a.examsCount);

  const nowMs = Date.now();
  return c.json({
    metrics: {
      totalBatches: batchesRes.results.length,
      totalExams: examsRes.results.length,
      publishedExams: examsRes.results.filter(
        (e) => resolveExamLifecycleStatus(e, nowMs) === 'LIVE'
      ).length,
      scheduledExams: examsRes.results.filter(
        (e) => resolveExamLifecycleStatus(e, nowMs) === 'SCHEDULED'
      ).length,
      draftExams: examsRes.results.filter((e) => e.status === 'draft').length,
      totalSubmissions: submitted.length,
      totalStudents: students.length,
      avgPercentage: avgPct,
      telegramSubmissions: telegramCount,
      websiteSubmissions: websiteCount,
    },
    recentAttempts,
    students,
  });
});

// 3. Batches CRUD & Student Enrollments
teacherRoutes.get('/batches', async (c) => {
  const auth = c.get('teacher');

  const batches = await c.env.DB.prepare(
    'SELECT id, teacher_id, name, description, join_code, created_at FROM batches WHERE teacher_id = ? ORDER BY created_at DESC'
  )
    .bind(auth.uid)
    .all<BatchRow>();

  const exams = await c.env.DB.prepare(
    'SELECT id, batch_id FROM exams WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; batch_id: string | null }>();

  const enrollments = await c.env.DB.prepare(
    'SELECT id, batch_id FROM batch_enrollments WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; batch_id: string }>();

  const examCounts = new Map<string, number>();
  for (const e of exams.results) {
    if (e.batch_id) {
      examCounts.set(e.batch_id, (examCounts.get(e.batch_id) || 0) + 1);
    }
  }

  const studentCounts = new Map<string, number>();
  for (const en of enrollments.results) {
    studentCounts.set(en.batch_id, (studentCounts.get(en.batch_id) || 0) + 1);
  }

  const enriched = [];
  for (const b of batches.results) {
    let joinCode = (b.join_code || '').trim().toUpperCase();
    if (!joinCode) {
      joinCode = generatePublicCode(6);
      await c.env.DB.prepare('UPDATE batches SET join_code = ? WHERE id = ? AND teacher_id = ?')
        .bind(joinCode, b.id, auth.uid)
        .run();
    }
    enriched.push({
      ...b,
      join_code: joinCode,
      exam_count: examCounts.get(b.id) || 0,
      student_count: studentCounts.get(b.id) || 0,
      tgInviteLink: buildTelegramBatchLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, joinCode),
    });
  }

  return c.json({ batches: enriched });
});

teacherRoutes.post('/batches', async (c) => {
  const auth = c.get('teacher');
  const body = (await c.req.json()) as { name?: string; description?: string };

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';

  if (!name) {
    return c.json({ error: 'Batch name is required' }, 400);
  }

  const id = crypto.randomUUID();
  const joinCode = generatePublicCode(6);
  const now = Date.now();
  await c.env.DB.prepare(
    'INSERT INTO batches (id, teacher_id, name, description, join_code, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(id, auth.uid, name, description, joinCode, now)
    .run();

  return c.json(
    {
      batch: {
        id,
        teacher_id: auth.uid,
        name,
        description,
        join_code: joinCode,
        created_at: now,
        exam_count: 0,
        student_count: 0,
        tgInviteLink: buildTelegramBatchLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, joinCode),
      },
    },
    201
  );
});

teacherRoutes.put('/batches/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const body = (await c.req.json()) as { name?: string; description?: string };

  const existing = await c.env.DB.prepare(
    'SELECT * FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<BatchRow>();
  if (!existing) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : existing.name;
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 300) : existing.description;

  await c.env.DB.prepare(
    'UPDATE batches SET name = ?, description = ? WHERE id = ? AND teacher_id = ?'
  )
    .bind(name, description, id, auth.uid)
    .run();

  return c.json({ batch: { ...existing, name, description } });
});

teacherRoutes.delete('/batches/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<{ id: string }>();
  if (!existing) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  // Unassign exams and remove enrollments referencing this batch before deletion
  await c.env.DB.prepare('UPDATE exams SET batch_id = NULL WHERE batch_id = ? AND teacher_id = ?')
    .bind(id, auth.uid)
    .run();
  await c.env.DB.prepare('DELETE FROM batch_enrollments WHERE batch_id = ? AND teacher_id = ?')
    .bind(id, auth.uid)
    .run();
  await c.env.DB.prepare('DELETE FROM batches WHERE id = ? AND teacher_id = ?')
    .bind(id, auth.uid)
    .run();

  return c.json({ deleted: true, id });
});

teacherRoutes.get('/batches/:id/students', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const batch = await c.env.DB.prepare(
    'SELECT * FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<BatchRow>();
  if (!batch) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const studentsRes = await c.env.DB.prepare(
    'SELECT * FROM batch_enrollments WHERE batch_id = ? AND teacher_id = ? ORDER BY enrolled_at DESC'
  )
    .bind(id, auth.uid)
    .all<BatchEnrollmentRow>();

  return c.json({
    batch: {
      ...batch,
      tgInviteLink: batch.join_code
        ? buildTelegramBatchLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, batch.join_code)
        : undefined,
    },
    students: studentsRes.results,
  });
});

teacherRoutes.post('/batches/:id/students', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const body = (await c.req.json()) as {
    studentName?: string;
    student_name?: string;
    studentRoll?: string;
    student_roll?: string;
    studentUsername?: string;
    student_username?: string;
    studentType?: 'telegram' | 'website';
    student_type?: 'telegram' | 'website';
  };

  const batch = await c.env.DB.prepare(
    'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<{ id: string }>();
  if (!batch) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const rawName = body.studentName ?? body.student_name;
  const studentName = typeof rawName === 'string' ? rawName.trim().slice(0, 120) : '';
  if (!studentName) {
    return c.json({ error: 'Student name is required' }, 400);
  }
  const rawRoll = body.studentRoll ?? body.student_roll;
  const studentRoll = typeof rawRoll === 'string' ? rawRoll.trim().slice(0, 64) : '';
  const rawUsername = body.studentUsername ?? body.student_username;
  const studentUsername =
    typeof rawUsername === 'string'
      ? rawUsername.trim().replace(/^@/, '').slice(0, 64)
      : '';
  const rawType = body.studentType ?? body.student_type;
  const studentType = rawType === 'telegram' || studentUsername ? 'telegram' : 'website';

  const enrollment: BatchEnrollmentRow = {
    id: crypto.randomUUID(),
    batch_id: id,
    teacher_id: auth.uid,
    student_type: studentType,
    student_tg_id: null,
    student_name: studentName,
    student_roll: studentRoll,
    student_username: studentUsername,
    enrolled_at: Date.now(),
  };

  await c.env.DB.prepare(
    `INSERT INTO batch_enrollments (
      id, batch_id, teacher_id, student_type, student_tg_id,
      student_name, student_roll, student_username, enrolled_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      enrollment.id,
      enrollment.batch_id,
      enrollment.teacher_id,
      enrollment.student_type,
      enrollment.student_tg_id,
      enrollment.student_name,
      enrollment.student_roll,
      enrollment.student_username,
      enrollment.enrolled_at
    )
    .run();

  return c.json({ enrollment }, 201);
});

teacherRoutes.delete('/batches/:id/students/:enrollmentId', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const enrollmentId = c.req.param('enrollmentId');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM batch_enrollments WHERE id = ? AND batch_id = ? AND teacher_id = ?'
  )
    .bind(enrollmentId, id, auth.uid)
    .first<{ id: string }>();

  if (!existing) {
    return c.json({ error: 'Enrollment not found' }, 404);
  }

  await c.env.DB.prepare(
    'DELETE FROM batch_enrollments WHERE id = ? AND batch_id = ? AND teacher_id = ?'
  )
    .bind(enrollmentId, id, auth.uid)
    .run();

  return c.json({ deleted: true, id: enrollmentId });
});

// 4. Exams CRUD
teacherRoutes.get('/exams', async (c) => {
  const auth = c.get('teacher');

  const batchId = (c.req.query('batchId') || '').trim();
  const status = (c.req.query('status') || '').trim();
  const search = (c.req.query('search') || '').trim().toLowerCase();

  const examsRes = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE teacher_id = ? ORDER BY updated_at DESC'
  )
    .bind(auth.uid)
    .all<ExamRow>();

  const batchesRes = await c.env.DB.prepare(
    'SELECT id, name FROM batches WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; name: string }>();
  const batchMap = new Map(batchesRes.results.map((b) => [b.id, b.name]));

  const questionsRes = await c.env.DB.prepare(
    'SELECT id, exam_id FROM questions'
  ).all<{ id: string; exam_id: string }>();
  const qCountMap = new Map<string, number>();
  for (const q of questionsRes.results) {
    qCountMap.set(q.exam_id, (qCountMap.get(q.exam_id) || 0) + 1);
  }

  const attemptsRes = await c.env.DB.prepare(
    'SELECT id, exam_id, status FROM attempts WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; exam_id: string; status: string }>();
  const aCountMap = new Map<string, number>();
  for (const a of attemptsRes.results) {
    if (a.status === 'submitted') {
      aCountMap.set(a.exam_id, (aCountMap.get(a.exam_id) || 0) + 1);
    }
  }

  const filtered = examsRes.results
    .filter((exam) => {
      if (batchId && exam.batch_id !== batchId) return false;
      if (status && status !== 'all' && exam.status !== status) return false;
      if (
        search &&
        !exam.title.toLowerCase().includes(search) &&
        !exam.public_code.toLowerCase().includes(search) &&
        !(exam.description || '').toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    })
    .map((exam) => ({
      ...exam,
      batch_name: exam.batch_id ? batchMap.get(exam.batch_id) || null : null,
      question_count: qCountMap.get(exam.id) || 0,
      attempt_count: aCountMap.get(exam.id) || 0,
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
    }));

  return c.json({ exams: filtered });
});

interface ExamPayload {
  title?: string;
  description?: string;
  batch_id?: string | null;
  delivery_mode?: DeliveryMode;
  duration_minutes?: number;
  positive_marks?: number;
  negative_marks?: number;
  starts_at?: number | null;
  ends_at?: number | null;
  allow_multiple_attempts?: boolean | number;
  show_solutions_after?: boolean | number;
  send_tg_receipt?: boolean | number;
  require_roll_in_web?: boolean | number;
  allow_practice_after_close?: boolean | number;
  status?: ExamStatus;
}

function toFlag(val: boolean | number | undefined, fallback: number): number {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  return fallback;
}

teacherRoutes.post('/exams', async (c) => {
  const auth = c.get('teacher');
  const body = (await c.req.json()) as ExamPayload;

  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 180) : '';
  if (!title) {
    return c.json({ error: 'Exam title is required' }, 400);
  }

  const deliveryMode: DeliveryMode = body.delivery_mode === 'website' ? 'website' : 'telegram';
  const status: ExamStatus = normalizeExamStatusInput(body.status, 'published');
  const startsAt = typeof body.starts_at === 'number' ? body.starts_at : null;
  const endsAt = typeof body.ends_at === 'number' ? body.ends_at : null;
  const scheduleCheck = validateExamSchedule(status, startsAt, endsAt);
  if (!scheduleCheck.valid) {
    return c.json({ error: scheduleCheck.error }, 400);
  }
  const durationMinutes = Math.max(1, Math.min(360, Number(body.duration_minutes ?? 30)));
  const positiveMarks = Math.max(0.25, Math.min(100, Number(body.positive_marks ?? 4)));
  const negativeMarks = Math.max(0, Math.min(100, Number(body.negative_marks ?? 1)));

  let batchId: string | null = null;
  if (body.batch_id) {
    const batch = await c.env.DB.prepare(
      'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
    )
      .bind(body.batch_id, auth.uid)
      .first<{ id: string }>();
    if (!batch) {
      return c.json({ error: 'Selected batch does not belong to your account' }, 400);
    }
    batchId = batch.id;
  }

  const id = crypto.randomUUID();
  const publicCode = generatePublicCode(8);
  const now = Date.now();

  const exam: ExamRow = {
    id,
    teacher_id: auth.uid,
    batch_id: batchId,
    public_code: publicCode,
    title,
    description: typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : '',
    delivery_mode: deliveryMode,
    duration_minutes: durationMinutes,
    positive_marks: positiveMarks,
    negative_marks: negativeMarks,
    starts_at: startsAt,
    ends_at: endsAt,
    allow_multiple_attempts: toFlag(body.allow_multiple_attempts, 0),
    show_solutions_after: toFlag(body.show_solutions_after, 1),
    send_tg_receipt: toFlag(body.send_tg_receipt, 1),
    require_roll_in_web: toFlag(body.require_roll_in_web, 0),
    allow_practice_after_close: toFlag(body.allow_practice_after_close, 1),
    status,
    created_at: now,
    updated_at: now,
  };

  await c.env.DB.prepare(
    `INSERT INTO exams (
      id, teacher_id, batch_id, public_code, title, description, delivery_mode,
      duration_minutes, positive_marks, negative_marks, starts_at, ends_at,
      allow_multiple_attempts, show_solutions_after, send_tg_receipt,
      require_roll_in_web, allow_practice_after_close, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      exam.id,
      exam.teacher_id,
      exam.batch_id,
      exam.public_code,
      exam.title,
      exam.description,
      exam.delivery_mode,
      exam.duration_minutes,
      exam.positive_marks,
      exam.negative_marks,
      exam.starts_at,
      exam.ends_at,
      exam.allow_multiple_attempts,
      exam.show_solutions_after,
      exam.send_tg_receipt,
      exam.require_roll_in_web,
      exam.allow_practice_after_close,
      exam.status,
      exam.created_at,
      exam.updated_at
    )
    .run();

  return c.json(
    {
      exam: {
        ...exam,
        question_count: 0,
        attempt_count: 0,
        tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
      },
    },
    201
  );
});

teacherRoutes.get('/exams/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const exam = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questions = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(id)
    .all<QuestionRow>();

  return c.json({
    exam: {
      ...exam,
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
    },
    questions: questions.results,
  });
});

teacherRoutes.put('/exams/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const body = (await c.req.json()) as ExamPayload;

  const existing = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<ExamRow>();

  if (!existing) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  let batchId: string | null = existing.batch_id;
  if (body.batch_id !== undefined) {
    if (body.batch_id === null || body.batch_id === '') {
      batchId = null;
    } else {
      const batch = await c.env.DB.prepare(
        'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
      )
        .bind(body.batch_id, auth.uid)
        .first<{ id: string }>();
      if (!batch) {
        return c.json({ error: 'Invalid batch selected' }, 400);
      }
      batchId = batch.id;
    }
  }

  const updated: ExamRow = {
    ...existing,
    batch_id: batchId,
    title:
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 180)
        : existing.title,
    description:
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 1000)
        : existing.description,
    delivery_mode:
      body.delivery_mode === 'website' || body.delivery_mode === 'telegram'
        ? body.delivery_mode
        : existing.delivery_mode,
    duration_minutes:
      body.duration_minutes !== undefined
        ? Math.max(1, Math.min(360, Number(body.duration_minutes)))
        : existing.duration_minutes,
    positive_marks:
      body.positive_marks !== undefined
        ? Math.max(0.25, Math.min(100, Number(body.positive_marks)))
        : existing.positive_marks,
    negative_marks:
      body.negative_marks !== undefined
        ? Math.max(0, Math.min(100, Number(body.negative_marks)))
        : existing.negative_marks,
    starts_at: body.starts_at !== undefined ? body.starts_at : existing.starts_at,
    ends_at: body.ends_at !== undefined ? body.ends_at : existing.ends_at,
    allow_multiple_attempts: toFlag(body.allow_multiple_attempts, existing.allow_multiple_attempts),
    show_solutions_after: toFlag(body.show_solutions_after, existing.show_solutions_after),
    send_tg_receipt: toFlag(body.send_tg_receipt, existing.send_tg_receipt),
    require_roll_in_web: toFlag(body.require_roll_in_web, existing.require_roll_in_web),
    allow_practice_after_close: toFlag(
      body.allow_practice_after_close,
      isPracticeAfterCloseEnabled(existing) ? 1 : 0
    ),
    status:
      body.status !== undefined
        ? normalizeExamStatusInput(body.status, existing.status)
        : existing.status,
    updated_at: Date.now(),
  };

  const scheduleCheck = validateExamSchedule(updated.status, updated.starts_at, updated.ends_at);
  if (!scheduleCheck.valid) {
    return c.json({ error: scheduleCheck.error }, 400);
  }

  await c.env.DB.prepare(
    `UPDATE exams SET
      batch_id = ?, title = ?, description = ?, delivery_mode = ?,
      duration_minutes = ?, positive_marks = ?, negative_marks = ?,
      starts_at = ?, ends_at = ?, allow_multiple_attempts = ?,
      show_solutions_after = ?, send_tg_receipt = ?, require_roll_in_web = ?,
      allow_practice_after_close = ?, status = ?, updated_at = ?
     WHERE id = ? AND teacher_id = ?`
  )
    .bind(
      updated.batch_id,
      updated.title,
      updated.description,
      updated.delivery_mode,
      updated.duration_minutes,
      updated.positive_marks,
      updated.negative_marks,
      updated.starts_at,
      updated.ends_at,
      updated.allow_multiple_attempts,
      updated.show_solutions_after,
      updated.send_tg_receipt,
      updated.require_roll_in_web,
      updated.allow_practice_after_close,
      updated.status,
      updated.updated_at,
      id,
      auth.uid
    )
    .run();

  return c.json({
    exam: {
      ...updated,
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, updated.public_code),
    },
  });
});

teacherRoutes.delete('/exams/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<{ id: string }>();

  if (!existing) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const mediaKeys = await collectExamMediaKeys(c.env.DB, [id]);
  await c.env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(id).run();
  await c.env.DB.prepare('DELETE FROM attempts WHERE exam_id = ? AND teacher_id = ?')
    .bind(id, auth.uid)
    .run();
  await c.env.DB.prepare('DELETE FROM exams WHERE id = ? AND teacher_id = ?')
    .bind(id, auth.uid)
    .run();
  await deleteMediaKeys(c.env, mediaKeys);

  return c.json({ deleted: true, id });
});

// 5. Questions Replace / Save
interface QuestionInput {
  id?: string;
  question_text: string;
  question_diagram_url?: string | null;
  option_a: string;
  option_a_diagram_url?: string | null;
  option_b: string;
  option_b_diagram_url?: string | null;
  option_c: string;
  option_c_diagram_url?: string | null;
  option_d: string;
  option_d_diagram_url?: string | null;
  correct_option: OptionLetter;
  explanation?: string;
  marks_override?: number | null;
  negative_override?: number | null;
}

function sanitizeDiagramUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('/api/media/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://localhost')
  ) {
    return trimmed.slice(0, 500);
  }
  return null;
}

teacherRoutes.put('/exams/:id/questions', async (c) => {
  const auth = c.get('teacher');
  const examId = c.req.param('id');
  const body = (await c.req.json()) as { questions?: QuestionInput[] };

  const exam = await c.env.DB.prepare(
    'SELECT id FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(examId, auth.uid)
    .first<{ id: string }>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  if (!Array.isArray(body.questions)) {
    return c.json({ error: 'questions array is required' }, 400);
  }

  const normalized: QuestionRow[] = [];
  const seenIds = new Set<string>();
  const explicitIds: string[] = [];

  for (let idx = 0; idx < body.questions.length; idx += 1) {
    const q = body.questions[idx];
    const qText = typeof q.question_text === 'string' ? q.question_text.trim() : '';
    const optA = typeof q.option_a === 'string' ? q.option_a.trim() : '';
    const optB = typeof q.option_b === 'string' ? q.option_b.trim() : '';
    const optC = typeof q.option_c === 'string' ? q.option_c.trim() : '';
    const optD = typeof q.option_d === 'string' ? q.option_d.trim() : '';
    const correct = String(q.correct_option || 'A').trim().toUpperCase();

    if (!qText) {
      return c.json({ error: `Question ${idx + 1} is missing question text` }, 400);
    }
    if (!['A', 'B', 'C', 'D'].includes(correct)) {
      return c.json({ error: `Question ${idx + 1} has invalid correct_option` }, 400);
    }

    const candidateId =
      typeof q.id === 'string' && q.id.trim() && q.id.trim().length <= 64
        ? q.id.trim()
        : crypto.randomUUID();

    if (seenIds.has(candidateId)) {
      return c.json(
        { error: `Duplicate question ID "${candidateId}" found in payload` },
        400
      );
    }
    seenIds.add(candidateId);
    if (typeof q.id === 'string' && q.id.trim() && q.id.trim().length <= 64) {
      explicitIds.push(candidateId);
    }

    normalized.push({
      id: candidateId,
      exam_id: examId,
      order_index: idx + 1,
      question_text: qText,
      question_diagram_url: sanitizeDiagramUrl(q.question_diagram_url),
      option_a: optA || 'Option A',
      option_a_diagram_url: sanitizeDiagramUrl(q.option_a_diagram_url),
      option_b: optB || 'Option B',
      option_b_diagram_url: sanitizeDiagramUrl(q.option_b_diagram_url),
      option_c: optC || 'Option C',
      option_c_diagram_url: sanitizeDiagramUrl(q.option_c_diagram_url),
      option_d: optD || 'Option D',
      option_d_diagram_url: sanitizeDiagramUrl(q.option_d_diagram_url),
      correct_option: correct as OptionLetter,
      explanation: typeof q.explanation === 'string' ? q.explanation.trim() : '',
      marks_override:
        typeof q.marks_override === 'number' && Number.isFinite(q.marks_override)
          ? q.marks_override
          : null,
      negative_override:
        typeof q.negative_override === 'number' && Number.isFinite(q.negative_override)
          ? q.negative_override
          : null,
    });
  }

  // Guard against question IDs owned by another exam before running the atomic batch
  if (explicitIds.length > 0) {
    const placeholders = explicitIds.map(() => '?').join(', ');
    const conflictingRows = await c.env.DB.prepare(
      `SELECT id, exam_id FROM questions WHERE id IN (${placeholders})`
    )
      .bind(...explicitIds)
      .all<{ id: string; exam_id: string }>();
    const foreign = (conflictingRows.results ?? []).find((row) => row.exam_id !== examId);
    if (foreign) {
      return c.json(
        { error: `Question ID "${foreign.id}" belongs to another exam and cannot be reused.` },
        409
      );
    }
  }

  const oldMediaKeys = await collectExamMediaKeys(c.env.DB, [examId]);

  // Execute delete + all inserts + exam timestamp update atomically in a single D1 batch transaction
  const batchStatements = [
    c.env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(examId),
    ...normalized.map((q) =>
      c.env.DB.prepare(
        `INSERT INTO questions (
          id, exam_id, order_index, question_text, question_diagram_url,
          option_a, option_a_diagram_url, option_b, option_b_diagram_url,
          option_c, option_c_diagram_url, option_d, option_d_diagram_url,
          correct_option, explanation, marks_override, negative_override
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        q.id,
        q.exam_id,
        q.order_index,
        q.question_text,
        q.question_diagram_url,
        q.option_a,
        q.option_a_diagram_url,
        q.option_b,
        q.option_b_diagram_url,
        q.option_c,
        q.option_c_diagram_url,
        q.option_d,
        q.option_d_diagram_url,
        q.correct_option,
        q.explanation,
        q.marks_override,
        q.negative_override
      )
    ),
    c.env.DB.prepare('UPDATE exams SET updated_at = ? WHERE id = ? AND teacher_id = ?').bind(
      Date.now(),
      examId,
      auth.uid
    ),
  ];

  await c.env.DB.batch(batchStatements);

  const keptKeys = new Set<string>();
  for (const q of normalized) {
    for (const col of DIAGRAM_URL_COLUMNS) {
      const key = mediaKeyFromUrl(q[col]);
      if (key) keptKeys.add(key);
    }
  }
  await deleteMediaKeys(
    c.env,
    oldMediaKeys.filter((key) => !keptKeys.has(key))
  );

  return c.json({ questions: normalized, count: normalized.length });
});

function computePerExamRankLookup(attempts: AttemptRow[]): Map<string, number> {
  const byExam = new Map<string, AttemptRow[]>();
  for (const a of attempts) {
    if (a.status === 'submitted') {
      const list = byExam.get(a.exam_id) || [];
      list.push(a);
      byExam.set(a.exam_id, list);
    }
  }
  const rankLookup = new Map<string, number>();
  for (const list of byExam.values()) {
    for (const ranked of rankSubmittedAttempts(list)) {
      rankLookup.set(ranked.id, ranked.rank);
    }
  }
  return rankLookup;
}

// 6. Results, Attempt Details, Delete & CSV Export
teacherRoutes.get('/results', async (c) => {
  const auth = c.get('teacher');
  const examId = (c.req.query('examId') || '').trim();
  const batchId = (c.req.query('batchId') || '').trim();
  const studentType = (c.req.query('studentType') || '').trim();
  const search = (c.req.query('search') || '').trim().toLowerCase();

  const examsRes = await c.env.DB.prepare(
    'SELECT id, title, public_code, batch_id, delivery_mode FROM exams WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<Pick<ExamRow, 'id' | 'title' | 'public_code' | 'batch_id' | 'delivery_mode'>>();
  const examMap = new Map(examsRes.results.map((e) => [e.id, e]));

  const batchesRes = await c.env.DB.prepare(
    'SELECT id, name FROM batches WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; name: string }>();
  const batchMap = new Map(batchesRes.results.map((b) => [b.id, b.name]));

  const attemptsRes = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE teacher_id = ? ORDER BY submitted_at DESC, started_at DESC'
  )
    .bind(auth.uid)
    .all<AttemptRow>();

  // Compute true per-exam ranks across ALL submitted attempts BEFORE applying UI filters
  // so searching/filtering by student or channel never distorts a student's real rank.
  const rankLookup = computePerExamRankLookup(attemptsRes.results);

  const filtered = attemptsRes.results.filter((a) => {
    const exam = examMap.get(a.exam_id);
    if (!exam) return false;
    if (examId && a.exam_id !== examId) return false;
    if (batchId && exam.batch_id !== batchId) return false;
    if (studentType && studentType !== 'all' && a.student_type !== studentType) return false;
    if (search) {
      const hay = `${a.student_name} ${a.student_roll} ${a.student_username} ${exam.title} ${exam.public_code}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const rows = filtered.map((a) => {
    const exam = examMap.get(a.exam_id)!;
    const pct =
      a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0;
    const mode = a.attempt_mode === 'practice' ? 'practice' : 'ranked';
    return {
      ...a,
      attempt_mode: mode,
      exam_title: exam.title,
      exam_code: exam.public_code,
      batch_id: exam.batch_id,
      batch_name: exam.batch_id ? batchMap.get(exam.batch_id) || null : null,
      percentage: pct,
      rank: mode === 'practice' ? null : (rankLookup.get(a.id) ?? null),
    };
  });

  return c.json({ results: rows });
});

teacherRoutes.get('/attempts/:attemptId', async (c) => {
  const auth = c.get('teacher');
  const attemptId = c.req.param('attemptId');

  const attempt = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE id = ? AND teacher_id = ?'
  )
    .bind(attemptId, auth.uid)
    .first<AttemptRow>();

  if (!attempt) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  const exam = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(attempt.exam_id, auth.uid)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  let answers: Record<string, string> = {};
  try {
    answers = JSON.parse(attempt.answers_json || '{}') as Record<string, string>;
  } catch {
    answers = {};
  }

  const calc = calculateExamScore(exam, questionsRes.results, answers);
  const breakdownMap = new Map(calc.breakdown.map((b) => [b.questionId, b]));

  const detailedQuestions = questionsRes.results.map((q) => {
    const item = breakdownMap.get(q.id);
    return {
      ...q,
      selected_option: item?.selectedOption ?? null,
      result_status: item?.status ?? 'skipped',
      marks_awarded: item?.marksAwarded ?? 0,
      max_marks: item?.maxMarks ?? exam.positive_marks,
    };
  });

  return c.json({
    attempt: {
      ...attempt,
      percentage: calc.percentage,
    },
    exam,
    questions: detailedQuestions,
  });
});

teacherRoutes.delete('/attempts/:attemptId', async (c) => {
  const auth = c.get('teacher');
  const attemptId = c.req.param('attemptId');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM attempts WHERE id = ? AND teacher_id = ?'
  )
    .bind(attemptId, auth.uid)
    .first<{ id: string }>();

  if (!existing) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  await c.env.DB.prepare('DELETE FROM attempts WHERE id = ? AND teacher_id = ?')
    .bind(attemptId, auth.uid)
    .run();

  return c.json({ deleted: true, id: attemptId });
});

teacherRoutes.get('/results/export', async (c) => {
  const auth = c.get('teacher');
  const examId = (c.req.query('examId') || '').trim();
  const batchId = (c.req.query('batchId') || '').trim();

  const examsRes = await c.env.DB.prepare(
    'SELECT id, title, public_code, batch_id FROM exams WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<Pick<ExamRow, 'id' | 'title' | 'public_code' | 'batch_id'>>();
  const examMap = new Map(examsRes.results.map((e) => [e.id, e]));

  const attemptsRes = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE teacher_id = ? ORDER BY score DESC, time_taken_seconds ASC'
  )
    .bind(auth.uid)
    .all<AttemptRow>();

  const filtered = attemptsRes.results.filter((a) => {
    const exam = examMap.get(a.exam_id);
    if (!exam) return false;
    if (examId && a.exam_id !== examId) return false;
    if (batchId && exam.batch_id !== batchId) return false;
    return true;
  });

  const header = [
    'Rank',
    'Mode',
    'Student Name',
    'Roll Number',
    'Channel',
    'Telegram Handle',
    'Exam Title',
    'Exam Code',
    'Score',
    'Max Score',
    'Percentage',
    'Correct',
    'Wrong',
    'Skipped',
    'Time (sec)',
    'Status',
    'Submitted At',
  ];

  // Rank strictly per-exam across ALL submitted attempts so multi-exam or filtered CSV exports
  // preserve each student's true exam rank instead of ranking across different exams.
  const rankMap = computePerExamRankLookup(attemptsRes.results);

  const lines = [header.map(escapeCsvCell).join(',')];
  for (const a of filtered) {
    const exam = examMap.get(a.exam_id)!;
    const pct =
      a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0;
    const modeLabel = a.attempt_mode === 'practice' ? 'Practice' : 'Ranked';
    const row = [
      a.attempt_mode === 'practice' ? '' : (rankMap.get(a.id) ?? ''),
      modeLabel,
      a.student_name,
      a.student_roll || '',
      a.student_type,
      a.student_username ? `@${a.student_username}` : '',
      exam.title,
      exam.public_code,
      a.score,
      a.max_score,
      `${pct}%`,
      a.correct_count,
      a.wrong_count,
      a.skipped_count,
      a.time_taken_seconds,
      a.status,
      a.submitted_at ? new Date(a.submitted_at).toISOString() : '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return new Response(lines.join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="primequiz-results.csv"',
    },
  });
});

// 7. Per-exam analytics
teacherRoutes.get('/exams/:id/analytics', async (c) => {
  const auth = c.get('teacher');
  const examId = c.req.param('id');

  const exam = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(examId, auth.uid)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(examId)
    .all<QuestionRow>();

  const attemptsRes = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE exam_id = ? AND teacher_id = ? AND status = ?'
  )
    .bind(examId, auth.uid, 'submitted')
    .all<AttemptRow>();

  const attempts = attemptsRes.results;
  const total = attempts.length;

  const questionStats = questionsRes.results.map((q) => {
    const counts = { A: 0, B: 0, C: 0, D: 0, skipped: 0 };
    let correct = 0;

    for (const a of attempts) {
      let ans: Record<string, string> = {};
      try {
        ans = JSON.parse(a.answers_json || '{}') as Record<string, string>;
      } catch {
        ans = {};
      }
      const chosen = (ans[q.id] || '').toUpperCase();
      if (chosen === 'A' || chosen === 'B' || chosen === 'C' || chosen === 'D') {
        counts[chosen] += 1;
        if (chosen === q.correct_option) correct += 1;
      } else {
        counts.skipped += 1;
      }
    }

    return {
      questionId: q.id,
      orderIndex: q.order_index,
      questionText: q.question_text,
      correctOption: q.correct_option,
      accuracyPct: total > 0 ? Math.round((correct / total) * 1000) / 10 : 0,
      skipPct: total > 0 ? Math.round((counts.skipped / total) * 1000) / 10 : 0,
      optionCounts: counts,
    };
  });

  const avgScore =
    total > 0
      ? Math.round((attempts.reduce((s, a) => s + a.score, 0) / total) * 100) / 100
      : 0;
  const highestScore = total > 0 ? Math.max(...attempts.map((a) => a.score)) : 0;

  return c.json({
    exam,
    summary: {
      totalSubmissions: total,
      avgScore,
      highestScore,
    },
    questionStats,
  });
});

// Delete teacher account: removes all exams, questions, attempts,
// batches, enrollments, diagram images, and the teacher row itself.
teacherRoutes.delete('/account', async (c) => {
  const auth = c.get('teacher');

  const examsRes = await c.env.DB.prepare('SELECT id FROM exams WHERE teacher_id = ?')
    .bind(auth.uid)
    .all<{ id: string }>();
  const examIds = (examsRes.results ?? []).map((e) => e.id);
  const mediaKeys = await collectExamMediaKeys(c.env.DB, examIds);

  if (examIds.length > 0) {
    const placeholders = examIds.map(() => '?').join(', ');
    await c.env.DB.prepare(`DELETE FROM questions WHERE exam_id IN (${placeholders})`)
      .bind(...examIds)
      .run();
  }
  await c.env.DB.prepare('DELETE FROM attempts WHERE teacher_id = ?').bind(auth.uid).run();
  await c.env.DB.prepare('DELETE FROM exams WHERE teacher_id = ?').bind(auth.uid).run();
  await c.env.DB.prepare('DELETE FROM batch_enrollments WHERE teacher_id = ?')
    .bind(auth.uid)
    .run();
  await c.env.DB.prepare('DELETE FROM batches WHERE teacher_id = ?').bind(auth.uid).run();
  await c.env.DB.prepare('DELETE FROM teachers WHERE id = ?').bind(auth.uid).run();
  await deleteMediaKeys(c.env, mediaKeys);

  return c.json({ deleted: true });
});
