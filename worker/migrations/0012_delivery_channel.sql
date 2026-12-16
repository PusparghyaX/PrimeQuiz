-- PrimeQuiz Migration 0012: exam delivery channel (Telegram / Website / Both).
-- Apply remotely BEFORE deploying Worker code that reads or writes
-- delivery_channel. Existing exams default to 'both' so they stay
-- startable from Telegram and the website. The legacy delivery_mode
-- column is kept as a mirror (telegram for telegram/both, website for
-- website) for older clients.

ALTER TABLE exams ADD COLUMN delivery_channel TEXT NOT NULL DEFAULT 'both'
  CHECK(delivery_channel IN ('telegram', 'website', 'both'));
