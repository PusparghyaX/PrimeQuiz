import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  CalendarClock,
  CheckCircle2,
  Clock,
  KeyRound,
  Layers,
  Play,
  Plus,
  Target,
  UserX,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  AttemptResultRecord,
  EnrolledBatchFeed,
  ExamMeta,
  LocalAttemptState,
  TelegramUser,
} from '../../types';
import {
  formatClock,
  getExamAvailabilityState,
  normalizeCode,
} from '../../utils/examLogic';

interface HomeScreenProps {
  exams: ExamMeta[];
  batches: EnrolledBatchFeed[];
  results: AttemptResultRecord[];
  savedAttempts: LocalAttemptState[];
  telegramUser: TelegramUser | null;
  onOpenExam: (publicCode: string) => void;
  onOpenJoinBatch: () => void;
  onSelectBatchInExams: (batchId: string) => void;
  onViewAllExams: () => void;
  onViewResult: (attemptId: string) => void;
  onViewLeaderboard: (examCode?: string) => void;
}

export function HomeScreen({
  exams,
  batches,
  results,
  savedAttempts,
  telegramUser,
  onOpenExam,
  onOpenJoinBatch,
  onSelectBatchInExams,
  onViewAllExams,
  onViewResult,
  onViewLeaderboard,
}: HomeScreenProps) {
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const liveExams = exams.filter((e) => getExamAvailabilityState(e, nowMs).status === 'live');
  const scheduledExams = exams
    .filter((e) => getExamAvailabilityState(e, nowMs).status === 'upcoming')
    .sort((a, b) => (a.starts_at ?? Number.MAX_SAFE_INTEGER) - (b.starts_at ?? Number.MAX_SAFE_INTEGER));
  const practiceExams = exams.filter((e) => {
    const st = getExamAvailabilityState(e, nowMs);
    return st.status === 'ended' && st.canStart;
  });

  const recentResults = results.slice(0, 3);
  const latestSaved = savedAttempts[0] || null;

  const avgAccuracy =
    results.length > 0
      ? Math.round(results.reduce((acc, r) => acc + r.accuracy, 0) / results.length)
      : null;

  const handleOpenByCode = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeCode(codeInput);
    if (!cleaned) {
      setCodeError('Enter a valid exam code from your teacher.');
      return;
    }
    setCodeError(null);
    onOpenExam(cleaned);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-6">
      {/* Hero & Direct Code Card */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: 'easeOut' }}
        className="exam-surface rounded-3xl p-6 sm:p-7"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-500">
              {telegramUser ? (
                <span className="text-emerald-700">
                  Signed in via Telegram as {telegramUser.first_name}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-stone-600">
                  <UserX className="w-3.5 h-3.5 text-stone-400" />
                  <span>Web Student Mode</span>
                </span>
              )}
            </div>
            <h1 className="text-2xl sm:text-[30px] font-extrabold tracking-tight text-stone-900 leading-tight">
              Student Exam Portal
            </h1>
            <p className="text-sm text-stone-600 leading-relaxed">
              Enroll in your teacher’s batch to track all live, upcoming scheduled, and past practice
              exams—or jump directly into an assessment using its code.
            </p>
          </div>

          <form onSubmit={handleOpenByCode} className="w-full lg:w-84 shrink-0 space-y-1.5">
            <label htmlFor="quick-exam-code" className="block text-xs font-semibold text-stone-700">
              Join by Direct Exam Code
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <KeyRound className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="quick-exam-code"
                  type="text"
                  value={codeInput}
                  onChange={(e) => {
                    setCodeInput(e.target.value);
                    if (codeError) setCodeError(null);
                  }}
                  placeholder="Enter exam code (e.g. PHY101)"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                Open
              </button>
            </div>
            {codeError && <p className="text-xs font-medium text-red-600">{codeError}</p>}
          </form>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-3 gap-3 mt-6 pt-5 border-t border-stone-100">
          <div className="flex items-center gap-3">
            <motion.div
              whileHover={{ rotate: 10, scale: 1.08 }}
              className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 border border-teal-100 hidden sm:flex items-center justify-center shrink-0"
            >
              <Zap className="w-4 h-4" />
            </motion.div>
            <div>
              <div className="text-xs font-medium text-stone-500">Live Now</div>
              <div className="text-xl font-extrabold font-mono text-stone-900 tabular-nums leading-tight mt-0.5">
                {liveExams.length}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <motion.div
              whileHover={{ rotate: -10, scale: 1.08 }}
              className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100 hidden sm:flex items-center justify-center shrink-0"
            >
              <CheckCircle2 className="w-4 h-4" />
            </motion.div>
            <div>
              <div className="text-xs font-medium text-stone-500">Completed</div>
              <div className="text-xl font-extrabold font-mono text-stone-900 tabular-nums leading-tight mt-0.5">
                {results.length}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <motion.div
              whileHover={{ rotate: 10, scale: 1.08 }}
              className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 border border-amber-100 hidden sm:flex items-center justify-center shrink-0"
            >
              <Target className="w-4 h-4" />
            </motion.div>
            <div>
              <div className="text-xs font-medium text-stone-500">Avg. Accuracy</div>
              <div className="text-xl font-extrabold font-mono text-stone-900 tabular-nums leading-tight mt-0.5">
                {avgAccuracy !== null ? `${avgAccuracy}%` : '—'}
              </div>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Active Saved Attempt Resume Banner */}
      {latestSaved && (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border border-amber-300 bg-amber-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-800">
              <Clock className="w-4 h-4" />
              <span>Continue In-Progress Attempt</span>
            </div>
            <div className="text-base font-bold text-stone-900">{latestSaved.examTitle}</div>
            <div className="text-xs text-stone-600 tabular-nums">
              {Object.keys(latestSaved.answers).length} answered ·{' '}
              <span className="font-mono font-semibold">
                {formatClock(latestSaved.remainingSeconds)}
              </span>{' '}
              left
            </div>
          </div>
          <motion.button
            type="button"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => onOpenExam(latestSaved.examCode)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Resume Exam</span>
          </motion.button>
        </motion.section>
      )}

      {/* Enrolled Batches Section */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal-700" />
            <h2 className="text-base font-bold text-stone-900">My Enrolled Batches</h2>
            {batches.length > 0 && (
              <span className="text-xs font-mono text-stone-400">({batches.length})</span>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenJoinBatch}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Join Batch</span>
          </button>
        </div>

        {batches.length === 0 ? (
          <div className="exam-surface rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-bold text-stone-900">
                Have a Batch Code from your teacher?
              </div>
              <p className="text-xs text-stone-600 max-w-xl leading-relaxed">
                Enroll once with your batch join code to automatically see all live tests, upcoming
                scheduled exams, and past practice papers for your class.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenJoinBatch}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-teal-700 text-teal-800 bg-teal-50/70 hover:bg-teal-50 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Enroll with Batch Code</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {batches.map((feed) => (
              <button
                key={feed.batch.id}
                type="button"
                onClick={() => onSelectBatchInExams(feed.batch.id)}
                className="group exam-surface rounded-2xl p-4 text-left hover:border-teal-300 hover:shadow-md transition-all flex flex-col justify-between gap-3 cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-stone-900 truncate">
                      {feed.batch.name}
                    </span>
                    <span className="font-mono text-[11px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md shrink-0">
                      #{feed.batch.join_code}
                    </span>
                  </div>
                  <div className="text-xs text-stone-500">
                    {feed.batch.teacher_name}
                    {feed.batch.institute_name ? ` · ${feed.batch.institute_name}` : ''}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100 text-xs font-semibold tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-emerald-700">{feed.grouped.live.length} Live</span>
                    <span className="text-amber-700">
                      {feed.grouped.scheduled.length} Scheduled
                    </span>
                    <span className="text-stone-600">{feed.grouped.past.length} Past</span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-teal-700">
                    <span>View</span>
                    <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Live Assessments */}
      {liveExams.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-stone-900">Active Assessments · Leaderboard Open</h2>
            <button
              type="button"
              onClick={onViewAllExams}
              className="group inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              <span>View all exams</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {liveExams.map((exam, idx) => {
              const hasSaved = savedAttempts.some(
                (s) => s.examCode.toLowerCase() === exam.public_code.toLowerCase()
              );
              const avail = getExamAvailabilityState(exam, nowMs);
              return (
                <motion.article
                  key={exam.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24, delay: idx * 0.04 }}
                  whileHover={{ y: -2 }}
                  className="exam-surface rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-teal-300 hover:shadow-md transition-all"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                      <span className="text-emerald-700 truncate">{avail.detail}</span>
                      <span className="font-mono text-stone-500 shrink-0">{exam.public_code}</span>
                    </div>
                    <h3 className="text-base font-bold text-stone-900 leading-snug">{exam.title}</h3>
                    <p className="text-sm text-stone-600 line-clamp-2 leading-relaxed">
                      {exam.description}
                    </p>
                    <div className="text-xs font-medium text-stone-500 tabular-nums pt-1">
                      {exam.duration_minutes}m · {exam.question_count} Questions · +
                      {exam.marks_per_question}/
                      {exam.negative_marks > 0 ? `-${exam.negative_marks}` : '0'} ·{' '}
                      {exam.total_participants} ranked
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-stone-100">
                    <button
                      type="button"
                      onClick={() => onViewLeaderboard(exam.public_code)}
                      className="group inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 hover:text-stone-900 cursor-pointer"
                    >
                      <Award className="w-4 h-4 text-stone-400 group-hover:text-amber-600 transition-colors" />
                      <span>Leaderboard</span>
                    </button>
                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => onOpenExam(exam.public_code)}
                      className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span>{hasSaved ? 'Resume Exam' : 'Open Exam'}</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                    </motion.button>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </section>
      )}

      {/* Upcoming Scheduled Exams */}
      {scheduledExams.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-600" />
              <h2 className="text-base font-bold text-stone-900">
                Upcoming Scheduled Exams
              </h2>
            </div>
            <button
              type="button"
              onClick={onViewAllExams}
              className="group inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              <span>See schedule</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
          <div className="exam-surface rounded-2xl divide-y divide-stone-100 overflow-hidden">
            {scheduledExams.slice(0, 4).map((exam) => {
              const avail = getExamAvailabilityState(exam, nowMs);
              return (
                <button
                  key={exam.id}
                  type="button"
                  onClick={() => onOpenExam(exam.public_code)}
                  className="group w-full px-5 py-4 bg-white hover:bg-stone-50 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-bold text-stone-900 truncate">{exam.title}</div>
                    <div className="text-xs text-stone-500 tabular-nums">
                      {avail.detail} · {exam.duration_minutes}m · {exam.question_count} Qs
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg font-mono tabular-nums">
                      {avail.label}
                    </span>
                    <ArrowRight className="w-4 h-4 text-stone-400 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Past Practice Exams Quick Strip */}
      {practiceExams.length > 0 && liveExams.length === 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-stone-900">Past Exams · Practice Open</h2>
            <button
              type="button"
              onClick={onViewAllExams}
              className="group inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
          <div className="exam-surface rounded-2xl divide-y divide-stone-100 overflow-hidden">
            {practiceExams.slice(0, 4).map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => onOpenExam(exam.public_code)}
                className="group w-full px-5 py-4 bg-white hover:bg-stone-50 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-stone-900 truncate">{exam.title}</div>
                  <div className="text-xs text-stone-500 mt-0.5 tabular-nums">
                    {exam.subject} · {exam.duration_minutes}m · {exam.question_count} Qs · Unranked Practice
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 shrink-0">
                  <span>Practice</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recent Results */}
      <section className="space-y-3.5">
        <h2 className="text-base font-bold text-stone-900">Recent Submissions</h2>
        {recentResults.length === 0 ? (
          <div className="exam-surface rounded-2xl p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-stone-900">No completed exams yet</p>
            <p className="text-xs text-stone-500 max-w-md mx-auto">
              Enroll in a batch or open a direct exam link to start a ranked test or unranked
              practice paper and view your scorecard here.
            </p>
          </div>
        ) : (
          <div className="exam-surface rounded-2xl divide-y divide-stone-100 overflow-hidden">
            {recentResults.map((res) => (
              <button
                key={res.attemptId}
                type="button"
                onClick={() => onViewResult(res.attemptId)}
                className="group w-full px-5 py-4 bg-white hover:bg-stone-50 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-stone-900 truncate">{res.examTitle}</div>
                  <div className="text-xs text-stone-500 mt-0.5">
                    {res.candidateName}
                    {res.isPractice ? ' · Practice (Unranked)' : res.rank ? ` · Rank #${res.rank}` : ''}
                    {res.autoSubmitted ? ' · Auto-submitted' : ''} · {res.correctCount}/
                    {res.correctCount + res.incorrectCount + res.unansweredCount} correct
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div className="text-sm font-bold font-mono text-stone-900 tabular-nums">
                      {res.score} / {res.maxScore}
                    </div>
                    <div className="text-xs font-semibold text-emerald-700 flex items-center justify-end gap-1 tabular-nums">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>{res.percentage}%</span>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-stone-400 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
