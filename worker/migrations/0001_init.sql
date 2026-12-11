-- PrimeQuiz Serverless Multi-Teacher Schema (Cloudflare D1 / SQLite)

-- 1. Teachers (Multi-Teacher Isolation via Firebase Auth UID)
CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT DEFAULT '',
  name TEXT NOT NULL,
  institute_name TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 2. Batches / Classes per Teacher
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  join_code TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE
);

-- 2b. Student Batch Enrollments
CREATE TABLE IF NOT EXISTS batch_enrollments (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  student_type TEXT NOT NULL CHECK(student_type IN ('telegram', 'website')) DEFAULT 'website',
  student_tg_id TEXT,
  student_name TEXT NOT NULL,
  student_roll TEXT DEFAULT '',
  student_username TEXT DEFAULT '',
  enrolled_at INTEGER NOT NULL,
  FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE
);

-- 3. Exams
CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL,
  batch_id TEXT,
  public_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  delivery_mode TEXT NOT NULL CHECK(delivery_mode IN ('telegram', 'website')) DEFAULT 'telegram',
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  positive_marks REAL NOT NULL DEFAULT 1.0,
  negative_marks REAL NOT NULL DEFAULT 0.0,
  starts_at INTEGER,
  ends_at INTEGER,
  allow_multiple_attempts INTEGER NOT NULL DEFAULT 0,
  show_solutions_after INTEGER NOT NULL DEFAULT 1,
  send_tg_receipt INTEGER NOT NULL DEFAULT 1,
  require_roll_in_web INTEGER NOT NULL DEFAULT 0,
  allow_practice_after_close INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK(status IN ('draft', 'scheduled', 'published', 'closed')) DEFAULT 'published',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE SET NULL
);

-- 4. Questions (LaTeX text + R2 WebP Diagram URLs for stem AND options A-D)
CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  question_diagram_url TEXT,
  option_a TEXT NOT NULL,
  option_a_diagram_url TEXT,
  option_b TEXT NOT NULL,
  option_b_diagram_url TEXT,
  option_c TEXT NOT NULL,
  option_c_diagram_url TEXT,
  option_d TEXT NOT NULL,
  option_d_diagram_url TEXT,
  correct_option TEXT NOT NULL CHECK(correct_option IN ('A', 'B', 'C', 'D')),
  explanation TEXT DEFAULT '',
  marks_override REAL,
  negative_override REAL,
  FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
);

-- 5. Attempts (Supports BOTH Telegram users & Website guests)
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  student_type TEXT NOT NULL CHECK(student_type IN ('telegram', 'website')),
  student_tg_id TEXT,
  student_name TEXT NOT NULL,
  student_roll TEXT DEFAULT '',
  student_username TEXT DEFAULT '',
  session_token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress', 'submitted', 'expired')) DEFAULT 'in_progress',
  attempt_mode TEXT NOT NULL CHECK(attempt_mode IN ('ranked', 'practice')) DEFAULT 'ranked',
  auto_submitted INTEGER NOT NULL DEFAULT 0,
  answers_json TEXT NOT NULL DEFAULT '{}',
  score REAL DEFAULT 0,
  max_score REAL DEFAULT 0,
  correct_count INTEGER DEFAULT 0,
  wrong_count INTEGER DEFAULT 0,
  skipped_count INTEGER DEFAULT 0,
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  submitted_at INTEGER,
  time_taken_seconds INTEGER DEFAULT 0,
  FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_batches_teacher ON batches(teacher_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_batches_join_code ON batches(join_code);
CREATE INDEX IF NOT EXISTS idx_enrollments_batch ON batch_enrollments(batch_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_teacher ON batch_enrollments(teacher_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_tg ON batch_enrollments(batch_id, student_tg_id);
CREATE INDEX IF NOT EXISTS idx_exams_teacher ON exams(teacher_id);
CREATE INDEX IF NOT EXISTS idx_exams_batch ON exams(batch_id);
CREATE INDEX IF NOT EXISTS idx_exams_code ON exams(public_code);
CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(exam_id, order_index);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_teacher ON attempts(teacher_id);
CREATE INDEX IF NOT EXISTS idx_attempts_tg ON attempts(exam_id, student_tg_id);
