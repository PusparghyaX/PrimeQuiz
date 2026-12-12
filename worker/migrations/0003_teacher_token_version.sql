-- PrimeQuiz Migration 0003: Teacher JWT Session Revocation (token_version)
-- Cleanly applies on top of 0001 and 0002 without duplicate column conflicts.

ALTER TABLE teachers ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
