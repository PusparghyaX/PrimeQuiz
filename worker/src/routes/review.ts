import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import type { QuestionRow, WorkerEnv, WorkerVariables } from '../types.ts';

export const reviewRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

export async function hashReviewToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateReviewToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function optionalTeacherId(c: Parameters<typeof requireTeacherAuth>[0]): Promise<string | null> {
  if (!c.req.header('authorization') && !c.req.header('cookie')) return null;
  let passed = false;
  try {
    await requireTeacherAuth(c, async () => {
      passed = true;
    });
  } catch {
    return null;
  }
  if (!passed) return null;
  try {
    return c.get('teacher')?.uid ?? null;
  } catch {
    return null;
  }
}

reviewRoutes.get('/:token', async (c) => {
  const token = c.req.param('token') || '';
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
    return c.json({ error: 'Review link not found' }, 404);
  }
  const hash = await hashReviewToken(token);
  const exam = await c.env.DB.prepare(
    `SELECT id, teacher_id, public_code, title, description, duration_minutes,
            positive_marks, negative_marks, status, starts_at, ends_at, updated_at
     FROM exams WHERE review_token_hash = ?`
  )
    .bind(hash)
    .first<{
      id: string;
      teacher_id: string;
      public_code: string;
      title: string;
      description: string;
      duration_minutes: number;
      positive_marks: number;
      negative_marks: number;
      status: string;
      starts_at: number | null;
      ends_at: number | null;
      updated_at: number;
    }>();
  if (!exam) return c.json({ error: 'Review link not found' }, 404);

  const questions = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  const teacherId = await optionalTeacherId(c);
  const canEdit = teacherId !== null && teacherId === exam.teacher_id;

  return c.json({
    exam: {
      id: canEdit ? exam.id : undefined,
      public_code: exam.public_code,
      title: exam.title,
      description: exam.description,
      duration_minutes: exam.duration_minutes,
      positive_marks: exam.positive_marks,
      negative_marks: exam.negative_marks,
      status: exam.status,
      starts_at: exam.starts_at,
      ends_at: exam.ends_at,
      updated_at: canEdit ? exam.updated_at : undefined,
      question_count: questions.results.length,
    },
    questions: questions.results,
    can_edit: canEdit,
  });
});
