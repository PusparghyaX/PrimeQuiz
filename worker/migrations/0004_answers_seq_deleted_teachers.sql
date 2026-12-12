-- PrimeQuiz Migration 0004: monotonic answer-sync sequence + deleted-teacher tombstones

-- Client sends a strictly increasing seq with every autosave/submit; the
-- Worker ignores payloads whose seq is not newer than the stored one, so
-- concurrent/out-of-order saves cannot lose or grade stale answers.
ALTER TABLE attempts ADD COLUMN answers_seq INTEGER NOT NULL DEFAULT 0;

-- Tombstones for deleted teacher accounts. A still-valid Firebase ID token
-- for a deleted uid must not resurrect the account via ensureTeacherExists.
-- Password re-registration with the same email clears the email tombstone.
CREATE TABLE IF NOT EXISTS deleted_teachers (
  id TEXT PRIMARY KEY,
  email TEXT,
  deleted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deleted_teachers_email ON deleted_teachers(email);
