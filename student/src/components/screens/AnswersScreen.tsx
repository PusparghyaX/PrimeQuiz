import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Lightbulb,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { AttemptResultRecord, OptionKey } from '../../types';
import { getOptionDiagramUrl } from '../../utils/examLogic';
import { OFFLINE_UNSYNCED_WARNING } from '../../utils/reconciliation';
import { DiagramRenderer } from '../DiagramRenderer';
import { MathText } from '../MathText';

interface AnswersScreenProps {
  result: AttemptResultRecord;
  bookmarkedIds: string[];
  /** Solutions are being refetched (older results are stripped locally). */
  reviewLoading?: boolean;
  reviewError?: string | null;
  onRetryReview?: () => void;
  onToggleBookmark: (questionId: string) => void;
  onBack: () => void;
  onAcknowledgeOfflineUnsynced?: () => void;
}

type ReviewFilter = 'all' | 'correct' | 'incorrect' | 'skipped' | 'bookmarked';

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

export function AnswersScreen({
  result,
  bookmarkedIds,
  reviewLoading = false,
  reviewError = null,
  onRetryReview,
  onToggleBookmark,
  onBack,
  onAcknowledgeOfflineUnsynced,
}: AnswersScreenProps) {
  const [filter, setFilter] = useState<ReviewFilter>('all');

  const filteredItems = useMemo(() => {
    return result.reviewItems.filter((item) => {
      if (filter === 'correct') return item.isCorrect;
      if (filter === 'incorrect') return !item.isCorrect && !item.isUnanswered;
      if (filter === 'skipped') return item.isUnanswered;
      if (filter === 'bookmarked') return bookmarkedIds.includes(item.question.id);
      return true;
    });
  }, [result.reviewItems, filter, bookmarkedIds]);

  const scrollToQuestion = (questionId: string) => {
    setFilter('all');
    // Double rAF: the first frame commits the filter reset (previously
    // hidden cards re-enter the DOM), the second lets layout settle, so
    // the target exists at its final position before we scroll to it.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = document.getElementById(`solution-${questionId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  };

  return (
    <div className="min-h-dvh bg-[#FAF9F6] pb-10">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-11 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Results</span>
          </button>

          <div className="text-right min-w-0">
            <div className="text-[11px] font-bold text-stone-900 truncate">{result.examTitle}</div>
            <div className="text-[10.5px] font-mono text-stone-500 tabular-nums">
              Score {result.score}/{result.maxScore} · {result.percentage}%
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 space-y-3.5">
        {result.offlineUnsyncedChangesDidNotCount && (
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
              {result.reviewItems.some(
                (item) =>
                  result.unsyncedAnswers?.[item.question.id] ||
                  result.unsyncedClearedQuestionIds?.includes(item.question.id)
              ) && (
                <ul className="text-amber-900/90 leading-relaxed list-disc pl-4 space-y-0.5">
                  {result.reviewItems
                    .filter(
                      (item) =>
                        result.unsyncedAnswers?.[item.question.id] ||
                        result.unsyncedClearedQuestionIds?.includes(item.question.id)
                    )
                    .map((item) => (
                      <li key={item.question.id}>
                        Q{item.question.index + 1}:{' '}
                        {result.unsyncedAnswers?.[item.question.id]
                          ? `offline answer ${result.unsyncedAnswers[item.question.id]} did not count.`
                          : 'offline clear did not count.'}{' '}
                        Graded answer: {item.selectedOption ?? 'blank'}.
                      </li>
                    ))}
                </ul>
              )}
              {onAcknowledgeOfflineUnsynced && (
                <button
                  type="button"
                  onClick={onAcknowledgeOfflineUnsynced}
                  className="min-h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  I understand
                </button>
              )}
            </div>
          </section>
        )}
        {/* Quick Jump Palette + Filter Tabs */}
        <section className="exam-surface rounded-xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-sm font-bold text-stone-900">Detailed Solutions</h1>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', label: `All (${result.reviewItems.length})` },
                  { id: 'correct', label: `Correct (${result.correctCount})` },
                  { id: 'incorrect', label: `Wrong (${result.incorrectCount})` },
                  { id: 'skipped', label: `Skipped (${result.unansweredCount})` },
                  { id: 'bookmarked', label: 'Saved' },
                ] as { id: ReviewFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    filter === tab.id
                      ? 'bg-teal-700 text-white'
                      : 'bg-stone-50 border border-stone-200 text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-stone-100">
            {result.reviewItems.map((item, idx) => {
              const cls = item.isCorrect
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : item.isUnanswered
                ? 'bg-stone-50 border-stone-200 text-stone-600'
                : 'bg-red-50 border-red-300 text-red-800';
              return (
                <button
                  key={item.question.id}
                  type="button"
                  aria-label={`Jump to solution ${idx + 1}`}
                  onClick={() => scrollToQuestion(item.question.id)}
                  className={`w-7 h-7 rounded-md border font-mono text-[11px] font-bold tabular-nums transition-colors ${cls}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </section>

        {/* Solution Cards */}
        {result.reviewItems.length === 0 ? (
          <div
            role={reviewError ? 'alert' : 'status'}
            className="exam-surface rounded-xl p-6 text-center space-y-2.5"
          >
            <p className="text-xs text-stone-600">
              {reviewLoading
                ? 'Loading solutions…'
                : result.solutionsHidden
                ? 'Solutions are hidden for this exam.'
                : reviewError
                ? `Couldn’t load solutions: ${reviewError}`
                : 'Solutions aren’t available on this device yet.'}
            </p>
            {!reviewLoading && !result.solutionsHidden && onRetryReview && (
              <button
                type="button"
                onClick={onRetryReview}
                className="min-h-10 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="exam-surface rounded-xl p-6 text-center text-xs text-stone-500">
            No questions match this filter.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredItems.map((item) => {
              const { question, selectedOption, correctOption, isCorrect, isUnanswered } = item;
              const isBookmarked = bookmarkedIds.includes(question.id);
              const hasOptionDiagrams = Boolean(
                question.option_a_diagram_url ||
                  question.option_b_diagram_url ||
                  question.option_c_diagram_url ||
                  question.option_d_diagram_url
              );

              return (
                <article
                  key={question.id}
                  id={`solution-${question.id}`}
                  className="exam-surface rounded-xl p-4 space-y-3 scroll-mt-16"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-stone-100">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-stone-900 tabular-nums">
                        Q{question.index + 1}
                      </span>
                      <span className="text-stone-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[11px] font-semibold text-stone-600">
                        {question.subject_topic}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 font-mono tabular-nums">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Correct (+{item.marksAwarded})</span>
                        </span>
                      ) : isUnanswered ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-600 font-mono tabular-nums">
                          <MinusCircle className="w-3.5 h-3.5" />
                          <span>Skipped (0)</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-700 font-mono tabular-nums">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Wrong ({item.marksAwarded})</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => onToggleBookmark(question.id)}
                        aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark question'}
                        className={`w-7 h-7 rounded-md border flex items-center justify-center transition-colors ${
                          isBookmarked
                            ? 'bg-amber-50 border-amber-300 text-amber-700'
                            : 'bg-white border-stone-200 text-stone-500 hover:text-stone-900'
                        }`}
                      >
                        <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-amber-500' : ''}`} />
                      </button>
                    </div>
                  </div>

                  <p className="text-sm font-medium text-stone-900 leading-relaxed whitespace-pre-line">
                    <MathText text={question.question_text} />
                  </p>

                  {question.question_diagram_url && (
                    <DiagramRenderer
                      src={question.question_diagram_url}
                      alt={`Question ${question.index + 1} diagram`}
                      caption={question.question_diagram_caption}
                      variant="question"
                    />
                  )}

                  <div
                    className={
                      hasOptionDiagrams
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-2'
                        : 'space-y-1.5'
                    }
                  >
                    {OPTION_KEYS.map((key) => {
                      const isCorrectOpt = key === correctOption;
                      const isUserWrong = selectedOption === key && !isCorrectOpt;
                      const optionDiagram = getOptionDiagramUrl(question, key);

                      const cardStyle = isCorrectOpt
                        ? 'border-emerald-400 bg-emerald-50/70'
                        : isUserWrong
                        ? 'border-red-300 bg-red-50/70'
                        : 'border-stone-200 bg-white';

                      return (
                        <div key={key} className={`rounded-lg border p-2.5 ${cardStyle}`}>
                          <div className="flex items-start gap-2">
                            <span
                              className={`w-5 h-5 rounded font-mono text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                isCorrectOpt
                                  ? 'bg-emerald-600 text-white'
                                  : isUserWrong
                                  ? 'bg-red-600 text-white'
                                  : 'bg-stone-100 text-stone-700'
                              }`}
                            >
                              {key}
                            </span>

                            <div className="flex-1 min-w-0 space-y-0.5">
                              <div className="text-xs sm:text-[13px] font-medium text-stone-900 leading-snug">
                                <MathText text={question.options[key]} />
                              </div>
                              {isCorrectOpt && (
                                <div className="text-[10.5px] font-bold text-emerald-800">
                                  Correct Answer
                                  {selectedOption === key ? ' · Your Choice' : ''}
                                </div>
                              )}
                              {isUserWrong && (
                                <div className="text-[10.5px] font-bold text-red-800">
                                  Your Choice · Incorrect
                                </div>
                              )}
                              {optionDiagram && (
                                <DiagramRenderer
                                  src={optionDiagram}
                                  alt={`Option ${key} diagram`}
                                  variant="option"
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {question.explanation && (
                    <div className="rounded-lg bg-stone-50 border border-stone-200 p-3 space-y-1">
                      <div className="flex items-center gap-1 text-[11px] font-bold text-stone-800">
                        <Lightbulb className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                        <span>Explanation</span>
                      </div>
                      <p className="text-xs text-stone-700 leading-relaxed whitespace-pre-line">
                        <MathText text={question.explanation} />
                      </p>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
