import { Hono } from 'hono';
import { clientIp, readJsonBody } from '../services/http.ts';
import { rateLimitResponse } from '../services/rateLimit.ts';
import type { WorkerEnv, WorkerVariables } from '../types.ts';

export const supportRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

function cleanText(raw: unknown, maxLength: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLength) : '';
}

function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

supportRoutes.post('/feedback', async (c) => {
  const parsed = await readJsonBody<{
    name?: string;
    email?: string;
    problem?: string;
    website?: string;
  }>(c, { maxBytes: 16 * 1024 });
  if (!parsed.ok) {
    return c.json(
      { error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' },
      parsed.tooLarge ? 413 : 400
    );
  }

  // Honeypot: real users never see or fill this field. Pretend success so
  // bots do not learn to adapt, but send nothing.
  if (cleanText(parsed.body.website, 200)) {
    return c.json({ ok: true });
  }

  const name = cleanText(parsed.body.name, 120);
  const email = cleanText(parsed.body.email, 254).toLowerCase();
  const problem = cleanText(parsed.body.problem, 5000);

  if (!name) return c.json({ error: 'Please enter your name.' }, 400);
  if (!isValidEmail(email)) {
    return c.json({ error: 'Please enter a valid email address.' }, 400);
  }
  if (problem.length < 10) {
    return c.json(
      { error: 'Please describe your problem in at least 10 characters.' },
      400
    );
  }

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `support:ip:${clientIp(c)}`, limit: 5, windowSec: 3600 },
    { key: `support:email:${email}`, limit: 5, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const resendKey = (c.env.RESEND_API_KEY || '').trim();
  const destination = (c.env.SUPPORT_EMAIL || '').trim();
  if (!resendKey || !isValidEmail(destination)) {
    console.error('[PrimeQuiz Worker] Support email is not configured.');
    return c.json(
      { error: 'Support messages are temporarily unavailable. Please try again later.' },
      503
    );
  }

  const from = (c.env.SUPPORT_FROM_EMAIL || c.env.RESET_FROM_EMAIL || 'PrimeQuiz <noreply@primequiz.app>').trim();
  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [destination],
        reply_to: email,
        subject: `PrimeQuiz support message from ${name}`,
        text: `Name: ${name}\nEmail: ${email}\n\nProblem:\n${problem}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.error('[PrimeQuiz Worker] Support email send failed:', err);
    return c.json(
      { error: 'Your message could not be sent. Please try again.' },
      502
    );
  }

  if (!response.ok) {
    console.error('[PrimeQuiz Worker] Support email send failed:', response.status);
    return c.json(
      { error: 'Your message could not be sent. Please try again.' },
      502
    );
  }

  return c.json({ ok: true });
});
