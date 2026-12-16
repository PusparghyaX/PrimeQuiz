-- Migration 0010: teacher profile picture URL (Google sign-in photo).
-- Apply remotely BEFORE deploying Worker code that selects or writes
-- photo_url, or teacher profile queries will fail on the missing column.

ALTER TABLE teachers ADD COLUMN photo_url TEXT NOT NULL DEFAULT '';
