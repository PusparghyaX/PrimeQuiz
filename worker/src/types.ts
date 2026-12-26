// Minimal Web-Standard Cloudflare D1 & R2 interfaces so the worker compiles
// cleanly in both Wrangler and monorepo TypeScript checks.

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: {
    changes?: number;
    last_row_id?: number;
    duration?: number;
  };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec?(query: string): Promise<unknown>;
}

export interface R2ObjectBody {
  key: string;
  size: number;
  etag?: string;
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
  };
  arrayBuffer(): Promise<ArrayBuffer>;
  body?: ReadableStream<Uint8Array> | null;
}

export interface R2PutOptions {
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
  };
  customMetadata?: Record<string, string>;
}

export interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string | Blob,
    options?: R2PutOptions
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string | string[]): Promise<void>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
  props: Record<string, unknown>;
}

export interface ScheduledEvent {
  scheduledTime: number;
  cron: string;
}

export interface WorkerEnv {
  DB: D1Database;
  MEDIA_BUCKET?: R2Bucket;
  TIGRIS_BUCKET?: string;
  TIGRIS_ENDPOINT?: string;
  TIGRIS_ACCESS_KEY_ID?: string;
  TIGRIS_SECRET_ACCESS_KEY?: string;
  BOT_TOKEN?: string;
  BOT_USERNAME?: string;
  STUDENT_APP_URL?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  APP_SHORT_NAME?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  FIREBASE_PROJECT_ID?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  RESEND_API_KEY?: string;
  RESET_FROM_EMAIL?: string;
  SUPPORT_EMAIL?: string;
  SUPPORT_FROM_EMAIL?: string;
}

export interface AuthenticatedTeacher {
  uid: string;
  email: string;
  emailVerified?: boolean;
  name: string;
  /** Raw name claim from the ID token, when present (name falls back to
   *  the email prefix, so sync must not treat that fallback as a real
   *  provider name). */
  profileName?: string;
  picture?: string;
  /** Firebase sign_in_provider claim, for example 'password' or 'google.com'. */
  signInProvider?: string;
  /** 'session' = legacy worker HS256 JWT, 'firebase' = Firebase Auth ID token */
  authSource?: 'session' | 'firebase';
  /** How the credential arrived: explicit Bearer header or session cookie. */
  authVia?: 'bearer' | 'cookie';
  /** Original Firebase user id (uid may be resolved to a linked teacher row) */
  firebaseUid?: string;
  /** token_version claim from a session JWT (revocation check) */
  tokenVersion?: number;
  issuedAt?: number;
  expiresAt?: number;
}

export interface StudentAccountRow {
  id: string;
  firebase_uid: string;
  email: string;
  name: string;
  picture_url: string | null;
  provider: string;
  created_at: number;
  updated_at: number;
  last_seen_at: number;
}

export type DeliveryChannel = 'telegram' | 'website' | 'both';
/** Legacy mirror column value (both is stored as telegram there). */
export type DeliveryMode = 'telegram' | 'website';
export type ExamStatus = 'published' | 'scheduled' | 'closed' | 'draft';
export type OptionLetter = 'A' | 'B' | 'C' | 'D';
export type StudentType = 'telegram' | 'website';
export type AttemptStatus = 'in_progress' | 'submitted' | 'expired';
export type AttemptMode = 'ranked' | 'practice';

export interface TeacherRow {
  id: string;
  email: string;
  password_hash?: string;
  token_version?: number;
  name: string;
  photo_url?: string;
  institute_name: string;
  timezone?: string;
  created_at: number;
}

export interface BatchRow {
  id: string;
  teacher_id: string;
  name: string;
  description: string;
  join_code?: string | null;
  created_at: number;
}

export interface BatchEnrollmentRow {
  id: string;
  batch_id: string;
  teacher_id: string;
  student_type: StudentType;
  student_tg_id: string | null;
  student_client_id?: string | null;
  student_name: string;
  student_roll: string;
  normalized_roll?: string;
  student_username: string;
  enrolled_at: number;
}

export interface ExamRow {
  id: string;
  teacher_id: string;
  batch_id: string | null;
  public_code: string;
  title: string;
  description: string;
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
  live_notified_at?: number | null;
  live_notify_claim_until?: number | null;
  results_notified_at?: number | null;
  results_notify_claim_until?: number | null;
  question_revision?: number;
  question_write_claim?: string | null;
  review_token_hash?: string | null;
  review_token_created_at?: number | null;
  created_at: number;
  updated_at: number;
}

export interface QuestionRow {
  id: string;
  exam_id: string;
  order_index: number;
  question_text: string;
  question_diagram_url: string | null;
  option_a: string;
  option_a_diagram_url: string | null;
  option_b: string;
  option_b_diagram_url: string | null;
  option_c: string;
  option_c_diagram_url: string | null;
  option_d: string;
  option_d_diagram_url: string | null;
  correct_option: OptionLetter;
  explanation: string;
  marks_override: number | null;
  negative_override: number | null;
}

export interface AttemptRow {
  id: string;
  exam_id: string;
  teacher_id: string;
  student_type: StudentType;
  student_tg_id: string | null;
  student_client_id?: string | null;
  student_name: string;
  student_roll: string;
  normalized_roll?: string;
  student_username: string;
  student_photo_url?: string | null;
  session_token_hash: string;
  status: AttemptStatus;
  attempt_mode?: AttemptMode;
  auto_submitted?: number;
  answers_json: string;
  answers_seq?: number;
  question_revision?: number;
  question_snapshot_json?: string | null;
  grading_snapshot_json?: string | null;
  remaining_seconds?: number | null;
  active_seconds?: number;
  last_active_at?: number | null;
  score: number;
  max_score: number;
  correct_count: number;
  wrong_count: number;
  skipped_count: number;
  started_at: number;
  expires_at: number;
  submitted_at: number | null;
  time_taken_seconds: number;
  persisted_rank?: number | null;
  persisted_rank_total?: number | null;
}

export interface MediaCleanupOutboxRow {
  key: string;
  teacher_id: string;
  attempts: number;
  last_error: string | null;
  created_at: number;
  next_retry_at: number;
}

export interface NotificationDeliveryRow {
  exam_id: string;
  notification_type: 'exam_live' | 'rank_published';
  student_tg_id: string;
  status: 'sent' | 'blocked' | 'failed';
  attempts: number;
  next_retry_at: number;
  last_error: string;
  updated_at: number;
}

export type WorkerVariables = {
  teacher: AuthenticatedTeacher;
};
