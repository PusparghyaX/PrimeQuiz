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
    SESSION_SECRET: 'test-only-session-secret-profile-sync',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function registerTeacher(env: WorkerEnv, email: string, name: string) {
  const res = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password: 'strong-password-123' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { teacher: { id: string; name: string } };
  return { ...body, token: sessionTokenFromResponse(res) };
}

async function syncProfile(env: WorkerEnv, token: string, body: Record<string, unknown>) {
  const res = await workerApp.fetch(
    req('/api/teacher/sync-profile', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env
  );
  assert.equal(res.status, 200);
  return (await res.json()) as { teacher: { id: string; name: string; institute_name: string } };
}

test('ordinary sync with email-prefix name does not overwrite the saved teacher name', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'realname@school.edu', 'Real Teacher Name');

  // Settings edit persists to D1.
  const putRes = await workerApp.fetch(
    req('/api/teacher/profile', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Edited In Settings', institute_name: 'Edited Institute' }),
    }),
    env
  );
  assert.equal(putRes.status, 200);
  assert.equal(db.tables.teachers.find((t) => t.id === teacher.id)?.name, 'Edited In Settings');

  // Ordinary login sync (old client behaviour: email prefix when the
  // Firebase displayName is empty) must not clobber the edited name.
  const synced = await syncProfile(env, token, { name: 'realname' });
  assert.equal(synced.teacher.name, 'Edited In Settings');
  assert.equal(synced.teacher.institute_name, 'Edited Institute');
  assert.equal(db.tables.teachers.find((t) => t.id === teacher.id)?.name, 'Edited In Settings');

  // Ordinary sync with no name at all also leaves it untouched.
  const syncedNoName = await syncProfile(env, token, {});
  assert.equal(syncedNoName.teacher.name, 'Edited In Settings');
});

test('registration name sets the teacher name; ordinary sync fills placeholders', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'placeholder@school.edu', 'placeholder');

  // Existing name is just the email prefix (placeholder): ordinary sync
  // may fill it with a real name.
  const filled = await syncProfile(env, token, { name: 'Filled Real Name' });
  assert.equal(filled.teacher.name, 'Filled Real Name');

  // A pending-registration name replaces even a real existing name.
  const registered = await syncProfile(env, token, {
    name: 'Name From Registration',
    name_source: 'registration',
    institute_name: 'Registration Institute',
  });
  assert.equal(registered.teacher.name, 'Name From Registration');
  assert.equal(registered.teacher.institute_name, 'Registration Institute');
  assert.equal(
    db.tables.teachers.find((t) => t.id === teacher.id)?.name,
    'Name From Registration'
  );

  // 'Instructor' placeholder can be filled by an ordinary sync.
  const row = db.tables.teachers.find((t) => t.id === teacher.id);
  if (row) row.name = 'Instructor';
  const refilled = await syncProfile(env, token, { name: 'Back To Real' });
  assert.equal(refilled.teacher.name, 'Back To Real');
});
