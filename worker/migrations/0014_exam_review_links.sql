-- Public exam review links: only the SHA-256 hash of the token is stored.
ALTER TABLE exams ADD COLUMN review_token_hash TEXT;
ALTER TABLE exams ADD COLUMN review_token_created_at INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_exams_review_token_hash
  ON exams(review_token_hash) WHERE review_token_hash IS NOT NULL;
