import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Lock,
  MinusCircle,
  RotateCcw,
  Target,
  XCircle,
} from 'lucide-react';
import type { AttemptResultRecord } from '../../types';
import { formatDurationVerbose } from '../../utils/examLogic';

interface ResultsScreenProps {
  results: AttemptResultRecord[];
  selectedAttemptId: string | null;
  onSelectAttempt: (attemptId: string) => void;
  onReviewSolutions: (attemptId: string) => void;
  onViewLeaderboard: (examCode: string) => void;
  onReattemptExam: (examCode: string) => void;
  onBrowseExams: () => void;
}

export function ResultsScreen({
  results,
  selectedAttemptId,
  onSelectAttempt,
  onReviewSolutions,
  onViewLeaderboard,
  onReattemptExam,
  onBrowseExams,
}: ResultsScreenProps) {
  if (results.length === 0) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <div className="exam-surface rounded-2xl p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 border border-teal-100 flex items-center justify-center mx-auto">
            <Award className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-stone-900">No Exam Results Yet</h1>
          <p className="text-sm text-stone-600 max-w-md mx-auto">
            Complete an assessment to view your detailed scorecard, accuracy breakdown, and
            question-by-question solutions.
          </p>
          <button
            type="button"
            onClick={onBrowseExams}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer"
          >
            Browse Exams
          </button>
        </div>
      </div>
    );
  }

  const activeResult =
    results.find((r) => r.attemptId === selectedAttemptId) || results[0];

  const isUnrankedPractice = activeResult.isPractice || !activeResult.countsForLeaderboard;

  const submittedDate = new Date(activeResult.submittedAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Auto-Submitted / Window Cutoff Banner */}
      {activeResult.autoSubmitted && (
        <section
          role="status"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-sm">
            <div className="font-bold text-amber-950">
              {activeResult.kickoutReason === 'WINDOW_ENDED'
                ? 'Exam Window Closed — Progress Auto-Submitted'
                : 'Time Expired — Progress Auto-Submitted'}
            </div>
            <p className="text-xs sm:text-sm text-amber-900/90 leading-relaxed">
              {activeResult.kickoutReason === 'WINDOW_ENDED'
                ? 'The scheduled exam window ended, so your saved answers were automatically submitted and your session closed.'
                : 'Your exam timer reached 00:00 and all saved answers were automatically submitted.'}
            </p>
          </div>
        </section>
      )}

      {/* Main Scorecard */}
      <section className="exam-surface rounded-2xl p-6 sm:p-7 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-stone-100">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="text-teal-800">{activeResult.subject}</span>
              <span className="text-stone-300">·</span>
              <span
                className={`px-2 py-0.5 rounded-md border ${
                  isUnrankedPractice
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {isUnrankedPractice ? 'Practice (Unranked)' : 'Ranked · Leaderboard'}
              </span>
              {activeResult.autoSubmitted && (
                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                  Auto-Submitted
                </span>
              )}
              <span className="text-stone-300">·</span>
              <span className="text-stone-500 font-medium">{submittedDate}</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-stone-900">
              {activeResult.examTitle}
            </h1>
            <p className="text-xs text-stone-500">
              Candidate:{' '}
              <span className="font-semibold text-stone-700">{activeResult.candidateName}</span>
              {activeResult.rollNumber ? ` · ${activeResult.rollNumber}` : ''}
            </p>
          </div>

          <div className="rounded-xl bg-teal-50 border border-teal-200 px-5 py-3 text-left sm:text-right shrink-0">
            <div className="text-xs font-semibold text-teal-800">Final Score</div>
            <div className="text-3xl font-extrabold font-mono text-stone-900 tabular-nums leading-tight">
              {activeResult.score}
              <span className="text-base font-semibold text-stone-500">
                {' '}
                / {activeResult.maxScore}
              </span>
            </div>
          </div>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl bg-stone-50 border border-stone-200 p-4">
            <div className="text-xs font-medium text-stone-500 mb-1">Percentage</div>
            <div className="text-xl font-bold font-mono text-stone-900 tabular-nums">
              {activeResult.percentage}%
            </div>
          </div>

          <div className="rounded-xl bg-stone-50 border border-stone-200 p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500 mb-1">
              <Target className="w-3.5 h-3.5" />
              <span>Accuracy</span>
            </div>
            <div className="text-xl font-bold font-mono text-stone-900 tabular-nums">
              {activeResult.accuracy}%
            </div>
          </div>

          <div className="rounded-xl bg-stone-50 border border-stone-200 p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500 mb-1">
              <Clock className="w-3.5 h-3.5" />
              <span>Time Taken</span>
            </div>
            <div className="text-xl font-bold font-mono text-stone-900 tabular-nums">
              {formatDurationVerbose(activeResult.timeTakenSeconds)}
            </div>
          </div>

          <div className="rounded-xl bg-stone-50 border border-stone-200 p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500 mb-1">
              <Award className="w-3.5 h-3.5" />
              <span>Leaderboard Rank</span>
            </div>
            {isUnrankedPractice ? (
              <div>
                <div className="text-base font-bold text-indigo-700 leading-tight">Unranked</div>
                <div className="text-[11px] text-stone-500 mt-0.5">
                  Practice mode (not shown)
                </div>
              </div>
            ) : (
              <div className="text-xl font-bold font-mono text-stone-900 tabular-nums">
                {activeResult.rank ? `#${activeResult.rank}` : '—'}
                <span className="text-xs font-medium text-stone-500">
                  {' '}
                  / {activeResult.totalParticipants}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Question Outcome Breakdown */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Correct</span>
            </div>
            <span className="text-base font-bold font-mono text-emerald-900 tabular-nums">
              {activeResult.correctCount}
            </span>
          </div>

          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-red-800">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>Incorrect</span>
            </div>
            <span className="text-base font-bold font-mono text-red-900 tabular-nums">
              {activeResult.incorrectCount}
            </span>
          </div>

          <div className="rounded-xl bg-stone-50 border border-stone-200 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
              <MinusCircle className="w-4 h-4 shrink-0" />
              <span>Skipped</span>
            </div>
            <span className="text-base font-bold font-mono text-stone-900 tabular-nums">
              {activeResult.unansweredCount}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          {activeResult.solutionsHidden ? (
            <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-stone-200 bg-stone-50 text-stone-500 text-xs sm:text-sm font-semibold">
              <Lock className="w-4 h-4" />
              <span>Solutions Hidden by Instructor</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onReviewSolutions(activeResult.attemptId)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <BookOpen className="w-4 h-4" />
              <span>Review Solutions</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onViewLeaderboard(activeResult.examCode)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-sm font-semibold transition-colors cursor-pointer"
          >
            <Award className="w-4 h-4" />
            <span>Official Leaderboard</span>
          </button>
          <button
            type="button"
            onClick={() => onReattemptExam(activeResult.examCode)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-sm font-semibold transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Open Exam Page</span>
          </button>
        </div>
      </section>

      {/* Past Attempts List */}
      {results.length > 1 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-stone-900">All Completed Attempts</h2>
          <div className="exam-surface rounded-2xl divide-y divide-stone-100 overflow-hidden">
            {results.map((item) => {
              const isSelected = item.attemptId === activeResult.attemptId;
              const itemUnranked = item.isPractice || !item.countsForLeaderboard;
              return (
                <button
                  key={item.attemptId}
                  type="button"
                  onClick={() => onSelectAttempt(item.attemptId)}
                  className={`w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-teal-50/70' : 'bg-white hover:bg-stone-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-stone-900 truncate">
                      {item.examTitle}
                    </div>
                    <div className="text-xs text-stone-500 mt-0.5">
                      {item.candidateName} · {itemUnranked ? 'Practice (Unranked)' : 'Ranked'}
                      {item.autoSubmitted ? ' · Auto-Submitted' : ''} ·{' '}
                      {formatDurationVerbose(item.timeTakenSeconds)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-bold font-mono text-stone-900 tabular-nums">
                      {item.score} / {item.maxScore}
                    </div>
                    <div className="text-xs font-semibold text-stone-600 tabular-nums">
                      {item.percentage}% · {item.accuracy}% acc
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
