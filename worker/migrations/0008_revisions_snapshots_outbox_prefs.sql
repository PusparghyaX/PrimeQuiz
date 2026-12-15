-- Migration 0008: exam question revisions, attempt snapshots, practice remaining time,
-- retryable media cleanup outbox, and teacher timezone preference.

ALTER TABLE exams ADD COLUMN question_revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE attempts ADD COLUMN question_revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE attempts ADD COLUMN question_snapshot_json TEXT;
ALTER TABLE attempts ADD COLUMN grading_snapshot_json TEXT;
ALTER TABLE attempts ADD COLUMN remaining_seconds INTEGER;
ALTER TABLE teachers ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';

CREATE TABLE IF NOT EXISTS media_cleanup_outbox (
  key TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  next_retry_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_cleanup_outbox_retry
  ON media_cleanup_outbox(next_retry_at);
