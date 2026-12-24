import React, { useEffect, useState } from 'react';
import { DetailSkeleton } from '../components/ui/Skeletons';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../api';
import { MathText } from '../components/MathText';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { StudentAvatar } from '../components/StudentAvatar';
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

  const [activeQIndex, setActiveQIndex] = useState(1);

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
      .then((res) => {
        setData(res);
        if (res.questions[0]) setActiveQIndex(res.questions[0].order_index ?? 1);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load review'))
      .finally(() => setLoading(false));
  }, [attemptId]);

  useEffect(() => {
    if (!data?.questions.length || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) {
          const idx = Number((visible[0].target as HTMLElement).dataset.qIndex || 1);
          if (Number.isFinite(idx) && idx >= 1) setActiveQIndex(idx);
        }
      },
      { rootMargin: '-96px 0px -65% 0px', threshold: 0.05 }
    );
    data.questions.forEach((q, idx) => {
      const qNum = q.order_index ?? idx + 1;
      const el = document.getElementById(`attempt-q-${qNum}`);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [data]);

  if (loading) {
    return (
      <div className="min-h-dvh bg-[var(--bg-grouped)] px-3.5 sm:px-5 py-6">
        <div className="max-w-4xl mx-auto">
          <DetailSkeleton label="Loading review" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-dvh bg-[var(--bg-grouped)] p-5">
        <div className="max-w-xl mx-auto pt-8">
          <div className={card + ' p-6 space-y-2.5'}>
            <p className="text-[13.5px] font-semibold text-[var(--label)]">
              Attempt review unavailable
            </p>
            <p className="text-[13.5px] text-[var(--label-2)]">{error}</p>
            <Link
              to="/results"
              className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--accent-text)] hover:underline pt-1"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Results
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const { attempt, exam, questions } = data;

  return (
    <div className="min-h-dvh bg-[var(--canvas)]">
      <div className="max-w-4xl mx-auto px-3.5 sm:px-5 py-4 sm:py-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/results"
            className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--accent-text)] hover:underline"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Results
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-5 flex items-center justify-between gap-3'}>
          <StudentAvatar name={attempt.student_name} photoUrl={attempt.student_photo_url} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[13px] font-bold text-white" />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[19px] sm:text-[22px] font-bold tracking-[-0.025em] text-[var(--ink)] truncate">{exam.title}</h1>
            <p className="text-[13.5px] text-[var(--ink-2)] mt-0.5 tabular-nums">
              {attempt.student_name} · {formatDuration(attempt.time_taken_seconds)}
            </p>
          </div>
          <div className="text-right tabular-nums shrink-0">
            <div className="text-[15px] font-bold tracking-[-0.02em] text-[var(--ink)]">
              {attempt.score}/{attempt.max_score}
            </div>
            <div className="text-[13.5px] font-semibold text-[var(--emerald)]">
              {attempt.percentage}%
            </div>
          </div>
        </div>

        {questions.length > 0 && (
          <div className="sticky top-2 z-20 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-[var(--shadow-sm)] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="font-semibold text-[var(--ink)] tabular-nums">
                Viewing Q{activeQIndex} of {questions.length}
              </span>
              <span className="text-[12px] text-[var(--ink-3)]">Jump to question</span>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {questions.map((q, idx) => {
                const qNum = q.order_index ?? idx + 1;
                const isActive = activeQIndex === qNum;
                const statusClass =
                  q.result_status === 'correct'
                    ? 'bg-[var(--emerald-tint)] text-[var(--emerald)] border-[var(--emerald)]/35'
                    : q.result_status === 'wrong'
                      ? 'bg-[var(--crimson-tint)] text-[var(--crimson)] border-[var(--crimson)]/35'
                      : 'bg-[var(--surface-subtle)] text-[var(--ink-2)] border-[var(--border)]';
                return (
                  <button
                    key={q.id}
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    aria-label={`Jump to question ${qNum}`}
                    onClick={() => {
                      setActiveQIndex(qNum);
                      document
                        .getElementById(`attempt-q-${qNum}`)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className={`shrink-0 min-w-[32px] h-8 px-1.5 rounded-[7px] text-[12px] font-semibold tabular-nums border cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                      isActive ? 'bg-[var(--accent-fill)] text-white border-[var(--accent-fill)]' : statusClass
                    }`}
                  >
                    {qNum}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-3">
          {questions.map((q, idx) => {
            const qNum = q.order_index ?? idx + 1;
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
              <div
                key={q.id}
                id={`attempt-q-${qNum}`}
                data-q-index={qNum}
                className={card + ' p-5 space-y-2.5 scroll-mt-24'}
              >
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-mono font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
                    <Icon className={`w-4 h-4 ${color}`} /> Q{qNum}
                  </span>
                  <span className="text-[var(--ink-2)] tabular-nums">
                    Picked: {q.selected_option || 'Skipped'} · Key: {q.correct_option}
                  </span>
                </div>
                {q.question_diagram_url && (
                  <img
                    src={resolveMediaUrl(q.question_diagram_url)}
                    alt={`Q${qNum} diagram`}
                    className="max-h-36 object-contain rounded-[10px] border border-[var(--border)] bg-white p-1.5"
                  />
                )}
                <MathText text={q.question_text} className="text-[13.5px] font-medium text-[var(--ink)]" />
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
                        className={`rounded-[9px] border px-3.5 py-2.5 text-[13.5px] flex items-start gap-2 ${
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
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isCorrect && (
                            <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--emerald-tint)] border border-[var(--emerald)]/30 px-1.5 py-0.5 text-[12px] font-semibold text-[var(--emerald)]">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              Correct
                            </span>
                          )}
                          {isPicked && (
                            <span className="text-[12px] font-semibold shrink-0">Chosen</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {q.explanation && (
                  <MathText
                    text={q.explanation}
                    className="text-[13px] text-[var(--ink-2)] pt-1"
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
