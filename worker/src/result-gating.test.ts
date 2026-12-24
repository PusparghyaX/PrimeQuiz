import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function setupExam(
  env: WorkerEnv,
  examPayload: Record<string, unknown>
): Promise<{ token: string; exam: { id: string; public_code: string } }> {
  const regRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Gate Teacher',
        email: `gate-${Math.random().toString(36).slice(2)}@primequiz.edu`,
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const token = sessionTokenFromResponse(regRes);
  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Gated Exam',
        delivery_mode: 'website',
        duration_minutes: 30,
        positive_marks: 4,
        negative_marks: 1,
        ...examPayload,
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
            id: 'gq1',
            question_text: '2+2?',
            option_a: '4',
            option_b: '3',
            option_c: '2',
            option_d: '1',
            correct_option: 'A',
            explanation: 'Basic addition',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(qRes.status, 200);
  return { token, exam };
}

async function startAndSubmit(
  env: WorkerEnv,
  publicCode: string,
  name: string,
  clientId: string
) {
  const startRes = await workerApp.fetch(
    req(`/api/exam/${publicCode}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': clientId },
      body: JSON.stringify({ studentName: name, studentRoll: 'R1' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as {
    attemptId: string;
    sessionToken: string;
    questions: Array<{ id: string }>;
  };
  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: started.sessionToken,
        answers: { [started.questions[0].id]: 'A' },
      }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  const submitted = (await submitRes.json()) as {
    rankPublished: boolean;
    rankPublishAt: number | null;
    scorecard: { score: number; rank: number | null } | null;
    solutions: unknown;
  };
  return { started, submitted };
}

test('ranked score/solutions instant, rank/leaderboard hidden until ends_at', async () => {
  const { env, db } = await makeEnv();
  const now = Date.now();
  const endsAt = now + 10 * 60 * 1000;
  const { exam } = await setupExam(env, {
    status: 'scheduled',
    starts_at: now - 5 * 60 * 1000,
    ends_at: endsAt,
  });

  const { started, submitted } = await startAndSubmit(
    env,
    exam.public_code,
    'Early Finisher',
    'web_client_gate_000001'
  );
  assert.equal(submitted.rankPublished, false);
  assert.equal(submitted.rankPublishAt, endsAt);
  // Result shows immediately; only the rank is held back.
  assert.equal(submitted.scorecard?.score, 4);
  assert.equal(submitted.scorecard?.rank, null);
  assert.ok(submitted.solutions);

  // Review shows score/solutions while rank is pending.
  const pendingReview = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': started.sessionToken },
    }),
    env
  );
  assert.equal(pendingReview.status, 200);
  const pendingBody = (await pendingReview.json()) as {
    rankPublished: boolean;
    attempt: Record<string, unknown>;
    scorecard: { score: number; rank: number | null; totalSubmitted: number };
    solutions: Array<{ correct_option: string }> | null;
  };
  assert.equal(pendingBody.rankPublished, false);
  assert.equal(pendingBody.scorecard.score, 4);
  assert.equal(pendingBody.scorecard.rank, null);
  assert.equal(pendingBody.scorecard.totalSubmitted, 0);
  assert.equal(pendingBody.solutions?.[0].correct_option, 'A');
  assert.equal(pendingBody.attempt.score, 4);

  // Leaderboard hidden while pending.
  const pendingLb = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/leaderboard`),
    env
  );
  const pendingLbBody = (await pendingLb.json()) as {
    rankPublished: boolean;
    rankPublishAt: number | null;
    leaderboard: unknown[];
  };
  assert.equal(pendingLbBody.rankPublished, false);
  assert.equal(pendingLbBody.rankPublishAt, endsAt);
  assert.equal(pendingLbBody.leaderboard.length, 0);

  // Validate reports pending state for local records belonging to the caller.
  const validateRes = await workerApp.fetch(
    req('/api/student/results/validate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_gate_000001',
      },
      body: JSON.stringify({ attemptIds: [started.attemptId] }),
    }),
    env
  );
  const validateBody = (await validateRes.json()) as {
    attempts: Array<{ id: string; rankPublished: boolean; rankPublishAt: number | null }>;
  };
  assert.equal(validateBody.attempts[0].rankPublished, false);
  assert.equal(validateBody.attempts[0].rankPublishAt, endsAt);

  // Exam window ends -> rank/leaderboard publish.
  const examRow = db.tables.exams.find((e) => e.id === exam.id);
  if (examRow) examRow.ends_at = Date.now() - 1000;

  const reviewRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': started.sessionToken },
    }),
    env
  );
  const reviewed = (await reviewRes.json()) as {
    rankPublished: boolean;
    scorecard: { score: number; rank: number; totalSubmitted: number };
    solutions: Array<{ correct_option: string }> | null;
  };
  assert.equal(reviewed.rankPublished, true);
  assert.equal(reviewed.scorecard.score, 4);
  assert.equal(reviewed.scorecard.rank, 1);
  assert.equal(reviewed.scorecard.totalSubmitted, 1);
  assert.equal(reviewed.solutions?.[0].correct_option, 'A');

  const lbRes = await workerApp.fetch(req(`/api/exam/${exam.public_code}/leaderboard`), env);
  const lbBody = (await lbRes.json()) as {
    rankPublished: boolean;
    leaderboard: Array<{ score: number; rank: number; student_name: string }>;
  };
  assert.equal(lbBody.rankPublished, true);
  assert.equal(lbBody.leaderboard.length, 1);
  assert.equal(lbBody.leaderboard[0].score, 4);
  // Full display name, same as teacher results (not shortened).
  assert.equal(lbBody.leaderboard[0].student_name, 'Early Finisher');
});

test('practice result is instant; no-end ranked result shows at once, rank at duration end or close', async () => {
  const { env } = await makeEnv();
  const now = Date.now();

  // Past exam -> practice attempt shows result immediately.
  const { exam: pastExam } = await setupExam(env, {
    status: 'scheduled',
    starts_at: now - 120 * 60 * 1000,
    ends_at: now - 60 * 60 * 1000,
  });
  const practice = await startAndSubmit(
    env,
    pastExam.public_code,
    'Practicer',
    'web_client_gate_000002'
  );
  assert.equal(practice.submitted.rankPublished, true);
  assert.equal(practice.submitted.scorecard?.score, 4);
  assert.ok(practice.submitted.solutions);

  // Published exam with no end time: result/score shows immediately,
  // rank pending until duration finishes (created + 30m) or teacher closes.
  const { token, exam: openExam } = await setupExam(env, { status: 'published' });
  const ranked = await startAndSubmit(
    env,
    openExam.public_code,
    'Ranked Student',
    'web_client_gate_000003'
  );
  assert.equal(ranked.submitted.rankPublished, false);
  assert.ok(
    typeof ranked.submitted.rankPublishAt === 'number' &&
      ranked.submitted.rankPublishAt > Date.now() &&
      ranked.submitted.rankPublishAt <= Date.now() + 30 * 60_000
  );
  assert.equal(ranked.submitted.scorecard?.score, 4);
  assert.ok(ranked.submitted.solutions);
  // Server-side own-results list includes it immediately (website client id).
  const ownRes = await workerApp.fetch(
    req('/api/student/results', {
      headers: { 'X-Student-Client-Id': 'web_client_gate_000003' },
    }),
    env
  );
  assert.equal(ownRes.status, 200);
  const own = (await ownRes.json()) as {
    results: Array<{ attemptId: string; scorecard: { score: number } }>;
  };
  assert.equal(own.results.length, 1);
  assert.equal(own.results[0].attemptId, ranked.started.attemptId);
  assert.equal(own.results[0].scorecard.score, 4);
  assert.equal(ranked.submitted.scorecard?.rank, null);

  const closeRes = await workerApp.fetch(
    req(`/api/teacher/exams/${openExam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'closed' }),
    }),
    env
  );
  assert.equal(closeRes.status, 200);

  const reviewRes = await workerApp.fetch(
    req(`/api/attempts/${ranked.started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': ranked.started.sessionToken },
    }),
    env
  );
  assert.equal(reviewRes.status, 200);
  const reviewed = (await reviewRes.json()) as {
    rankPublished: boolean;
    scorecard: { score: number; rank: number };
  };
  assert.equal(reviewed.rankPublished, true);
  assert.equal(reviewed.scorecard.score, 4);
  assert.equal(reviewed.scorecard.rank, 1);
});

test('setup-webhook accepts TELEGRAM_WEBHOOK_SECRET as setup secret', async () => {
  const { env } = await makeEnv();
  const envWithSecret: WorkerEnv = {
    ...env,
    BOT_TOKEN: '123456:TEST_TOKEN',
    TELEGRAM_WEBHOOK_SECRET: 'provisioned-webhook-secret',
  };
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
  try {
    const badRes = await workerApp.fetch(
      req('/api/telegram/setup-webhook', {
        method: 'POST',
        headers: { 'X-Setup-Secret': 'wrong-secret' },
      }),
      envWithSecret
    );
    assert.equal(badRes.status, 401);

    const okRes = await workerApp.fetch(
      req('/api/telegram/setup-webhook', {
        method: 'POST',
        headers: { 'X-Setup-Secret': 'provisioned-webhook-secret' },
      }),
      envWithSecret
    );
    assert.equal(okRes.status, 200);
    assert.ok(calls.some((u) => u.includes('setWebhook')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
