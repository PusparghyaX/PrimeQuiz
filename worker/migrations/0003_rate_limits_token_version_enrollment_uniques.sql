-- PrimeQuiz Migration 0003: rate limiting, session revocation, enrollment uniqueness

-- Session revocation: incremented on password change/reset; JWTs carry the
-- version they were issued with and are rejected once it no longer matches.
ALTER TABLE teachers ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;

-- Fixed-window rate limit counters (key is a SHA-256 hash, never raw IP/email)
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);

-- Dedupe enrollments before adding unique indexes (keep the earliest row).
DELETE FROM batch_enrollments
WHERE student_tg_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM batch_enrollments other
    WHERE other.batch_id = batch_enrollments.batch_id
      AND other.student_tg_id = batch_enrollments.student_tg_id
      AND (other.enrolled_at < batch_enrollments.enrolled_at
        OR (other.enrolled_at = batch_enrollments.enrolled_at AND other.id < batch_enrollments.id))
  );

DELETE FROM batch_enrollments
WHERE student_client_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM batch_enrollments other
    WHERE other.batch_id = batch_enrollments.batch_id
      AND other.student_client_id = batch_enrollments.student_client_id
      AND (other.enrolled_at < batch_enrollments.enrolled_at
        OR (other.enrolled_at = batch_enrollments.enrolled_at AND other.id < batch_enrollments.id))
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollments_unique_tg
  ON batch_enrollments(batch_id, student_tg_id)
  WHERE student_tg_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollments_unique_client
  ON batch_enrollments(batch_id, student_client_id)
  WHERE student_client_id IS NOT NULL;
