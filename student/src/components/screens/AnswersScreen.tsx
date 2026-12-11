import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Lightbulb,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { AttemptResultRecord, OptionKey } from '../../types';
import { getOptionDiagramUrl } from '../../utils/examLogic';
import { DiagramRenderer } from '../DiagramRenderer';

interface AnswersScreenProps {
  result: AttemptResultRecord;
  bookmarkedIds: string[];
  onToggleBookmark: (questionId: string) => void;
  onBack: () => void;
}

type ReviewFilter = 'all' | 'correct' | 'incorrect' | 'skipped' | 'bookmarked';

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

export function AnswersScreen({
  result,
  bookmarkedIds,
  onToggleBookmark,
  onBack,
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
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`solution-${questionId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="min-h-dvh bg-[#FAF9F6] pb-16">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-100"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Results</span>
          </button>

          <div className="text-right min-w-0">
            <div className="text-xs font-bold text-stone-900 truncate">{result.examTitle}</div>
            <div className="text-[11px] font-mono text-stone-500 tabular-nums">
              Score {result.score}/{result.maxScore} · {result.percentage}%
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-5">
        {/* Quick Jump Palette + Filter Tabs */}
        <section className="exam-surface rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-lg font-bold text-stone-900">Detailed Solutions</h1>
            <div className="flex flex-wrap items-center gap-1.5">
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
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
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

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100">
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
                  onClick={() => scrollToQuestion(item.question.id)}
                  className={`w-9 h-9 rounded-lg border font-mono text-xs font-bold tabular-nums transition-colors ${cls}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </section>

        {/* Solution Cards */}
        {filteredItems.length === 0 ? (
          <div className="exam-surface rounded-2xl p-8 text-center text-sm text-stone-500">
            No questions match this filter.
          </div>
        ) : (
          <div className="space-y-4">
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
                  className="exam-surface rounded-2xl p-5 sm:p-6 space-y-4 scroll-mt-20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-sm font-bold text-stone-900 tabular-nums">
                        Q{question.index + 1}
                      </span>
                      <span className="text-stone-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-semibold text-stone-600">
                        {question.subject_topic}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      {isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 font-mono tabular-nums">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Correct (+{item.marksAwarded})</span>
                        </span>
                      ) : isUnanswered ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-stone-600 font-mono tabular-nums">
                          <MinusCircle className="w-4 h-4" />
                          <span>Skipped (0)</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-red-700 font-mono tabular-nums">
                          <XCircle className="w-4 h-4" />
                          <span>Incorrect ({item.marksAwarded})</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => onToggleBookmark(question.id)}
                        aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark question'}
                        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors ${
                          isBookmarked
                            ? 'bg-amber-50 border-amber-300 text-amber-700'
                            : 'bg-white border-stone-200 text-stone-500 hover:text-stone-900'
                        }`}
                      >
                        <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-amber-500' : ''}`} />
                      </button>
                    </div>
                  </div>

                  <p className="text-[15px] sm:text-base font-medium text-stone-900 leading-relaxed">
                    {question.question_text}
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
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'
                        : 'space-y-2'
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
                        <div key={key} className={`rounded-xl border p-3.5 ${cardStyle}`}>
                          <div className="flex items-start gap-2.5">
                            <span
                              className={`w-6 h-6 rounded-md font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                                isCorrectOpt
                                  ? 'bg-emerald-600 text-white'
                                  : isUserWrong
                                  ? 'bg-red-600 text-white'
                                  : 'bg-stone-100 text-stone-700'
                              }`}
                            >
                              {key}
                            </span>

                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="text-sm font-medium text-stone-900 leading-snug">
                                {question.options[key]}
                              </div>
                              {isCorrectOpt && (
                                <div className="text-[11px] font-bold text-emerald-800">
                                  Correct Answer
                                  {selectedOption === key ? ' · Your Choice' : ''}
                                </div>
                              )}
                              {isUserWrong && (
                                <div className="text-[11px] font-bold text-red-800">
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
                    <div className="rounded-xl bg-stone-50 border border-stone-200 p-4 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                        <Lightbulb className="w-4 h-4 text-teal-700 shrink-0" />
                        <span>Explanation</span>
                      </div>
                      <p className="text-sm text-stone-700 leading-relaxed">
                        {question.explanation}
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
