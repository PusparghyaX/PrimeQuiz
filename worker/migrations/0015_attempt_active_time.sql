-- Active time spent on the exam screen, accumulated by heartbeat while visible.
ALTER TABLE attempts ADD COLUMN active_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attempts ADD COLUMN last_active_at INTEGER;
-- Existing practice attempts: estimate from the stored remaining time.
UPDATE attempts
SET active_seconds = MAX(0, (SELECT duration_minutes * 60 FROM exams WHERE exams.id = attempts.exam_id) - remaining_seconds)
WHERE attempt_mode = 'practice' AND remaining_seconds IS NOT NULL AND active_seconds = 0;
