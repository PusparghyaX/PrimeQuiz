import React, { useEffect, useState } from 'react';
import { DetailSkeleton } from '../components/ui/Skeletons';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../api';
import { MathText } from '../components/MathText';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { formatDuration } from '../lib/time';
import { card } from '../styles/ui';
import type { AttemptSummary, DetailedQuestionAttempt, Exam, OptionLetter } from '../types';

export function TelegramReviewPage() {
  const [searchParams] = useSearchParams();
  const attemptId = searchParams.get('attemptId') || '';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<{
    attempt: AttemptSummary;
    exam: Exam;
    questions: DetailedQuestionAttempt[];
  } | null>(null);

  useEffect(() => {
    if (!attemptId) {
      setError('No attempt ID provided.');
      setLoading(false);
      return;
    }
    apiRequest<{
      attempt: AttemptSummary;
      exam: Exam;
      questions: DetailedQuestionAttempt[];
    }>(`/api/teacher/attempts/${encodeURIComponent(attemptId)}`)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load review'))
      .finally(() => setLoading(false));
  }, [attemptId]);

  if (loading) {
    return (
      <div className="min-h-dvh bg-[var(--bg-grouped)] px-3 sm:px-5 py-6">
        <div className="max-w-4xl mx-auto">
          <DetailSkeleton label="Loading review" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-dvh bg-[var(--bg-grouped)] p-4">
        <div className="max-w-xl mx-auto pt-8">
          <div className={card + ' p-6 space-y-2.5'}>
            <p className="text-[12.5px] font-semibold text-[var(--label)]">
              Attempt review unavailable
            </p>
            <p className="text-[12.5px] text-[var(--label-2)]">{error}</p>
            <Link
              to="/results"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--accent-text)] hover:underline pt-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Results
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const { attempt, exam, questions } = data;

  return (
    <div className="min-h-dvh bg-[var(--canvas)]">
      <div className="max-w-4xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/results"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--accent-text)] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Results
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-5 flex items-center justify-between gap-3'}>
          <div className="min-w-0">
            <h1 className="font-display text-[18px] sm:text-[20px] font-bold tracking-[-0.025em] text-[var(--ink)] truncate">{exam.title}</h1>
            <p className="text-[12.5px] text-[var(--ink-2)] mt-0.5 tabular-nums">
              {attempt.student_name} · {formatDuration(attempt.time_taken_seconds)}
            </p>
          </div>
          <div className="text-right tabular-nums shrink-0">
            <div className="text-[14px] font-bold tracking-[-0.02em] text-[var(--ink)]">
              {attempt.score}/{attempt.max_score}
            </div>
            <div className="text-[12.5px] font-semibold text-[var(--emerald)]">
              {attempt.percentage}%
            </div>
          </div>
        </div>

        <div className="space-y-3">
          {questions.map((q) => {
            const Icon =
              q.result_status === 'correct'
                ? CheckCircle2
                : q.result_status === 'wrong'
                  ? XCircle
                  : MinusCircle;
            const color =
              q.result_status === 'correct'
                ? 'text-[var(--emerald)]'
                : q.result_status === 'wrong'
                  ? 'text-[var(--crimson)]'
                  : 'text-[var(--ink-3)]';

            return (
              <div key={q.id} className={card + ' p-4 space-y-2.5'}>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-mono font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
                    <Icon className={`w-4 h-4 ${color}`} /> Q{q.order_index}
                  </span>
                  <span className="text-[var(--ink-2)] tabular-nums">
                    Picked: {q.selected_option || 'Skipped'} · Key: {q.correct_option}
                  </span>
                </div>
                {q.question_diagram_url && (
                  <img
                    src={resolveMediaUrl(q.question_diagram_url)}
                    alt={`Q${q.order_index} diagram`}
                    className="max-h-36 object-contain rounded-[10px] border border-[var(--border)] bg-white p-1.5"
                  />
                )}
                <MathText text={q.question_text} className="text-[12.5px] font-medium text-[var(--ink)]" />
                <div className="space-y-1.5">
                  {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                    const optText = q[
                      `option_${L.toLowerCase()}` as
                        | 'option_a'
                        | 'option_b'
                        | 'option_c'
                        | 'option_d'
                    ];
                    const optDiagram = q[
                      `option_${L.toLowerCase()}_diagram_url` as
                        | 'option_a_diagram_url'
                        | 'option_b_diagram_url'
                        | 'option_c_diagram_url'
                        | 'option_d_diagram_url'
                    ];
                    const isCorrect = q.correct_option === L;
                    const isPicked = q.selected_option === L;
                    return (
                      <div
                        key={L}
                        className={`rounded-[9px] border px-3 py-2 text-[12.5px] flex items-start gap-2 ${
                          isCorrect
                            ? 'border-[var(--emerald)]/40 bg-[var(--emerald-tint)] text-[var(--emerald)] font-medium'
                            : isPicked
                              ? 'border-[var(--crimson)]/40 bg-[var(--crimson-tint)] text-[var(--crimson)]'
                              : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink)]'
                        }`}
                      >
                        <span className="font-mono font-semibold w-4 shrink-0 mt-0.5">{L}.</span>
                        <div className="flex-1 min-w-0 space-y-1">
                          <MathText text={optText} inline />
                          {optDiagram && (
                            <img
                              src={resolveMediaUrl(optDiagram)}
                              alt={`Option ${L} diagram`}
                              className="max-h-20 object-contain rounded-[6px] border border-[var(--border)] bg-white p-0.5"
                            />
                          )}
                        </div>
                        {isPicked && (
                          <span className="text-[11.5px] font-semibold shrink-0">Chosen</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                {q.explanation && (
                  <MathText
                    text={q.explanation}
                    className="text-[12px] text-[var(--ink-2)] pt-1"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
