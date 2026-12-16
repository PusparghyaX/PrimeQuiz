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
import { OFFLINE_UNSYNCED_WARNING } from '../../utils/reconciliation';
import {
  formatDurationVerbose,
  formatRankPublishTime,
  isRankPending,
} from '../../utils/examLogic';

interface ResultsScreenProps {
  results: AttemptResultRecord[];
  selectedAttemptId: string | null;
  onSelectAttempt: (attemptId: string) => void;
  onReviewSolutions: (attemptId: string) => void;
  onViewLeaderboard: (examCode: string) => void;
  onReattemptExam: (examCode: string) => void;
  onBrowseExams: () => void;
  onAcknowledgeOfflineUnsynced?: (attemptId: string) => void;
}

export function ResultsScreen({
  results,
  selectedAttemptId,
  onSelectAttempt,
  onReviewSolutions,
  onViewLeaderboard,
  onReattemptExam,
  onBrowseExams,
  onAcknowledgeOfflineUnsynced,
}: ResultsScreenProps) {
  if (results.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-3 sm:px-5 py-6">
        <div className="exam-surface rounded-xl p-6 text-center space-y-3">
          <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 flex items-center justify-center mx-auto">
            <Award className="w-4 h-4" />
          </div>
          <h1 className="text-base font-bold text-stone-900">No Exam Results Yet</h1>
          <button
            type="button"
            onClick={onBrowseExams}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
          >
            Browse Exams
          </button>
        </div>
      </div>
    );
  }

  const selectedResult = selectedAttemptId
    ? results.find((r) => r.attemptId === selectedAttemptId)
    : undefined;
  const activeResult = selectedResult || results[0];
  const selectedMissing = Boolean(selectedAttemptId && !selectedResult);
  const activeAttempted = activeResult.correctCount + activeResult.incorrectCount;

  const isUnrankedPractice = activeResult.isPractice || !activeResult.countsForLeaderboard;
  const rankPending = isRankPending(activeResult);
  const publishLabel = formatRankPublishTime(activeResult.rankPublishAt);

  const submittedDate = new Date(activeResult.submittedAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      {selectedMissing && (
        <section
          role="status"
          className="rounded-xl border border-stone-300 bg-stone-100 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-stone-800"
        >
          <AlertTriangle className="w-4 h-4 text-stone-500 shrink-0 mt-0.5" />
          <span>
            <strong>That result is no longer available - showing latest.</strong> It may
            have been deleted or cleared from this device.
          </span>
        </section>
      )}

      {/* Auto-Submitted / Window Cutoff Banner */}
      {activeResult.autoSubmitted && (
        <section
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-amber-950">
              {activeResult.kickoutReason === 'WINDOW_ENDED'
                ? 'Exam Window Closed - Progress Auto-Submitted'
                : 'Time Expired - Progress Auto-Submitted'}
            </div>
            <p className="text-amber-900/90 leading-relaxed">
              {activeResult.kickoutReason === 'WINDOW_ENDED'
                ? 'The scheduled exam window ended, so your saved answers were automatically submitted.'
                : 'Your exam timer reached 00:00 and all saved answers were automatically submitted.'}
            </p>
          </div>
        </section>
      )}

      {activeResult.offlineUnsyncedChangesDidNotCount && (
        <section
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1.5 text-xs">
            <div className="font-bold text-amber-950">Offline changes did not count</div>
            <p className="text-amber-900/90 leading-relaxed">
              {OFFLINE_UNSYNCED_WARNING} Your unsynced copy is saved on this device
              until you acknowledge this result.
            </p>
            {onAcknowledgeOfflineUnsynced && (
              <button
                type="button"
                onClick={() => onAcknowledgeOfflineUnsynced(activeResult.attemptId)}
                className="min-h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
              >
                I understand
              </button>
            )}
          </div>
        </section>
      )}

      {/* Main Scorecard */}
      <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3.5 border-b border-stone-100">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              <span className="text-teal-800">{activeResult.subject}</span>
              <span className="text-stone-300">·</span>
              <span
                className={`px-1.5 py-0.5 rounded border ${
                  isUnrankedPractice
                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {isUnrankedPractice ? 'Practice (Unranked)' : 'Ranked'}
              </span>
              {activeResult.autoSubmitted && (
                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                  Auto-Submitted
                </span>
              )}
              <span className="text-stone-300">·</span>
              <span className="text-stone-500 font-medium">{submittedDate}</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-stone-900">
              {activeResult.examTitle}
            </h1>
            <p className="text-[11px] text-stone-500">
              Candidate:{' '}
              <span className="font-semibold text-stone-700">{activeResult.candidateName}</span>
              {activeResult.rollNumber ? ` · ${activeResult.rollNumber}` : ''}
            </p>
          </div>

          <div className="rounded-lg bg-teal-50 border border-teal-200 px-3.5 py-2 text-left sm:text-right shrink-0">
            <div className="text-[10.5px] font-semibold text-teal-800">Final Score</div>
            <div className="text-xl sm:text-2xl font-extrabold font-mono text-stone-900 tabular-nums leading-tight">
              {activeResult.score}
              <span className="text-xs font-semibold text-stone-500">
                {' '}
                / {activeResult.maxScore}
              </span>
            </div>
          </div>
        </div>

        {rankPending && (
          <div
            role="status"
            className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 flex items-start gap-2.5"
          >
            <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5 text-xs">
              <div className="font-bold text-amber-950">Rank not published yet</div>
              <p className="text-amber-900/90 leading-relaxed">
                Rank will be published after the exam ends
                {publishLabel ? ` (${publishLabel})` : ''}.
              </p>
            </div>
          </div>
        )}

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5">
            <div className="text-[10.5px] font-medium text-stone-500">Percentage</div>
            <div className="text-base font-bold font-mono text-stone-900 tabular-nums mt-0.5">
              {activeResult.percentage}%
            </div>
          </div>

          <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
              <Target className="w-3 h-3" />
              <span>Accuracy</span>
            </div>
            <div className="text-base font-bold font-mono text-stone-900 tabular-nums mt-0.5">
              {activeAttempted > 0 ? `${activeResult.accuracy}%` : '-'}
            </div>
          </div>

          <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
              <Clock className="w-3 h-3" />
              <span>Time</span>
            </div>
            <div className="text-base font-bold font-mono text-stone-900 tabular-nums mt-0.5">
              {formatDurationVerbose(activeResult.timeTakenSeconds)}
            </div>
          </div>

          <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5">
            <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
              <Award className="w-3 h-3" />
              <span>Rank</span>
            </div>
            {isUnrankedPractice ? (
              <div className="text-xs font-bold text-stone-700 mt-0.5">Unranked</div>
            ) : rankPending ? (
              <div className="text-xs font-bold text-amber-700 mt-0.5">
                Rank will be published after the exam ends
              </div>
            ) : (
              <div className="text-base font-bold font-mono text-stone-900 tabular-nums mt-0.5">
                {activeResult.rank ? `#${activeResult.rank}` : '-'}
                <span className="text-[11px] font-medium text-stone-500">
                  {' '}
                  / {activeResult.totalParticipants}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Question Outcome Breakdown */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Correct</span>
            </div>
            <span className="text-sm font-bold font-mono text-emerald-900 tabular-nums">
              {activeResult.correctCount}
            </span>
          </div>

          <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-800">
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Wrong</span>
            </div>
            <span className="text-sm font-bold font-mono text-red-900 tabular-nums">
              {activeResult.incorrectCount}
            </span>
          </div>

          <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-700">
              <MinusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Skipped</span>
            </div>
            <span className="text-sm font-bold font-mono text-stone-900 tabular-nums">
              {activeResult.unansweredCount}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {activeResult.solutionsHidden ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-stone-50 text-stone-500 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5" />
              <span>Solutions Hidden</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onReviewSolutions(activeResult.attemptId)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Review Solutions</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onViewLeaderboard(activeResult.examCode)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Award className="w-3.5 h-3.5" />
            <span>Leaderboard</span>
          </button>
          <button
            type="button"
            onClick={() => onReattemptExam(activeResult.examCode)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-xs font-semibold transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Exam Page</span>
          </button>
        </div>
      </section>

      {/* Past Attempts List */}
      {results.length > 1 && (
        <section className="space-y-2">
          <h2 className="text-sm font-bold text-stone-900">All Completed Attempts</h2>
          <div className="exam-surface rounded-xl divide-y divide-stone-100 overflow-hidden">
            {results.map((item) => {
              const isSelected = item.attemptId === activeResult.attemptId;
              const itemUnranked = item.isPractice || !item.countsForLeaderboard;
              const itemDate = new Date(item.submittedAt).toLocaleString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              });
              const itemAttempted = item.correctCount + item.incorrectCount;
              return (
                <button
                  key={item.attemptId}
                  type="button"
                  aria-pressed={isSelected}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelectAttempt(item.attemptId)}
                  className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-teal-50/70' : 'bg-white hover:bg-stone-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-stone-900 truncate">
                      {item.examTitle}
                    </div>
                    <div className="text-[11px] text-stone-500 mt-0.5 truncate">
                      {itemDate} · <span className="font-mono">#{item.examCode}</span> ·{' '}
                      {item.candidateName} · {itemUnranked ? 'Practice' : 'Ranked'}
                      {item.autoSubmitted ? ' · Auto' : ''} ·{' '}
                      {formatDurationVerbose(item.timeTakenSeconds)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <>
                        <div className="text-xs font-bold font-mono text-stone-900 tabular-nums">
                          {item.score} / {item.maxScore}
                        </div>
                        <div className="text-[11px] font-semibold text-stone-600 tabular-nums">
                          {item.percentage}% ·{' '}
                          {itemAttempted > 0 ? `${item.accuracy}% acc` : '- acc'}
                          {isRankPending(item) ? ' · Rank pending' : ''}
                        </div>
                    </>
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
