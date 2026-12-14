-- PrimeQuiz Migration 0007: lookup indexes only (no schema/data change).
-- Apply remotely BEFORE deploying worker code that relies on the new
-- query shapes for performance (code remains correct without them).
-- No partial unique index for single ranked attempts: allow_multiple_attempts
-- is per-exam, so uniqueness is enforced by an atomic INSERT..SELECT claim.

CREATE INDEX IF NOT EXISTS idx_attempts_tg_status
  ON attempts(student_tg_id, status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_attempts_client_status
  ON attempts(student_client_id, status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_attempts_exam_status_mode
  ON attempts(exam_id, status, attempt_mode);
CREATE INDEX IF NOT EXISTS idx_attempts_teacher_status_submitted
  ON attempts(teacher_id, status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_attempts_exam_identity_status
  ON attempts(exam_id, student_tg_id, status);
CREATE INDEX IF NOT EXISTS idx_attempts_exam_client_status
  ON attempts(exam_id, student_client_id, status);

CREATE INDEX IF NOT EXISTS idx_enrollments_tg_student
  ON batch_enrollments(student_tg_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_client_student
  ON batch_enrollments(student_client_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_batch_roll
  ON batch_enrollments(batch_id, student_roll);

CREATE INDEX IF NOT EXISTS idx_teachers_email_lower
  ON teachers(lower(email));
CREATE INDEX IF NOT EXISTS idx_exams_batch_status
  ON exams(batch_id, status);
CREATE INDEX IF NOT EXISTS idx_exams_teacher_updated
  ON exams(teacher_id, updated_at);
