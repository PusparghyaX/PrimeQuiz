-- Reliability, snapshot media preservation, retryable notification outbox,
-- normalized roll lookups, persisted rank cache, and bot deduplication.

CREATE TABLE IF NOT EXISTS snapshot_media_refs (
  attempt_id TEXT NOT NULL,
  exam_id TEXT NOT NULL DEFAULT '',
  media_key TEXT NOT NULL,
  teacher_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (attempt_id, media_key)
);

CREATE INDEX IF NOT EXISTS idx_snapshot_media_refs_key
  ON snapshot_media_refs(media_key);

CREATE INDEX IF NOT EXISTS idx_snapshot_media_refs_exam
  ON snapshot_media_refs(exam_id);

CREATE INDEX IF NOT EXISTS idx_snapshot_media_refs_teacher
  ON snapshot_media_refs(teacher_id);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  exam_id TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  student_tg_id TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (exam_id, notification_type, student_tg_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_due
  ON notification_deliveries(notification_type, status, next_retry_at);

CREATE TABLE IF NOT EXISTS bot_processed_updates (
  update_id INTEGER PRIMARY KEY,
  processed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bot_processed_updates_at
  ON bot_processed_updates(processed_at);

ALTER TABLE batch_enrollments ADD COLUMN normalized_roll TEXT NOT NULL DEFAULT '';
UPDATE batch_enrollments
  SET normalized_roll = lower(replace(trim(coalesce(student_roll, '')), ' ', ''))
  WHERE normalized_roll = '' AND coalesce(student_roll, '') != '';
CREATE INDEX IF NOT EXISTS idx_batch_enrollments_norm_roll
  ON batch_enrollments(batch_id, normalized_roll);

ALTER TABLE attempts ADD COLUMN normalized_roll TEXT NOT NULL DEFAULT '';
UPDATE attempts
  SET normalized_roll = lower(replace(trim(coalesce(student_roll, '')), ' ', ''))
  WHERE normalized_roll = '' AND coalesce(student_roll, '') != '';
CREATE INDEX IF NOT EXISTS idx_attempts_exam_norm_roll
  ON attempts(exam_id, student_type, normalized_roll);

CREATE INDEX IF NOT EXISTS idx_attempts_exam_mode_status_rank
  ON attempts(exam_id, status, attempt_mode, score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC);

ALTER TABLE attempts ADD COLUMN persisted_rank INTEGER;
ALTER TABLE attempts ADD COLUMN persisted_rank_total INTEGER;

ALTER TABLE exams ADD COLUMN require_account_in_web INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exams ADD COLUMN live_notify_claim_until INTEGER;
ALTER TABLE exams ADD COLUMN results_notify_claim_until INTEGER;
