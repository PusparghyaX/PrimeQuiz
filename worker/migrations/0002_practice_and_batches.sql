-- PrimeQuiz Migration 0002: Practice Mode After Close, Attempt Mode & Batch Enrollment

ALTER TABLE batches ADD COLUMN join_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_batches_join_code ON batches(join_code);

ALTER TABLE exams ADD COLUMN allow_practice_after_close INTEGER NOT NULL DEFAULT 1;

ALTER TABLE attempts ADD COLUMN attempt_mode TEXT NOT NULL CHECK(attempt_mode IN ('ranked', 'practice')) DEFAULT 'ranked';
ALTER TABLE attempts ADD COLUMN auto_submitted INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS batch_enrollments (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  student_type TEXT NOT NULL CHECK(student_type IN ('telegram', 'website')) DEFAULT 'website',
  student_tg_id TEXT,
  student_name TEXT NOT NULL,
  student_roll TEXT DEFAULT '',
  student_username TEXT DEFAULT '',
  enrolled_at INTEGER NOT NULL,
  FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_enrollments_batch ON batch_enrollments(batch_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_teacher ON batch_enrollments(teacher_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_tg ON batch_enrollments(batch_id, student_tg_id);
