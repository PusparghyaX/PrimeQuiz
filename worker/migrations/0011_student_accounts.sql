-- PrimeQuiz Migration 0011: Web student accounts (Firebase Auth)
-- A verified Firebase student (email/password or Google) gets one row
-- here, linked by verified email. Attempts and batch enrollments keep
-- using the existing student_client_id plumbing with the stable value
-- 'fb_<student_accounts.id>', so no attempt/enrollment columns change
-- and Telegram identity scoping is untouched.

CREATE TABLE IF NOT EXISTS student_accounts (
  id TEXT PRIMARY KEY,
  firebase_uid TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  picture_url TEXT,
  provider TEXT NOT NULL DEFAULT 'password',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_accounts_firebase_uid
  ON student_accounts(firebase_uid);

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_accounts_email
  ON student_accounts(lower(email));
