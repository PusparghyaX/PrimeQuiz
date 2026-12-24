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
  GuestStudentUser,
  LocalAttemptState,
  TelegramUser,
  WebStudentUser,
} from '../../types';
import {
  computeSavedAttemptRemainingSeconds,
  formatClock,
  getExamAvailabilityState,
  isRankPending,
  normalizeCode,
} from '../../utils/examLogic';
import { StudentAvatar } from '../StudentAvatar';

interface HomeScreenProps {
  exams: ExamMeta[];
  batches: EnrolledBatchFeed[];
  results: AttemptResultRecord[];
  savedAttempts: LocalAttemptState[];
  telegramUser: TelegramUser | null;
  webUser?: WebStudentUser | null;
  guestUser?: GuestStudentUser | null;
  isActive?: boolean;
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
  webUser = null,
  guestUser = null,
  isActive = true,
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

  const hasUrgentClock =
    savedAttempts.some((saved) => !saved.isPractice) ||
    exams.some((exam) => {
      const st = getExamAvailabilityState(exam, nowMs);
      if (st.status === 'upcoming' && exam.starts_at) {
        return exam.starts_at - nowMs <= 60 * 60_000;
      }
      if (st.status === 'live' && exam.ends_at) {
        return exam.ends_at - nowMs <= 60 * 60_000;
      }
      return false;
    });

  // 1s tick only when active and a ranked resume timer or <=60m deadline is live;
  // otherwise refresh every 15s so the portal stays cool without stale status.
  useEffect(() => {
    if (!isActive) return;
    setNowMs(Date.now());
    const id = window.setInterval(
      () => setNowMs(Date.now()),
      hasUrgentClock ? 1_000 : 15_000
    );
    return () => window.clearInterval(id);
  }, [isActive, hasUrgentClock]);

  const liveExams = exams.filter((e) => getExamAvailabilityState(e, nowMs).status === 'live');
  const scheduledExams = exams
    .filter((e) => getExamAvailabilityState(e, nowMs).status === 'upcoming')
    .sort((a, b) => (a.starts_at ?? Number.MAX_SAFE_INTEGER) - (b.starts_at ?? Number.MAX_SAFE_INTEGER));
  const practiceExams = exams.filter((e) => {
    const st = getExamAvailabilityState(e, nowMs);
    return st.status === 'ended' && st.canStart;
  });

  const recentResults = results.slice(0, 3);

  // Weighted accuracy: Σcorrect / Σattempted (practice + ranked as-is),
  // excluding zero-attempt results. A plain mean of percentages would let
  // a 1-question attempt outweigh a 50-question one.
  const attemptedResults = results.filter(
    (r) => r.correctCount + r.incorrectCount > 0
  );
  const totalCorrect = attemptedResults.reduce((acc, r) => acc + r.correctCount, 0);
  const totalAttempted = attemptedResults.reduce(
    (acc, r) => acc + r.correctCount + r.incorrectCount,
    0
  );
  const avgAccuracy =
    totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : null;

  /** Live remaining seconds: ranked counts down to expiresAt/window end;
   *  practice keeps its saved (pausable) remaining time. */
  const savedRemainingSeconds = (saved: LocalAttemptState): number =>
    computeSavedAttemptRemainingSeconds(saved, nowMs);

  /** Batch counts derived from the exams list (same source as the lists
   *  below) when it fully covers the batch; otherwise the feed's grouping. */
  const batchCounts = (feed: EnrolledBatchFeed) => {
    const fromExams = exams.filter((e) => e.batch_id === feed.batch.id);
    if (fromExams.length === 0 || fromExams.length !== feed.exams.length) {
      // Recompute from availability (duration-end aware) instead of the
      // feed's grouped buckets, which go stale in the local cache.
      let live = 0;
      let scheduled = 0;
      let past = 0;
      for (const ex of feed.exams) {
        const st = getExamAvailabilityState(ex, nowMs).status;
        if (st === 'live') live += 1;
        else if (st === 'upcoming') scheduled += 1;
        else past += 1;
      }
      return { live, scheduled, past };
    }
    let live = 0;
    let scheduled = 0;
    let past = 0;
    for (const ex of fromExams) {
      const st = getExamAvailabilityState(ex, nowMs).status;
      if (st === 'live') live += 1;
      else if (st === 'upcoming') scheduled += 1;
      else past += 1;
    }
    return { live, scheduled, past };
  };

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
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      {/* Compact Hero & Direct Code Card */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: 'easeOut' }}
        className="exam-surface rounded-2xl p-4 sm:p-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 max-w-lg">
            {!telegramUser && !webUser && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500">
                <span className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-stone-600">
                  <UserX className="w-3 h-3 text-stone-400" />
                  <span>{guestUser ? 'Guest' : 'Web Student Mode'}</span>
                </span>
                {guestUser && <span className="truncate">{guestUser.name}</span>}
              </div>
            )}
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900 leading-tight">
              Student Exam Portal
            </h1>
          </div>

          <form onSubmit={handleOpenByCode} className="w-full lg:w-72 shrink-0 space-y-1">
            <label htmlFor="quick-exam-code" className="block text-[11px] font-semibold text-stone-700">
              Join by Direct Exam Code
            </label>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <KeyRound className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="quick-exam-code"
                  type="text"
                  value={codeInput}
                  onChange={(e) => {
                    setCodeInput(e.target.value);
                    if (codeError) setCodeError(null);
                  }}
                  placeholder="Exam code (e.g. PHY101)"
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <button
                type="submit"
                disabled={!normalizeCode(codeInput)}
                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                Open
              </button>
            </div>
            {codeError && <p className="text-[11px] font-medium text-red-600">{codeError}</p>}
          </form>
        </div>

        {/* Compact Summary Strip */}
        <div className="grid grid-cols-3 gap-2 mt-4 pt-3.5 border-t border-stone-100">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 hidden sm:flex items-center justify-center shrink-0">
              <Zap className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-stone-500">Live Now</div>
              <div className="text-base font-extrabold font-mono text-stone-900 tabular-nums leading-tight">
                {liveExams.length}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-100 hidden sm:flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-stone-500">Completed</div>
              <div className="text-base font-extrabold font-mono text-stone-900 tabular-nums leading-tight">
                {results.length}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 border border-amber-100 hidden sm:flex items-center justify-center shrink-0">
              <Target className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-stone-500">Avg. Accuracy</div>
              <div className="text-base font-extrabold font-mono text-stone-900 tabular-nums leading-tight">
                {avgAccuracy !== null ? `${avgAccuracy}%` : '-'}
              </div>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Active Saved Attempt Resume Banners (all saved attempts) */}
      {savedAttempts.map((saved) => {
        const remaining = savedRemainingSeconds(saved);
        const expired = !saved.isPractice && remaining <= 0;
        return (
          <motion.section
            key={saved.attemptId}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  Continue In-Progress Attempt{saved.isPractice ? ' · Practice' : ' · Ranked'}
                </span>
              </div>
              <div className="text-sm font-bold text-stone-900">{saved.examTitle}</div>
              <div className="text-[11px] text-stone-600 tabular-nums">
                {Object.keys(saved.answers).length} answered ·{' '}
                {expired ? (
                  <span className="font-semibold text-red-700">
                    time expired - resume to submit your saved answers
                  </span>
                ) : (
                  <>
                    <span className="font-mono font-semibold">{formatClock(remaining)}</span>{' '}
                    left
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenExam(saved.examCode)}
              aria-label={`Resume ${saved.examTitle}`}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Resume Exam</span>
            </button>
          </motion.section>
        );
      })}

      {/* Enrolled Batches Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-teal-700" />
            <h2 className="text-sm font-bold text-stone-900">My Enrolled Batches</h2>
            {batches.length > 0 && (
              <span className="text-[11px] font-mono text-stone-500">({batches.length})</span>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenJoinBatch}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Join Batch</span>
          </button>
        </div>

        {batches.length === 0 ? (
          <div className="exam-surface rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-stone-900">
                Have a Batch Code from your teacher?
              </div>
              <p className="text-[11px] text-stone-600 max-w-lg leading-relaxed">
                Enroll once with your batch join code to see all live tests, upcoming scheduled
                exams, and past practice papers for your class.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenJoinBatch}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-700 text-teal-800 bg-teal-50/70 hover:bg-teal-50 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-3 h-3" />
              <span>Enroll with Batch Code</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {batches.map((feed) => (
              <button
                key={feed.batch.id}
                type="button"
                onClick={() => onSelectBatchInExams(feed.batch.id)}
                className="group exam-surface rounded-xl p-3.5 text-left hover:border-teal-300 hover:shadow-sm transition-all flex flex-col justify-between gap-2 cursor-pointer"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-stone-900 truncate">
                      {feed.batch.name}
                    </span>
                    <span className="font-mono text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded shrink-0">
                      #{feed.batch.join_code}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500">
                    {feed.batch.teacher_name}
                    {feed.batch.institute_name ? ` · ${feed.batch.institute_name}` : ''}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100 text-[11px] font-semibold tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    {(() => {
                      const counts = batchCounts(feed);
                      return (
                        <>
                          <span className="text-emerald-700">{counts.live} Live</span>
                          <span className="text-amber-700">{counts.scheduled} Scheduled</span>
                          <span className="text-stone-600">{counts.past} Past</span>
                        </>
                      );
                    })()}
                  </div>
                  <span className="inline-flex items-center gap-1 text-teal-700">
                    <span>View</span>
                    <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Live Assessments */}
      {liveExams.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-stone-900">Active Assessments · Leaderboard Open</h2>
            <button
              type="button"
              onClick={onViewAllExams}
              className="group inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {liveExams.map((exam, idx) => {
              const hasSaved = savedAttempts.some(
                (s) => s.examCode.toLowerCase() === exam.public_code.toLowerCase()
              );
              const avail = getExamAvailabilityState(exam, nowMs);
              return (
                <motion.article
                  key={exam.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: idx * 0.03 }}
                  className="exam-surface rounded-xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 hover:border-teal-300 hover:shadow-sm transition-all"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                      <span className="text-emerald-700 truncate">{avail.detail}</span>
                      <span className="font-mono text-stone-500 shrink-0">{exam.public_code}</span>
                    </div>
                    <h3 className="text-sm font-bold text-stone-900 leading-snug">{exam.title}</h3>
                    <div className="text-[11px] font-medium text-stone-500 tabular-nums pt-0.5">
                      {exam.duration_minutes}m · {exam.question_count} Qs · +
                      {exam.marks_per_question}/
                      {exam.negative_marks > 0 ? `-${exam.negative_marks}` : '0'} ·{' '}
                      {exam.total_participants} ranked
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-stone-100">
                    <button
                      type="button"
                      onClick={() => onViewLeaderboard(exam.public_code)}
                      className="group inline-flex items-center gap-1 text-[11px] font-semibold text-stone-600 hover:text-stone-900 cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5 text-stone-400 group-hover:text-amber-600 transition-colors" />
                      <span>Leaderboard</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenExam(exam.public_code)}
                      className="group inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      <span>{hasSaved ? 'Resume' : 'Open Exam'}</span>
                      <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
                    </button>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </section>
      )}

      {/* Upcoming Scheduled Exams */}
      {scheduledExams.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 text-amber-600" />
              <h2 className="text-sm font-bold text-stone-900">Upcoming Scheduled Exams</h2>
            </div>
            <button
              type="button"
              onClick={onViewAllExams}
              className="group inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              <span>See schedule</span>
              <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
          <div className="exam-surface rounded-xl divide-y divide-stone-100 overflow-hidden">
            {scheduledExams.slice(0, 4).map((exam) => {
              const avail = getExamAvailabilityState(exam, nowMs);
              return (
                <button
                  key={exam.id}
                  type="button"
                  onClick={() => onOpenExam(exam.public_code)}
                  className="group w-full px-3.5 py-2.5 bg-white hover:bg-stone-50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[13px] font-bold text-stone-900 truncate">{exam.title}</div>
                    <div className="text-[11px] text-stone-500 tabular-nums">
                      {avail.detail} · {exam.duration_minutes}m · {exam.question_count} Qs
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10.5px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-mono tabular-nums">
                      {avail.label}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-stone-400 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Past Practice Exams Quick Strip */}
      {practiceExams.length > 0 && liveExams.length === 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-stone-900">Past Exams · Practice Open</h2>
            <button
              type="button"
              onClick={onViewAllExams}
              className="group inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
          <div className="exam-surface rounded-xl divide-y divide-stone-100 overflow-hidden">
            {practiceExams.slice(0, 4).map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => onOpenExam(exam.public_code)}
                className="group w-full px-3.5 py-2.5 bg-white hover:bg-stone-50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-stone-900 truncate">{exam.title}</div>
                  <div className="text-[11px] text-stone-500 mt-0.5 tabular-nums">
                    {exam.subject} · {exam.duration_minutes}m · {exam.question_count} Qs · Unranked Practice
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 shrink-0">
                  <span>Practice</span>
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recent Results */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-stone-900">Recent Submissions</h2>
        {recentResults.length === 0 ? (
          <div className="exam-surface rounded-xl p-4 text-center space-y-1">
            <p className="text-xs font-semibold text-stone-900">No completed exams yet</p>
            <p className="text-[11px] text-stone-500 max-w-md mx-auto">
              Enroll in a batch or open a direct exam link to start a ranked test or unranked
              practice paper and view your scorecard here.
            </p>
          </div>
        ) : (
          <div className="exam-surface rounded-xl divide-y divide-stone-100 overflow-hidden">
            {recentResults.map((res) => (
              <button
                key={res.attemptId}
                type="button"
                onClick={() => onViewResult(res.attemptId)}
                className="group w-full px-3.5 py-2.5 bg-white hover:bg-stone-50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <StudentAvatar name={res.candidateName} photoUrl={telegramUser?.photo_url || webUser?.picture} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-700 text-[11px] font-bold text-white" />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold text-stone-900 truncate">{res.examTitle}</div>
                  <div className="text-[11px] text-stone-500 mt-0.5 truncate">
                    {res.candidateName}
                    {res.isPractice ? ' · Practice' : res.rank ? ` · Rank #${res.rank}` : ''}
                    {res.autoSubmitted ? ' · Auto' : ''}
                    {` · ${res.correctCount}/${res.correctCount + res.incorrectCount + res.unansweredCount} correct`}
                    {isRankPending(res) ? ' · Rank pending' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <>
                        <div className="text-xs font-bold font-mono text-stone-900 tabular-nums">
                          {res.score} / {res.maxScore}
                        </div>
                        <div className="text-[11px] font-semibold text-emerald-700 flex items-center justify-end gap-0.5 tabular-nums">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{res.percentage}%</span>
                        </div>
                    </>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-stone-400 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
