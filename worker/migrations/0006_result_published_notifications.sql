-- Result-published Telegram notifications: remember which exams already
-- messaged their submitted students so the cron never sends duplicates.
ALTER TABLE exams ADD COLUMN results_notified_at INTEGER;

-- Backfill: exams already completed at migration time must not trigger a
-- surprise notification blast on the first cron run. Only exams that
-- complete after this migration will notify.
UPDATE exams
SET results_notified_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE status = 'closed'
   OR (ends_at IS NOT NULL AND ends_at <= CAST(strftime('%s', 'now') AS INTEGER) * 1000);

CREATE INDEX IF NOT EXISTS idx_exams_results_notify
  ON exams(status, results_notified_at, ends_at);
