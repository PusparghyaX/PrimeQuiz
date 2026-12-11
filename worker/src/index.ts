import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { authRoutes } from './routes/auth.ts';
import { publicMediaRoutes, teacherMediaRoutes } from './routes/media.ts';
import { ocrRoutes } from './routes/ocr.ts';
import { studentRoutes } from './routes/student.ts';
import { teacherRoutes } from './routes/teacher.ts';
import type { WorkerEnv, WorkerVariables } from './types.ts';

export const app = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

app.use('*', async (c, next) => {
  const allowedRaw = (
    c.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:5173'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const middleware = cors({
    origin: (origin) => {
      if (!origin) return allowedRaw[0] || '';
      if (allowedRaw.includes(origin)) return origin;
      if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
      if (/^https:\/\/([a-z0-9-]+\.)+pages\.dev$/i.test(origin)) return origin;
      if (/^https:\/\/([a-z0-9-]+\.)+run\.app$/i.test(origin)) return origin;
      return '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Telegram-Init-Data', 'X-Attempt-Token'],
    maxAge: 86400,
  });

  const result = await middleware(c, next);
  if (result instanceof Response) {
    result.headers.set('X-Content-Type-Options', 'nosniff');
    return result;
  }
  c.header('X-Content-Type-Options', 'nosniff');
});

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    runtime: 'cloudflare-workers-hono',
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
    timestamp: Date.now(),
  })
);

app.route('/api/auth', authRoutes);
app.route('/api/teacher/ocr', ocrRoutes);
app.route('/api/teacher/media', teacherMediaRoutes);
app.route('/api/teacher', teacherRoutes);
app.route('/api/media', publicMediaRoutes);
app.route('/api', studentRoutes);

app.notFound((c) => c.json({ error: 'Route not found' }, 404));

app.onError((err, c) => {
  const message = err instanceof Error ? err.message : 'Internal server error';
  return c.json({ error: message }, 500);
});

export default app;
