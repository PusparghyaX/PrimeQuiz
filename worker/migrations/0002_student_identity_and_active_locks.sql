-- PrimeQuiz Migration 0002: Durable Website Student Identity & Active Attempt Uniqueness
-- Cleanly applies on top of 0001_init.sql without duplicate column or table conflicts.

ALTER TABLE attempts ADD COLUMN student_client_id TEXT;
ALTER TABLE batch_enrollments ADD COLUMN student_client_id TEXT;

CREATE INDEX IF NOT EXISTS idx_attempts_client
  ON attempts(exam_id, student_client_id);

CREATE INDEX IF NOT EXISTS idx_enrollments_client
  ON batch_enrollments(batch_id, student_client_id);

-- Enforce at most one concurrent in-progress attempt per student per exam
CREATE UNIQUE INDEX IF NOT EXISTS idx_attempts_active_tg
  ON attempts(exam_id, student_tg_id)
  WHERE status = 'in_progress' AND student_tg_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_attempts_active_web
  ON attempts(exam_id, student_client_id)
  WHERE status = 'in_progress' AND student_client_id IS NOT NULL;
