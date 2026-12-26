import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import type { WorkerEnv } from './types.ts';

const TEACHER_ORIGIN = 'https://primequiz-teacher.pages.dev';

async function makeEnv(extra: Partial<WorkerEnv> = {}): Promise<WorkerEnv> {
  const { db } = await createLocalRuntime();
  return {
    DB: db,
    ALLOWED_ORIGINS: TEACHER_ORIGIN,
    SESSION_SECRET: 'test-session-secret',
    RESEND_API_KEY: 'test-resend-key',
    SUPPORT_EMAIL: 'developer@example.com',
    ...extra,
  };
}

function feedbackRequest(body: unknown): Request {
  return new Request('http://localhost/api/support/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
    body: JSON.stringify(body),
  });
}

test('support feedback validates name, email and problem', async () => {
  const env = await makeEnv();

  const badEmail = await worker.fetch(
    feedbackRequest({ name: 'Asha', email: 'not-an-email', problem: 'My exam link is not opening.' }),
    env
  );
  assert.equal(badEmail.status, 400);

  const shortProblem = await worker.fetch(
    feedbackRequest({ name: 'Asha', email: 'asha@example.com', problem: 'Help' }),
    env
  );
  assert.equal(shortProblem.status, 400);

  const noName = await worker.fetch(
    feedbackRequest({ name: ' ', email: 'asha@example.com', problem: 'My exam link is not opening.' }),
    env
  );
  assert.equal(noName.status, 400);
});

test('support feedback sends email to the configured destination with reply-to', async () => {
  const env = await makeEnv();
  const originalFetch = globalThis.fetch;
  let sentUrl = '';
  let sentBody: Record<string, unknown> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sentUrl = String(input);
    sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
  }) as typeof fetch;
  try {
    const res = await worker.fetch(
      feedbackRequest({
        name: 'Asha Roy',
        email: 'asha@example.com',
        problem: 'My exam link is not opening for students.',
      }),
      env
    );
    assert.equal(res.status, 200);
    assert.equal(sentUrl, 'https://api.resend.com/emails');
    assert.deepEqual(sentBody.to, ['developer@example.com']);
    assert.equal(sentBody.reply_to, 'asha@example.com');
    assert.match(String(sentBody.text), /My exam link is not opening/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('support feedback honeypot sends nothing and missing config returns 503', async () => {
  const env = await makeEnv();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const honeypot = await worker.fetch(
      feedbackRequest({
        name: 'Bot',
        email: 'bot@example.com',
        problem: 'Spam message that is long enough.',
        website: 'https://spam.example',
      }),
      env
    );
    assert.equal(honeypot.status, 200);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const unconfigured = await makeEnv({ RESEND_API_KEY: undefined, SUPPORT_EMAIL: undefined });
  const res = await worker.fetch(
    feedbackRequest({
      name: 'Asha Roy',
      email: 'asha@example.com',
      problem: 'My exam link is not opening for students.',
    }),
    unconfigured
  );
  assert.equal(res.status, 503);
});
