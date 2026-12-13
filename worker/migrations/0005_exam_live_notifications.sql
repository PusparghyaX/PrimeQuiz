-- Exam-live Telegram notifications: remember which exams already messaged
-- their enrolled batch students so the cron never sends duplicates.
ALTER TABLE exams ADD COLUMN live_notified_at INTEGER;

-- Backfill: exams that are already live at migration time must not trigger
-- a surprise notification blast on the first cron run. Only exams that go
-- live after this migration (or are published later) will notify.
UPDATE exams
SET live_notified_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE status IN ('published', 'scheduled')
  AND (starts_at IS NULL OR starts_at <= CAST(strftime('%s', 'now') AS INTEGER) * 1000);

CREATE INDEX IF NOT EXISTS idx_exams_live_notify
  ON exams(status, live_notified_at, starts_at);
