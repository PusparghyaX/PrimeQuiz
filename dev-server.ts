import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import workerApp from './worker/src/index.ts';
import { createLocalRuntime } from './worker/src/test-utils/localRuntime.ts';
import type { ExecutionContext, WorkerEnv } from './worker/src/types.ts';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const TEACHER_DIST = path.resolve(ROOT_DIR, 'teacher/dist');
const STUDENT_DIST = path.resolve(ROOT_DIR, 'student/dist');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function resolveSafeStaticFile(distDir: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, '');
  if (!rel) return null;
  const full = path.resolve(distDir, rel);
  if (!full.startsWith(distDir + path.sep)) return null;
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return null;
  return full;
}

function isStudentRoute(pathname: string): boolean {
  return (
    pathname === '/student' ||
    pathname.startsWith('/student/') ||
    pathname.startsWith('/exam/') ||
    pathname.startsWith('/batch/') ||
    pathname.startsWith('/join/')
  );
}

function createExecutionCtx(): ExecutionContext {
  return {
    waitUntil(promise: Promise<unknown>) {
      void promise.catch((err) => {
        console.error('[PrimeQuiz Dev] Background task error:', err);
      });
    },
    passThroughOnException() {},
    props: {},
  };
}

async function start() {
  const { db, bucket } = await createLocalRuntime('/tmp/primequiz-preview-db.json');

  const allowedOrigins = [
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    process.env.APP_URL || '',
    process.env.ALLOWED_ORIGINS || '',
  ]
    .filter(Boolean)
    .join(',');

  // Ephemeral random per-run dev-only session secret when SESSION_SECRET is unset locally.
  const devSessionSecret =
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
      ? process.env.SESSION_SECRET
      : crypto.randomBytes(32).toString('hex');

  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: process.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    APP_SHORT_NAME: process.env.APP_SHORT_NAME || 'app',
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
    GEMINI_MODEL: process.env.GEMINI_MODEL || '',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || '',
    SESSION_SECRET: devSessionSecret,
    ALLOWED_ORIGINS: allowedOrigins,
    STUDENT_APP_URL: process.env.STUDENT_APP_URL || '',
    TEACHER_PORTAL_URL: process.env.TEACHER_PORTAL_URL || '',
  };

  // Run the Worker's scheduled cron every 60s in local preview so expired live exams
  // auto-finalize and publish rankings automatically.
  const cronTimer = setInterval(() => {
    void workerApp.scheduled(
      { scheduledTime: Date.now(), cron: '*/5 * * * *' },
      env,
      createExecutionCtx()
    );
  }, 60_000);
  cronTimer.unref();

  const server = http.createServer(async (req, res) => {
    try {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
      const rawProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const proto = rawProto === 'https' || rawProto === 'http'
        ? rawProto
        : host.startsWith('localhost') || host.startsWith('127.0.0.1')
          ? 'http'
          : 'https';
      const requestOrigin = `${proto}://${host}`;
      const url = new URL(req.url || '/', `http://${req.headers.host || `localhost:${PORT}`}`);
      const pathname = url.pathname;

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        const chunks: Buffer[] = [];
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
        }
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value === 'string') {
            headers.set(key, value);
          } else if (Array.isArray(value)) {
            headers.set(key, value.join(', '));
          }
        }
        const reqOriginHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
        let sameHostOrigin = '';
        if (reqOriginHeader) {
          try {
            const parsedOrigin = new URL(reqOriginHeader);
            if (
              (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') &&
              parsedOrigin.host === host
            ) {
              sameHostOrigin = parsedOrigin.origin;
            }
          } catch {
            // ignore malformed origin header
          }
        }
        const originCandidates = [
          ...allowedOrigins.split(',').filter(Boolean),
          requestOrigin,
          sameHostOrigin,
        ].filter(Boolean);
        const reqEnv: WorkerEnv = {
          ...env,
          ALLOWED_ORIGINS: Array.from(new Set(originCandidates)).join(','),
          STUDENT_APP_URL: env.STUDENT_APP_URL || sameHostOrigin || requestOrigin,
          TEACHER_PORTAL_URL: env.TEACHER_PORTAL_URL || sameHostOrigin || requestOrigin,
        };
        const request = new Request(url.toString(), {
          method: req.method,
          headers,
          body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
        });
        const response = await workerApp.fetch(request, reqEnv, createExecutionCtx());
        res.statusCode = response.status;
        response.headers.forEach((value, key) => {
          res.setHeader(key, value);
        });
        const buf = Buffer.from(await response.arrayBuffer());
        res.end(buf);
        return;
      }

      const referer = String(req.headers.referer || '');
      const preferStudent =
        isStudentRoute(pathname) ||
        referer.includes('/student') ||
        referer.includes('/exam/') ||
        referer.includes('/batch/') ||
        referer.includes('/join/');

      const normalizedAssetPath = pathname.startsWith('/student/')
        ? pathname.slice('/student'.length)
        : pathname;

      const primaryDist = preferStudent ? STUDENT_DIST : TEACHER_DIST;
      const secondaryDist = preferStudent ? TEACHER_DIST : STUDENT_DIST;

      const filePath =
        resolveSafeStaticFile(primaryDist, normalizedAssetPath) ||
        resolveSafeStaticFile(secondaryDist, normalizedAssetPath) ||
        resolveSafeStaticFile(primaryDist, pathname) ||
        resolveSafeStaticFile(secondaryDist, pathname);

      if (filePath) {
        const ext = path.extname(filePath).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      const spaIndex = path.join(isStudentRoute(pathname) ? STUDENT_DIST : TEACHER_DIST, 'index.html');
      if (fs.existsSync(spaIndex)) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        fs.createReadStream(spaIndex).pipe(res);
        return;
      }

      res.statusCode = 404;
      res.end('Not Found');
    } catch (err) {
      console.error('[PrimeQuiz Dev] Request error:', err);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`[PrimeQuiz Dev] Preview server listening on http://${HOST}:${PORT}`);
    console.log(`[PrimeQuiz Dev] PrimeQuiz: /  |  Student Portal: /student, /exam/:code, /batch/:code  |  API: /api/*`);
  });
}

start().catch((err) => {
  console.error('[PrimeQuiz Dev] Failed to start:', err);
  process.exit(1);
});
