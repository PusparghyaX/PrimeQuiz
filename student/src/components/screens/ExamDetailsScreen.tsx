import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  Copy,
  FileText,
  Layers,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Trophy,
  UserX,
  Users,
} from 'lucide-react';
import { getSavedStudentIdentity, saveStudentIdentity } from '../../api';
import type { ExamMeta, LocalAttemptState, TelegramUser } from '../../types';
import {
  formatClock,
  formatWindowTimestamp,
  getExamAvailabilityState,
  validateCandidateIdentity,
} from '../../utils/examLogic';
import { BrandLogo } from '../Navigation';

interface ExamDetailsScreenProps {
  exam: ExamMeta;
  telegramUser: TelegramUser | null;
  savedAttempt: LocalAttemptState | null;
  isStarting: boolean;
  startError?: string | null;
  onStartExam: (params: {
    candidateName: string;
    rollNumber: string;
    isPractice: boolean;
  }) => void;
  onResumeAttempt: () => void;
  onDiscardSavedAttempt: () => void;
  onBack: () => void;
}

export function ExamDetailsScreen({
  exam,
  telegramUser,
  savedAttempt,
  isStarting,
  startError,
  onStartExam,
  onResumeAttempt,
  onDiscardSavedAttempt,
  onBack,
}: ExamDetailsScreenProps) {
  const savedIdentity = getSavedStudentIdentity();
  const [candidateName, setCandidateName] = useState(
    () => savedAttempt?.candidateName || savedIdentity.name || ''
  );
  const [rollNumber, setRollNumber] = useState(
    () => savedAttempt?.rollNumber || savedIdentity.rollNumber || ''
  );
  const [touched, setTouched] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const isTelegramAuthenticated = Boolean(telegramUser);
  const availability = useMemo(
    () => getExamAvailabilityState(exam, nowMs),
    [exam, nowMs]
  );

  const validation = useMemo(
    () =>
      validateCandidateIdentity({
        name: candidateName,
        rollNumber,
        requireRoll: exam.require_roll_in_web,
        isTelegramAuthenticated,
      }),
    [candidateName, rollNumber, exam.require_roll_in_web, isTelegramAuthenticated]
  );

  const handleSubmitStart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!availability.canStart) return;
    setTouched(true);
    if (!validation.valid) return;

    const finalName = telegramUser
      ? [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')
      : candidateName.trim();
    const finalRoll = rollNumber.trim();

    if (!telegramUser) {
      saveStudentIdentity({ name: finalName, rollNumber: finalRoll });
    }

    onStartExam({
      candidateName: finalName,
      rollNumber: finalRoll,
      isPractice: availability.startMode === 'practice',
    });
  };

  const handleCopyDirectLink = async () => {
    const url = `${window.location.origin}/exam/${exam.public_code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const savedAnsweredCount = savedAttempt ? Object.keys(savedAttempt.answers).length : 0;
  const canResumeSaved = Boolean(savedAttempt && availability.canStart);

  return (
    <div className="min-h-dvh bg-[#FAF9F6] pb-8">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-11 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to portal"
              className="w-7.5 h-7.5 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <BrandLogo />
          </div>

          <button
            type="button"
            onClick={handleCopyDirectLink}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700 transition-colors cursor-pointer"
          >
            {copiedLink ? (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy Link</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 sm:pt-5 space-y-3.5">
        {/* Assessment Summary */}
        <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              <span className="text-teal-800">{exam.subject}</span>
              <span className="text-stone-300">·</span>
              <span className="font-mono text-stone-600">#{exam.public_code}</span>
              {exam.batch_name && exam.batch_name !== exam.subject && (
                <>
                  <span className="text-stone-300">·</span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                    <Layers className="w-3 h-3" />
                    {exam.batch_name}
                  </span>
                </>
              )}
              <span className="text-stone-300">·</span>
              <span
                className={
                  availability.status === 'live'
                    ? 'text-emerald-700'
                    : availability.status === 'upcoming'
                    ? 'text-amber-700'
                    : availability.startMode === 'practice'
                    ? 'text-indigo-700'
                    : 'text-stone-600'
                }
              >
                {availability.label}
              </span>
            </div>

            <div className="text-[11px] font-medium text-stone-500">
              {exam.created_by}
              {exam.institute_name ? ` · ${exam.institute_name}` : ''}
            </div>
          </div>

          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-stone-900">
              {exam.title}
            </h1>
            {exam.description && (
              <p className="text-xs text-stone-600 mt-1 leading-relaxed">{exam.description}</p>
            )}
          </div>

          {/* Availability & Window Status Banner */}
          {availability.status === 'upcoming' && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 flex items-start gap-2.5">
              <CalendarClock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs text-amber-950">
                <div className="font-bold">
                  Scheduled Exam — {availability.label || 'Opens Soon'}
                </div>
                <p className="text-amber-900/85 leading-relaxed">
                  Opens <span className="font-semibold">{formatWindowTimestamp(exam.starts_at)}</span>
                  {exam.ends_at ? (
                    <>
                      {' '}
                      and closes{' '}
                      <span className="font-semibold">{formatWindowTimestamp(exam.ends_at)}</span>
                    </>
                  ) : null}
                  . Unlocks automatically once the exam starts.
                </p>
              </div>
            </div>
          )}

          {availability.status === 'live' && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 flex items-start gap-2.5">
              <Trophy className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs text-emerald-950">
                <div className="font-bold">Live Ranked Window · Official Leaderboard</div>
                <p className="text-emerald-900/85 leading-relaxed">
                  {exam.ends_at ? (
                    <>
                      Window closes{' '}
                      <span className="font-semibold">{formatWindowTimestamp(exam.ends_at)}</span>.
                      Active attempts auto-submit when the window or timer ends.
                    </>
                  ) : (
                    <>
                      Your attempt counts toward the official leaderboard and auto-submits when
                      time ends.
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          {availability.status === 'ended' && availability.startMode === 'practice' && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 flex items-start gap-2.5">
              <RotateCcw className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs text-indigo-950">
                <div className="font-bold">Exam Window Closed · Practice Mode Open</div>
                <p className="text-indigo-900/85 leading-relaxed">
                  Ranked window closed
                  {exam.ends_at ? ` (${formatWindowTimestamp(exam.ends_at)})` : ''}, but you can
                  still practice anytime and view your scorecard
                  {exam.show_solutions_after ? ' & solutions' : ''}.{' '}
                  <span className="font-semibold">Not shown on the leaderboard.</span>
                </p>
              </div>
            </div>
          )}

          {availability.status === 'ended' && !availability.canStart && (
            <div className="rounded-lg border border-stone-300 bg-stone-100/80 p-3 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-stone-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs text-stone-800">
                <div className="font-bold">Assessment Closed</div>
                <p className="text-stone-600">
                  This exam window has ended and post-window practice is disabled.
                </p>
              </div>
            </div>
          )}

          {/* Compact Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
                <Clock className="w-3 h-3" />
                <span>Duration</span>
              </div>
              <div className="text-sm font-bold text-stone-900 tabular-nums mt-0.5">
                {exam.duration_minutes} mins
              </div>
            </div>

            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
                <FileText className="w-3 h-3" />
                <span>Questions</span>
              </div>
              <div className="text-sm font-bold text-stone-900 tabular-nums mt-0.5">
                {exam.question_count} MCQs
              </div>
            </div>

            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2">
              <div className="text-[10.5px] font-medium text-stone-500">Marking</div>
              <div className="text-sm font-bold font-mono text-stone-900 tabular-nums mt-0.5">
                +{exam.marks_per_question} / -{exam.negative_marks}
              </div>
            </div>

            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
                <Users className="w-3 h-3" />
                <span>Ranked</span>
              </div>
              <div className="text-sm font-bold text-stone-900 tabular-nums mt-0.5">
                {exam.total_participants ?? 0}
              </div>
            </div>
          </div>

          {/* Concise Rules */}
          <div className="rounded-lg bg-stone-50 border border-stone-200 p-3 space-y-1">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-stone-700">
              Instructions
            </div>
            <ul className="text-xs text-stone-600 space-y-1 list-disc pl-4">
              <li>
                Each correct response awards{' '}
                <strong className="text-stone-800">+{exam.marks_per_question} marks</strong>
                {exam.negative_marks > 0 ? (
                  <>
                    {' '}
                    and each wrong answer deducts{' '}
                    <strong className="text-stone-800">-{exam.negative_marks} marks</strong>.
                  </>
                ) : (
                  <> with no negative marking.</>
                )}
              </li>
              <li>Answers autosave locally on every click and sync every 15 seconds.</li>
              <li>
                {availability.startMode === 'practice'
                  ? 'Practice mode shows full scorecards without affecting the official leaderboard.'
                  : 'The exam auto-submits when your timer or scheduled exam window ends.'}
              </li>
            </ul>
          </div>
        </section>

        {/* Resume Saved Attempt Card */}
        {canResumeSaved && savedAttempt && (
          <section className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-amber-800">
                Unfinished Local Attempt Detected
              </div>
              <div className="text-xs font-bold text-stone-900">
                {savedAnsweredCount} / {exam.question_count} answered ·{' '}
                <span className="font-mono tabular-nums">
                  {formatClock(savedAttempt.remainingSeconds)}
                </span>{' '}
                remaining
              </div>
              <div className="text-[11px] text-stone-600">
                Candidate: {savedAttempt.candidateName}
                {savedAttempt.rollNumber ? ` · ${savedAttempt.rollNumber}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onDiscardSavedAttempt}
                className="px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={isStarting}
                onClick={onResumeAttempt}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Resume</span>
              </button>
            </div>
          </section>
        )}

        {/* Candidate Identity & Start Card */}
        <section className="exam-surface rounded-xl p-4 sm:p-5">
          {startError && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
              <span>{startError}</span>
            </div>
          )}

          <form onSubmit={handleSubmitStart} className="space-y-3.5">
            {isTelegramAuthenticated && telegramUser ? (
              <div className="rounded-lg bg-teal-50/70 border border-teal-200 p-3 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold text-xs flex items-center justify-center shrink-0">
                    {telegramUser.first_name[0]?.toUpperCase() || 'T'}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-stone-900 truncate">
                      {[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')}
                    </div>
                    <div className="text-[11px] text-stone-600 font-mono truncate">
                      {telegramUser.username
                        ? `@${telegramUser.username}`
                        : `TG #${telegramUser.id}`}
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Verified</span>
                </span>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-stone-900">Candidate Details</h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500">
                    <UserX className="w-3 h-3" />
                    No login required
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="candidate-name"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="candidate-name"
                      type="text"
                      value={candidateName}
                      onChange={(e) => setCandidateName(e.target.value)}
                      onBlur={() => setTouched(true)}
                      placeholder="e.g. Aarav Sharma"
                      disabled={!availability.canStart}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-stone-50 disabled:text-stone-400"
                    />
                    {touched && validation.nameError && (
                      <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{validation.nameError}</span>
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="candidate-roll"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Roll Number{' '}
                      {exam.require_roll_in_web ? (
                        <span className="text-red-600">*</span>
                      ) : (
                        <span className="text-stone-400 font-normal">(Optional)</span>
                      )}
                    </label>
                    <input
                      id="candidate-roll"
                      type="text"
                      value={rollNumber}
                      onChange={(e) => setRollNumber(e.target.value)}
                      onBlur={() => setTouched(true)}
                      placeholder="e.g. 2026-PHY-104"
                      disabled={!availability.canStart}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-stone-50 disabled:text-stone-400"
                    />
                    {touched && validation.rollError && (
                      <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{validation.rollError}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {canResumeSaved && savedAttempt && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                You already have an active attempt saved above. Click <strong>Resume</strong> to
                continue, or click <strong>Discard</strong> first to start a new attempt.
              </div>
            )}

            <button
              type="submit"
              disabled={isStarting || !availability.canStart || canResumeSaved}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg text-white text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                !availability.canStart || canResumeSaved
                  ? 'bg-stone-300 text-stone-600'
                  : availability.startMode === 'practice'
                  ? 'bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400'
                  : 'bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500'
              }`}
            >
              {availability.status === 'upcoming' ? (
                <>
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>{availability.label || 'Opens at Scheduled Time'}</span>
                </>
              ) : !availability.canStart ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Exam Closed</span>
                </>
              ) : canResumeSaved ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Resume Unfinished Attempt Above</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {isStarting
                      ? 'Preparing Assessment...'
                      : availability.startMode === 'practice'
                      ? 'Start Practice Attempt (Unranked)'
                      : 'Start Live Ranked Exam'}
                  </span>
                </>
              )}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
