import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { EmailVerificationRequiredError } from './auth/firebase.ts';
import {
  allowedOriginsWithDefault,
  isAllowedCorsOrigin,
  isTeacherOrigin,
} from './auth/origins.ts';
import { CSRF_HEADER_NAME, SessionConfigError } from './auth/session.ts';
import { authRoutes } from './routes/auth.ts';
import { publicMediaRoutes, teacherMediaRoutes } from './routes/media.ts';
import { ocrRoutes } from './routes/ocr.ts';
import { studentRoutes } from './routes/student.ts';
import { supportRoutes } from './routes/support.ts';
import { teacherRoutes } from './routes/teacher.ts';
import { reviewRoutes } from './routes/review.ts';
import { telegramRoutes } from './routes/telegram.ts';
import { notifyLiveExams } from './services/examLiveNotify.ts';
import { processMediaCleanupOutbox } from './services/mediaCleanup.ts';
import { pruneExpiredRateLimits } from './services/rateLimit.ts';
import { notifyPublishedRanks, finalizeAllExpiredRankedAttempts } from './services/resultPublishNotify.ts';
import type { ExecutionContext, ScheduledEvent, WorkerEnv, WorkerVariables } from './types.ts';

export const app = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

export { isAllowedCorsOrigin };

const corsMiddleware = cors({
  origin: (origin, c) => {
    const env = (c.env || {}) as Partial<WorkerEnv>;
    const allowedRaw = allowedOriginsWithDefault(env as WorkerEnv);

    if (!origin) return allowedRaw[0] || '';
    if (isAllowedCorsOrigin(origin, allowedRaw)) return origin;
    return '';
  },
  // Credentialed requests are for the teacher session cookie. The wrapper
  // below strips this header again for non-teacher origins, so the student
  // site never gets credentialed CORS access.
  credentials: true,
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: [
    'Content-Type',
    'Authorization',
    CSRF_HEADER_NAME,
    'X-Telegram-Init-Data',
    'X-Attempt-Token',
    'X-Student-Client-Id',
  ],
  exposeHeaders: ['X-Results-Truncated', 'X-Results-Returned', 'Content-Disposition'],
  maxAge: 86400,
});

app.use('*', async (c, next) => {
  const res = await corsMiddleware(c, next);
  const origin = c.req.header('origin') || '';
  if (!origin || !isTeacherOrigin(origin, c.env)) {
    const response = res instanceof Response ? res : c.res;
    c.res.headers.delete('Access-Control-Allow-Credentials');
    const headers = new Headers(response.headers);
    headers.delete('Access-Control-Allow-Credentials');
    c.res = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    return c.res;
  }
  return res;
});
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
});

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    runtime: 'cloudflare-workers-hono',
    timestamp: Date.now(),
  })
);

app.route('/api/auth', authRoutes);
app.route('/api/telegram', telegramRoutes);
app.route('/api/teacher/ocr', ocrRoutes);
app.route('/api/teacher/media', teacherMediaRoutes);
app.route('/api/teacher', teacherRoutes);
app.route('/api/media', publicMediaRoutes);
app.route('/api/review', reviewRoutes);
app.route('/api/support', supportRoutes);
app.route('/api', studentRoutes);

app.notFound((c) => c.json({ error: 'Route not found' }, 404));

app.onError((err, c) => {
  if (err instanceof EmailVerificationRequiredError) {
    return c.json({ error: err.message, code: 'EMAIL_VERIFICATION_REQUIRED' }, 403);
  }
  if (err instanceof SessionConfigError) {
    console.error('[PrimeQuiz Worker] Configuration error:', err.message);
    return c.json({ error: 'Server authentication is not properly configured.' }, 503);
  }
  console.error('[PrimeQuiz Worker] Unhandled error:', {
    method: c.req.method,
    path: c.req.path,
    error: err instanceof Error ? err.stack || err.message : String(err),
  });
  return c.json({ error: 'Internal server error' }, 500);
});

export default {
  fetch: (request: Request, env: WorkerEnv, ctx: ExecutionContext) =>
    app.fetch(request, env, ctx),
  // Cron (every 5 min): exam-live alerts, unconditional expired-attempt finalization, rank-published alerts.
  scheduled: async (
    _event: ScheduledEvent,
    env: WorkerEnv,
    ctx: ExecutionContext
  ): Promise<void> => {
    ctx.waitUntil(
      notifyLiveExams(env).catch((err) => {
        console.error('[PrimeQuiz Worker] Exam-live notification failed:', err);
      })
    );
    ctx.waitUntil(
      finalizeAllExpiredRankedAttempts(env)
        .catch((err) => {
          console.error('[PrimeQuiz Worker] Expired-attempt finalization failed:', err);
        })
        .then(() =>
          notifyPublishedRanks(env).catch((err) => {
            console.error('[PrimeQuiz Worker] Rank-published notification failed:', err);
          })
        )
    );
    ctx.waitUntil(
      pruneExpiredRateLimits(env.DB).catch((err) => {
        console.error('[PrimeQuiz Worker] Rate limit prune failed:', err);
      })
    );
    ctx.waitUntil(
      env.DB.prepare('DELETE FROM bot_processed_updates WHERE processed_at < ?')
        .bind(Date.now() - 7 * 24 * 60 * 60 * 1000)
        .run()
        .catch(() => undefined)
    );
    ctx.waitUntil(
      processMediaCleanupOutbox(env).catch((err) => {
        console.error('[PrimeQuiz Worker] Media cleanup outbox failed:', err);
      })
    );
  },
};
