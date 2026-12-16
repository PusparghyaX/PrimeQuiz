import type { WorkerEnv } from '../types.ts';

// Production origins by default. Localhost is only allowed when it is
// explicitly listed in ALLOWED_ORIGINS (local dev via .dev.vars), never
// blanket-allowed in production.
export const DEFAULT_ALLOWED_ORIGINS =
  'https://primequiz-teacher.pages.dev,https://primequiz-student.pages.dev';

export const TEACHER_ORIGIN = 'https://primequiz-teacher.pages.dev';
export const STUDENT_ORIGIN = 'https://primequiz-student.pages.dev';

// Narrow preview origin patterns for this project's Cloudflare Pages
// preview deployments only (never arbitrary *.pages.dev tenants).
const PROJECT_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.primequiz-(?:teacher|student)\.pages\.dev$/i;
const TEACHER_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.primequiz-teacher\.pages\.dev$/i;
const STUDENT_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.primequiz-student\.pages\.dev$/i;

export function parseAllowedOrigins(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Allowlisted origins, falling back to the production defaults. */
export function allowedOriginsWithDefault(env: WorkerEnv): string[] {
  return parseAllowedOrigins(env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS);
}

export function isAllowedCorsOrigin(origin: string, allowedRaw: string[]): boolean {
  if (allowedRaw.includes(origin)) return true;
  return PROJECT_PREVIEW_ORIGIN_RE.test(origin);
}

export function isStudentOrigin(origin: string): boolean {
  return origin === STUDENT_ORIGIN || STUDENT_PREVIEW_ORIGIN_RE.test(origin);
}

/**
 * Origins allowed to use the ambient teacher session cookie. The student
 * site is a different trust surface: a teacher cookie must never be usable
 * from there, even though both origins are CORS-allowlisted for their own
 * APIs. Custom origins listed in ALLOWED_ORIGINS (for example a teacher
 * custom domain or http://localhost:5173 in local dev) count as teacher
 * origins unless they are the known student origins above.
 */
export function isTeacherOrigin(origin: string, env: WorkerEnv): boolean {
  if (!origin || isStudentOrigin(origin)) return false;
  if (origin === TEACHER_ORIGIN || TEACHER_PREVIEW_ORIGIN_RE.test(origin)) return true;
  return allowedOriginsWithDefault(env).includes(origin);
}
