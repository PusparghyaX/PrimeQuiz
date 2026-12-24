export type DeliveryChannel = 'telegram' | 'website' | 'both';
export type DeliveryMode = DeliveryChannel;
export type ExamStatus = 'published' | 'scheduled' | 'closed' | 'draft';
export type AttemptMode = 'ranked' | 'practice';
export type OptionLetter = 'A' | 'B' | 'C' | 'D';
export type DiagramTarget = 'question' | 'option_A' | 'option_B' | 'option_C' | 'option_D';

export interface TeacherProfile {
  id: string;
  email: string;
  name: string;
  photo_url?: string;
  institute_name: string;
  timezone?: string;
  created_at: number;
}

export interface Batch {
  id: string;
  teacher_id: string;
  name: string;
  description: string;
  join_code?: string | null;
  created_at: number;
  exam_count?: number;
  student_count?: number;
  tgInviteLink?: string;
}

export interface BatchEnrollment {
  id: string;
  batch_id: string;
  teacher_id: string;
  student_type: 'telegram' | 'website';
  student_tg_id: string | null;
  student_name: string;
  student_roll: string;
  student_username: string;
  student_photo_url?: string | null;
  enrolled_at: number;
}

export interface Exam {
  id: string;
  teacher_id: string;
  batch_id: string | null;
  batch_name?: string | null;
  public_code: string;
  title: string;
  delivery_mode: DeliveryMode;
  delivery_channel?: DeliveryChannel;
  duration_minutes: number;
  positive_marks: number;
  negative_marks: number;
  starts_at: number | null;
  ends_at: number | null;
  allow_multiple_attempts: number;
  show_solutions_after: number;
  send_tg_receipt: number;
  require_roll_in_web: number;
  require_account_in_web?: number;
  allow_practice_after_close?: number;
  status: ExamStatus;
  created_at: number;
  updated_at: number;
  question_count?: number;
  attempt_count?: number;
  practice_count?: number;
  /** In-progress attempts inside the lock window (ranked before expiry,
   *  practice inside its resume window). Locks question editing. */
  active_attempt_count?: number;
  tgLink?: string;
}

export interface Question {
  id: string;
  exam_id?: string;
  order_index?: number;
  question_text: string;
  question_diagram_url?: string | null;
  option_a: string;
  option_a_diagram_url?: string | null;
  option_b: string;
  option_b_diagram_url?: string | null;
  option_c: string;
  option_c_diagram_url?: string | null;
  option_d: string;
  option_d_diagram_url?: string | null;
  correct_option: OptionLetter | '';
  explanation?: string;
  marks_override?: number | null;
  negative_override?: number | null;
}

export interface ParsedDiagramBox {
  id: string;
  box_2d: [number, number, number, number];
  target: DiagramTarget;
}

export interface ParsedOcrQuestion {
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: OptionLetter | null;
  explanation: string;
  diagrams: ParsedDiagramBox[];
  low_confidence_fields?: string[];
  confidence_notes?: string[];
}

export interface AttemptSummary {
  id: string;
  exam_id: string;
  exam_title: string;
  exam_code: string;
  batch_id?: string | null;
  batch_name?: string | null;
  student_type: 'telegram' | 'website';
  student_tg_id?: string | null;
  student_name: string;
  student_photo_url?: string | null;
  student_roll: string;
  student_username: string;
  status: 'in_progress' | 'submitted' | 'expired';
  attempt_mode?: AttemptMode;
  auto_submitted?: number;
  score: number;
  max_score: number;
  percentage: number;
  rank?: number | null;
  correct_count: number;
  wrong_count: number;
  skipped_count: number;
  started_at: number;
  submitted_at: number | null;
  time_taken_seconds: number;
  is_running?: boolean;
  answered_count?: number;
  active_seconds?: number;
  duration_seconds?: number;
}

export interface StudentPerformanceSummary {
  key: string;
  student_name: string;
  student_roll: string;
  student_username: string;
  student_type: 'telegram' | 'website';
  student_photo_url?: string | null;
  examsCount: number;
  avgPct: number;
  lastSubmittedAt: number;
  attempts: Array<{
    id: string;
    exam_id: string;
    exam_title: string;
    score: number;
    max_score: number;
    percentage: number;
    submitted_at: number | null;
  }>;
}

export interface DetailedQuestionAttempt extends Question {
  selected_option: OptionLetter | null;
  result_status: 'correct' | 'wrong' | 'skipped';
  marks_awarded: number;
  max_marks: number;
}

export interface TelegramStudent {
  student_tg_id: string;
  student_name: string;
  student_username: string;
  student_photo_url?: string | null;
}

export interface BatchComparisonStat {
  batchId: string | null;
  batchName: string;
  examCount: number;
  submissionCount: number;
  avgPct: number | null;
  passRate: number | null;
}

export interface OverviewResponse {
  metrics: {
    totalBatches: number;
    totalExams: number;
    publishedExams: number;
    scheduledExams?: number;
    draftExams: number;
    totalSubmissions: number;
    totalStudents?: number;
    avgPercentage: number;
    passRate?: number | null;
    scoreDistribution?: Array<{ label: string; min: number; max: number; count: number }>;
    rankedSubmissions?: number;
    practiceSubmissions?: number;
    performanceSubmissions?: number;
    activeInProgressCount?: number;
    telegramSubmissions: number;
    websiteSubmissions: number;
  };
  recentAttempts: AttemptSummary[];
  students: StudentPerformanceSummary[];
  batchComparison?: BatchComparisonStat[];
  attemptsTruncated?: boolean;
  returnedAttempts?: number;
}

export interface ResultsResponse {
  results: AttemptSummary[];
  truncated?: boolean;
  returnedCount?: number;
  nextOffset?: number | null;
  activeInProgressCount?: number;
}

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';

export interface ExamAnalyticsResponse {
  exam: Exam;
  summary: {
    totalSubmissions: number;
    avgScore: number;
    highestScore: number;
  };
  questionStats: Array<{
    questionId: string;
    orderIndex: number;
    questionText: string;
    correctOption: OptionLetter;
    accuracyPct: number;
    skipPct: number;
    difficulty?: QuestionDifficulty | null;
    mostWrongOption?: { option: OptionLetter; count: number; pct: number } | null;
    optionCounts: { A: number; B: number; C: number; D: number; skipped: number };
  }>;
  batchComparison?: BatchComparisonStat[];
}
