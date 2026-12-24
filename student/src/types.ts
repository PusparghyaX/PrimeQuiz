export type OptionKey = 'A' | 'B' | 'C' | 'D';
export type DeliveryChannel = 'telegram' | 'website' | 'both';
export type DeliveryMode = DeliveryChannel;
export type ExamStatus = 'live' | 'upcoming' | 'ended';
export type EffectiveExamStatus = 'LIVE' | 'SCHEDULED' | 'ENDED';
export type AttemptMode = 'ranked' | 'practice';
export type BatchBucket = 'live' | 'scheduled' | 'past';
export type KickoutReason = 'WINDOW_ENDED' | 'TIME_ENDED' | null;

export type NavigationTab = 'home' | 'exams' | 'results' | 'leaderboard' | 'profile';

export type AppScreen =
  | 'home'
  | 'exams'
  | 'exam-details'
  | 'live-exam'
  | 'exam-review'
  | 'results'
  | 'answers'
  | 'leaderboard'
  | 'profile';

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

/** Signed-in web student (Firebase email/password or Google). */
export interface WebStudentUser {
  uid: string;
  email: string;
  name: string;
  picture: string | null;
  emailVerified: boolean;
  provider: string;
}

/** Guest student on this device: a name plus the stable browser client id. */
export interface GuestStudentUser {
  name: string;
  clientId: string;
}

export interface BatchInfo {
  id: string;
  name: string;
  description: string;
  join_code: string;
  teacher_name: string;
  institute_name: string;
  exam_count?: number;
  student_count?: number;
  tgInviteLink?: string;
}

export interface StoredBatchMembership {
  enrollmentId: string;
  joinCode: string;
  batchId: string;
  batchName: string;
  enrolledAt: number;
}

export interface SavedStudentIdentity {
  name: string;
  rollNumber: string;
}

export interface ExamMeta {
  id: string;
  public_code: string;
  title: string;
  subject: string;
  duration_minutes: number;
  question_count: number;
  marks_per_question: number;
  negative_marks: number;
  delivery_mode: DeliveryMode;
  delivery_channel?: DeliveryChannel;
  require_roll_in_web: boolean;
  status: ExamStatus;
  effective_status?: EffectiveExamStatus;
  bucket?: BatchBucket;
  starts_at?: number | null;
  ends_at?: number | null;
  created_at?: number | null;
  can_start?: boolean;
  can_start_reason?: string | null;
  require_account_in_web?: boolean;
  attempt_mode_on_start?: AttemptMode | null;
  allow_practice_after_close?: boolean;
  allow_practice_reattempt: boolean;
  allow_multiple_attempts?: boolean;
  show_solutions_after?: boolean;
  rank_published?: boolean;
  rank_publish_at?: number | null;
  total_participants: number;
  scheduled_label: string;
  created_by: string;
  institute_name?: string;
  batch_id?: string | null;
  batch_name?: string | null;
  tgLink?: string;
  server_now?: number;
}

export interface EnrolledBatchFeed {
  enrollmentId: string;
  enrolledAt: number;
  batch: BatchInfo;
  exams: ExamMeta[];
  grouped: {
    live: ExamMeta[];
    scheduled: ExamMeta[];
    past: ExamMeta[];
  };
}

export interface ExamQuestion {
  id: string;
  index: number;
  subject_topic: string;
  question_text: string;
  question_diagram_url?: string | null;
  question_diagram_caption?: string | null;
  options: Record<OptionKey, string>;
  option_a_diagram_url?: string | null;
  option_b_diagram_url?: string | null;
  option_c_diagram_url?: string | null;
  option_d_diagram_url?: string | null;
  correct_option?: OptionKey;
  explanation?: string;
  marks?: number;
  negative_marks?: number;
}

export interface LocalAttemptState {
  attemptId: string;
  sessionToken?: string;
  ownerIdentity?: string;
  examCode: string;
  examTitle: string;
  /** Resolved subject label at attempt start; absent on older snapshots. */
  subject?: string;
  isPractice: boolean;
  attemptMode: AttemptMode;
  countsForLeaderboard: boolean;
  candidateName: string;
  rollNumber: string;
  startedAt: number;
  expiresAt?: number;
  windowEndsAt?: number | null;
  durationSeconds: number;
  remainingSeconds: number;
  currentIndex: number;
  answers: Record<string, OptionKey>;
  clearedQuestionIds?: string[];
  hasUnsyncedChanges?: boolean;
  markedIds: string[];
  visitedIds: string[];
  lastSyncedAt: number | null;
  answersSeq?: number;
  /** Per-question elapsed seconds recorded locally while viewing each question. */
  questionTimeSeconds?: Record<string, number>;
  activeSeconds?: number;
  /**
   * Set after expired-attempt reconciliation when offline changes did not
   * count (or could not be graded). The snapshot is kept for inspection
   * until the student acknowledges the result. It must not be reconciled
   * again or resumed while this is true.
   */
  reconciliationAwaitingAcknowledgement?: boolean;
  reconciliationOutcome?: 'graded' | 'rejected' | 'unavailable';
  reconciledAt?: number;
}

export interface ActiveAttemptSession {
  attemptId: string;
  sessionToken: string;
  /** Storage identity that started this session. Async saves and submits
   *  for the session are invalidated if the active identity changes. */
  ownerIdentity?: string;
  exam: ExamMeta;
  questions: ExamQuestion[];
  isPractice: boolean;
  attemptMode: AttemptMode;
  countsForLeaderboard: boolean;
  candidateName: string;
  rollNumber: string;
  startedAt: number;
  serverNow: number;
  expiresAt: number;
  windowEndsAt?: number | null;
  durationSeconds: number;
  /** Server-persisted remaining time for resumable practice attempts. */
  serverRemainingSeconds?: number | null;
  serverActiveSeconds?: number;
  /** Answers already saved on the server (resume); hydrate the UI from
   *  these so a resume never shows blank or autosaves them away. */
  savedAnswers?: Record<string, OptionKey>;
  /** Server answers sequence at start/resume, for merge precedence. */
  answersSeq?: number;
}

export interface QuestionReviewItem {
  question: ExamQuestion;
  selectedOption: OptionKey | null;
  correctOption: OptionKey;
  isCorrect: boolean;
  isUnanswered: boolean;
  marksAwarded: number;
}

export interface AttemptResultRecord {
  attemptId: string;
  examCode: string;
  examTitle: string;
  subject: string;
  candidateName: string;
  rollNumber: string;
  isPractice: boolean;
  attemptMode: AttemptMode;
  countsForLeaderboard: boolean;
  autoSubmitted?: boolean;
  kickoutReason?: KickoutReason;
  submittedAt: number;
  timeTakenSeconds: number;
  durationSeconds: number;
  score: number;
  maxScore: number;
  percentage: number;
  accuracy: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  rank: number | null;
  totalParticipants: number;
  solutionsHidden?: boolean;
  reviewItems: QuestionReviewItem[];
  /**
   * Score/solutions show immediately after submission. Rank publishes
   * only after the exam completes; while false, rank is null and the UI
   * shows a rank-pending label. Undefined on legacy records = published.
   */
  rankPublished?: boolean;
  /** Exam end time (ms) when the rank publishes; null = on teacher close. */
  rankPublishAt?: number | null;
  /** Legacy (pre-correction) fields: false meant the whole result was
   *  hidden/zeroed; such records are rehydrated from the server. */
  resultPublished?: boolean;
  resultPublishAt?: number | null;
  /** Attempt session token, kept locally to fetch the rank after publish. */
  attemptToken?: string;
  /** Storage identity that owns this record on this device. */
  ownerIdentity?: string;
  /**
   * True when offline changes made before expiry did not sync in time.
   * Deadline policy: only the last answers saved on the server count.
   * The unsynced copy below is preserved until the student acknowledges
   * the result, then it is removed.
   */
  offlineUnsyncedChangesDidNotCount?: boolean;
  unsyncedAnswers?: Record<string, OptionKey>;
  unsyncedClearedQuestionIds?: string[];
  /** Per-question elapsed seconds captured locally during the attempt. */
  questionTimeSeconds?: Record<string, number>;
}

export interface AutoSaveResult {
  saved: boolean;
  autoSubmitted: boolean;
  kickedOut: boolean;
  reason?: KickoutReason;
  remainingSeconds?: number;
  expiresAt?: number;
  result?: AttemptResultRecord;
  /** Human-readable failure message when saved is false due to an error. */
  error?: string;
  /** HTTP status of the failure; 0 means network failure / timeout / offline. */
  errorStatus?: number;
  /** True when the active student identity changed while saving. The
   *  response must not update state or storage for the new identity. */
  staleIdentity?: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  attemptId: string;
  studentName: string;
  photoUrl?: string | null;
  rollNumber?: string;
  score: number;
  maxScore: number;
  percentage: number;
  accuracy: number;
  timeTakenSeconds: number;
  submittedAt: number;
  isCurrentUser?: boolean;
}

export interface DirectLinkTarget {
  tab: NavigationTab | null;
  examCode: string | null;
  batchCode: string | null;
  attemptId: string | null;
  forceTelegramGate: boolean;
}

export type PaletteStatus =
  | 'current'
  | 'answered'
  | 'marked'
  | 'answered-marked'
  | 'visited'
  | 'unvisited';
