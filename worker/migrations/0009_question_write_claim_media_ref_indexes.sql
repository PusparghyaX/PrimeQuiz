-- Migration 0009: atomic question-replacement claim + indexed media
-- reference checks. Apply remotely BEFORE deploying Worker code that
-- writes question_write_claim or queries the diagram-key expressions
-- (the code remains correct without the indexes, but the claim column
-- is required).
--
-- question_write_claim is a transient per-replacement token: the teacher
-- question-replace batch sets it (with the revision increment) only when
-- no blocking attempt exists, every following statement in that batch is
-- conditional on the token, and the final statement clears it. Student
-- attempt inserts are conditional on the loaded revision AND a NULL
-- claim, so a start and a replacement can never both win.

ALTER TABLE exams ADD COLUMN question_write_claim TEXT;

-- Expression indexes over the media key embedded in each diagram URL
-- (the part after '/api/media/'), so cleanup can check whether a
-- candidate key is still referenced by any question with indexed point
-- lookups instead of scanning every diagram URL in the table.
CREATE INDEX IF NOT EXISTS idx_questions_q_diagram_key
  ON questions (substr(question_diagram_url, instr(question_diagram_url, '/api/media/') + 11));
CREATE INDEX IF NOT EXISTS idx_questions_a_diagram_key
  ON questions (substr(option_a_diagram_url, instr(option_a_diagram_url, '/api/media/') + 11));
CREATE INDEX IF NOT EXISTS idx_questions_b_diagram_key
  ON questions (substr(option_b_diagram_url, instr(option_b_diagram_url, '/api/media/') + 11));
CREATE INDEX IF NOT EXISTS idx_questions_c_diagram_key
  ON questions (substr(option_c_diagram_url, instr(option_c_diagram_url, '/api/media/') + 11));
CREATE INDEX IF NOT EXISTS idx_questions_d_diagram_key
  ON questions (substr(option_d_diagram_url, instr(option_d_diagram_url, '/api/media/') + 11));
