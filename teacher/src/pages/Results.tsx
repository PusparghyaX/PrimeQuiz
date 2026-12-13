import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AttemptBreakdownSkeleton,
  ResultsDetailSkeleton,
  ResultsListSkeleton,
} from '../components/ui/Skeletons';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  MinusCircle,
  Search,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import { apiRequest, resolveMediaUrl } from '../api';
import { MathText } from '../components/MathText';
import { AnimatedCheckIcon } from '../components/ui/AnimatedIcons';
import {
  AccuracyBar,
  AnimatedCounter,
  RadialGauge,
  ScoreDistributionChart,
} from '../components/ui/Charts';
import { Badge, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { computePassRate, computeScoreBuckets } from '../lib/analytics';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import { formatDuration } from '../lib/time';
import { btnD, btnS, card, inp } from '../styles/ui';
import type {
  AttemptSummary,
  DetailedQuestionAttempt,
  Exam,
  ExamAnalyticsResponse,
  OptionLetter,
} from '../types';

interface ResultsPageProps {
  exams: Exam[];
  loading?: boolean;
  activeBatchId: string;
  onRefresh: () => void;
}

export function ResultsPage({
  exams,
  loading: examsLoading = false,
  activeBatchId,
  onRefresh,
}: ResultsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedExamId, setSelectedExamId] = useState<string>(
    () => searchParams.get('examId') || ''
  );
  const [examSearch, setExamSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | 'telegram' | 'website'>('all');
  const [modeFilter, setModeFilter] = useState<'ranked' | 'practice' | 'all'>('ranked');
  const [results, setResults] = useState<AttemptSummary[]>([]);
  const [analytics, setAnalytics] = useState<ExamAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailAttempt, setDetailAttempt] = useState<AttemptSummary | null>(null);
  const [detailQuestions, setDetailQuestions] = useState<DetailedQuestionAttempt[]>([]);
  const [copiedBoard, setCopiedBoard] = useState(false);

  const visibleExams = useMemo(() => {
    const q = examSearch.trim().toLowerCase();
    return exams.filter((e) => {
      if (activeBatchId && e.batch_id !== activeBatchId) return false;
      if (q && !e.title.toLowerCase().includes(q) && !e.public_code.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [exams, activeBatchId, examSearch]);

  // Respect the active batch filter even for deep-linked examIds.
  const selectedExam = useMemo(
    () => visibleExams.find((e) => e.id === selectedExamId) || null,
    [visibleExams, selectedExamId]
  );

  useEffect(() => {
    const paramId = searchParams.get('examId') || '';
    if (paramId) setSelectedExamId(paramId);
  }, [searchParams]);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadExamResults = async (examId: string) => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    if (!examId) {
      setResults([]);
      setAnalytics(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    // Clear previous exam's data so stale analytics never show under a new exam.
    setResults([]);
    setAnalytics(null);
    setLoading(true);
    try {
      const [resData, anaData] = await Promise.all([
        apiRequest<{ results: AttemptSummary[] }>(
          `/api/teacher/results?examId=${encodeURIComponent(examId)}`,
          { signal: controller.signal }
        ),
        apiRequest<ExamAnalyticsResponse>(
          `/api/teacher/exams/${encodeURIComponent(examId)}/analytics`,
          { signal: controller.signal }
        ),
      ]);
      if (seq !== loadSeqRef.current) return;
      setResults(resData.results || []);
      setAnalytics(anaData);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      toastError(err instanceof Error ? err.message : 'Failed to load results');
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedExamId) {
      void loadExamResults(selectedExamId);
    }
  }, [selectedExamId]);

  const rankedCount = useMemo(
    () => results.filter((r) => r.attempt_mode !== 'practice').length,
    [results]
  );
  const practiceCount = useMemo(
    () => results.filter((r) => r.attempt_mode === 'practice').length,
    [results]
  );

  const filteredResults = useMemo(
    () =>
      results.filter((r) => {
        if (channelFilter !== 'all' && r.student_type !== channelFilter) return false;
        const isPractice = r.attempt_mode === 'practice';
        if (modeFilter === 'ranked' && isPractice) return false;
        if (modeFilter === 'practice' && !isPractice) return false;
        return true;
      }),
    [results, channelFilter, modeFilter]
  );

  const visualStats = useMemo(() => {
    const pcts = filteredResults.map((r) => r.percentage);
    const avgPct =
      pcts.length > 0 ? Math.round(pcts.reduce((sum, p) => sum + p, 0) / pcts.length) : 0;
    const passRate = computePassRate(pcts, 40);
    const buckets = computeScoreBuckets(pcts);
    const highestPct = pcts.length > 0 ? Math.max(...pcts) : 0;
    return { avgPct, passRate, buckets, highestPct };
  }, [filteredResults]);

  const detailSeqRef = useRef(0);

  const openAttemptDetail = async (attempt: AttemptSummary) => {
    const seq = ++detailSeqRef.current;
    setDetailAttempt(attempt);
    setDetailQuestions([]);
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const data = await apiRequest<{
        attempt: AttemptSummary;
        questions: DetailedQuestionAttempt[];
      }>(`/api/teacher/attempts/${attempt.id}`);
      if (seq !== detailSeqRef.current) return;
      setDetailAttempt({ ...attempt, ...data.attempt });
      setDetailQuestions(data.questions || []);
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      toastError(err instanceof Error ? err.message : 'Failed to load attempt details');
    } finally {
      if (seq === detailSeqRef.current) setDetailLoading(false);
    }
  };

  const deleteAttempt = async (attempt: AttemptSummary) => {
    const ok = await confirmAsync(
      `Remove ${attempt.student_name}'s attempt so they can retake this exam?`,
      { title: 'Remove attempt', confirmText: 'Remove', danger: true }
    );
    if (!ok) return;
    try {
      await apiRequest(`/api/teacher/attempts/${attempt.id}`, { method: 'DELETE' });
      toastSuccess('Attempt removed');
      setDetailOpen(false);
      await loadExamResults(selectedExamId);
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete attempt');
    }
  };

  const copyLeaderboardText = async () => {
    const boardRows = filteredResults.filter((r) => r.attempt_mode !== 'practice');
    const source = boardRows.length > 0 ? boardRows : filteredResults;
    if (!selectedExam || source.length === 0) return;
    const lines = [
      `${selectedExam.title} — ${modeFilter === 'practice' ? 'Practice Attempts' : 'Leaderboard'}`,
      ...source.map((r, i) =>
        r.attempt_mode === 'practice'
          ? `• ${r.student_name}${r.student_roll ? ` (${r.student_roll})` : ''} [Practice] — ${r.score}/${r.max_score} (${r.percentage}%)`
          : `${i + 1}. ${r.student_name}${r.student_roll ? ` (${r.student_roll})` : ''} — ${r.score}/${r.max_score} (${r.percentage}%)`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedBoard(true);
      setTimeout(() => setCopiedBoard(false), 1800);
      toastSuccess('Results text copied');
    } catch {
      toastError('Could not copy text');
    }
  };

  // Export exactly the rows on screen (channel + mode filters applied),
  // generated client-side from the already-loaded results.
  const exportCsv = () => {
    if (!selectedExam || filteredResults.length === 0) return;
    const escapeCell = (value: string | number) => {
      let text = String(value ?? '');
      // Neutralize spreadsheet formula injection.
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const header = [
      'Rank',
      'Mode',
      'Student Name',
      'Roll Number',
      'Channel',
      'Telegram Handle',
      'Exam Title',
      'Exam Code',
      'Score',
      'Max Score',
      'Percentage',
      'Correct',
      'Wrong',
      'Skipped',
      'Time (sec)',
      'Status',
      'Submitted At',
    ];
    const lines = [header.map(escapeCell).join(',')];
    filteredResults.forEach((r, i) => {
      const isPractice = r.attempt_mode === 'practice';
      lines.push(
        [
          isPractice ? '' : (r.rank ?? i + 1),
          isPractice ? 'Practice' : 'Ranked',
          r.student_name,
          r.student_roll || '',
          r.student_type,
          r.student_username ? `@${r.student_username}` : '',
          selectedExam.title,
          selectedExam.public_code,
          r.score,
          r.max_score,
          `${r.percentage}%`,
          r.correct_count,
          r.wrong_count,
          r.skipped_count,
          r.time_taken_seconds,
          r.status,
          r.submitted_at ? new Date(r.submitted_at).toISOString() : '',
        ]
          .map(escapeCell)
          .join(',')
      );
    });
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedExam.public_code}-results.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toastSuccess('CSV exported');
  };

  // VIEW 1: Exam List Drill-Down
  if (!selectedExam) {
    if (examsLoading && exams.length === 0) {
      return <ResultsListSkeleton />;
    }
    return (
      <div className="space-y-3.5">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-stone-900 dark:text-stone-100">
            Results
          </h1>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            Select an exam to view ranked scores, question breakdown &amp; CSV export
          </p>
        </div>

        {exams.length > 0 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={examSearch}
              onChange={(e) => setExamSearch(e.target.value)}
              placeholder="Search exam title or code…"
              className={inp + ' pl-9'}
            />
          </div>
        )}

        {visibleExams.length === 0 ? (
          <div className={card + ' p-6 text-center text-xs text-stone-500 dark:text-stone-400'}>
            <div className="mx-auto w-9 h-9 rounded-lg bg-stone-100 dark:bg-stone-800 flex items-center justify-center text-stone-500 dark:text-stone-400 mb-2">
              <Trophy className="w-4 h-4" />
            </div>
            {exams.length === 0
              ? 'No exams available yet. Create an exam first to view student results.'
              : 'No exams match your filter.'}
          </div>
        ) : (
          <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800 overflow-hidden'}>
            {visibleExams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => {
                  setSelectedExamId(exam.id);
                  setSearchParams({ examId: exam.id }, { replace: true });
                }}
                className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[13px] text-stone-900 dark:text-stone-100 truncate">
                    {exam.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
                    <Badge s={exam.status} />
                    <span aria-hidden="true">·</span>
                    <span>{exam.attempt_count ?? 0} submissions</span>
                    <span aria-hidden="true">·</span>
                    <span>{exam.delivery_mode === 'telegram' ? 'Telegram' : 'Website'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">#{exam.public_code}</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-300 dark:text-stone-600 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // VIEW 2: Selected Exam Ranked Student Results + Analytics
  return (
    <div className="space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              setSelectedExamId('');
              setSearchParams({}, { replace: true });
            }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-500 hover:underline mb-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All exams
          </button>
          <h1 className="text-base font-bold tracking-tight text-stone-900 dark:text-stone-100 truncate">
            {selectedExam.title}
          </h1>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
            {filteredResults.length} attempt{filteredResults.length === 1 ? '' : 's'}
            {analytics && analytics.summary.totalSubmissions > 0
              ? ` · Avg ${analytics.summary.avgScore} · Top ${analytics.summary.highestScore}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={filteredResults.length === 0}
            onClick={() => void copyLeaderboardText()}
            className={btnS + ' !py-1.5 !px-2.5 text-[11px]'}
          >
            {copiedBoard ? (
              <AnimatedCheckIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedBoard ? 'Copied' : 'Copy text'}
          </button>
          <button
            type="button"
            disabled={filteredResults.length === 0}
            onClick={exportCsv}
            className={btnS + ' !py-1.5 !px-2.5 text-[11px]'}
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>

      {loading ? (
        <ResultsDetailSkeleton />
      ) : (
        <>
          {/* Exam Analytics Visual Summary */}
          {filteredResults.length > 0 && (
            <div className={`${card} p-4`}>
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <RadialGauge percentage={visualStats.avgPct} size={90} label="Avg score" />
                <ScoreDistributionChart
                  buckets={visualStats.buckets}
                  title="Score distribution"
                />
                <div className="grid grid-cols-2 sm:grid-cols-1 gap-2 w-full sm:w-28 shrink-0">
                  <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50 dark:bg-[#101318] px-3 py-2 text-center">
                    <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                      <AnimatedCounter value={visualStats.passRate} suffix="%" />
                    </div>
                    <div className="text-[10px] text-stone-500 dark:text-stone-400">Pass (&ge;40%)</div>
                  </div>
                  <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50 dark:bg-[#101318] px-3 py-2 text-center">
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100">
                      <AnimatedCounter value={visualStats.highestPct} suffix="%" />
                    </div>
                    <div className="text-[10px] text-stone-500 dark:text-stone-400">Top score</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Mode Filter: Leaderboard vs Practice vs All */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex gap-1 bg-stone-100 dark:bg-[#14171D] border border-stone-200/80 dark:border-stone-800 p-1 rounded-xl">
              {(
                [
                  { id: 'ranked', label: `Leaderboard (${rankedCount})` },
                  { id: 'practice', label: `Practice (${practiceCount})` },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((m) => {
                const active = modeFilter === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModeFilter(m.id)}
                    className={`relative flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'text-stone-900 dark:text-stone-100'
                        : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="resultsModePill"
                        transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-[#1E232D] shadow-xs border border-stone-200/70 dark:border-stone-700/70"
                      />
                    )}
                    <span className="relative z-10">{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Channel Filter with Spring Indicator */}
            <div className="flex gap-1 bg-stone-100 dark:bg-[#14171D] border border-stone-200/80 dark:border-stone-800 p-1 rounded-xl">
              {(['all', 'telegram', 'website'] as const).map((ch) => {
                const active = channelFilter === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChannelFilter(ch)}
                    className={`relative flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'text-stone-900 dark:text-stone-100'
                        : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="resultsChannelPill"
                        transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-[#1E232D] shadow-xs border border-stone-200/70 dark:border-stone-700/70"
                      />
                    )}
                    <span className="relative z-10">
                      {ch === 'all' ? 'All' : ch === 'telegram' ? 'Telegram' : 'Website'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ranked / Practice Attempts List */}
          {filteredResults.length === 0 ? (
            <div className={card + ' p-6 text-center text-xs text-stone-500 dark:text-stone-400'}>
              {modeFilter === 'practice'
                ? 'No practice attempts for this exam yet.'
                : 'No student submissions for this exam yet.'}
            </div>
          ) : (
        <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800 overflow-hidden'}>
          {filteredResults.map((r, idx) => {
            const isPractice = r.attempt_mode === 'practice';
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => void openAttemptDetail(r)}
                className="w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors cursor-pointer"
              >
                <span className="w-6 text-xs font-mono font-semibold text-stone-400 dark:text-stone-500 text-center shrink-0 tabular-nums">
                  {isPractice ? '—' : (r.rank ?? idx + 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {r.student_name}
                    </span>
                    {isPractice && (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                        · Practice
                      </span>
                    )}
                    {Boolean(r.auto_submitted) && (
                      <span className="text-[10px] font-medium text-stone-400 dark:text-stone-500 shrink-0">
                        · Auto-submitted
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                    {r.student_type === 'telegram' ? 'Telegram' : 'Website'}
                    {r.student_roll ? ` · Roll ${r.student_roll}` : ''}
                    {` · ${r.correct_count} right · ${r.wrong_count} wrong · ${r.skipped_count} skip · ${formatDuration(r.time_taken_seconds)}`}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                    {r.score}/{r.max_score}
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {r.percentage}%
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-300 dark:text-stone-600 shrink-0" />
              </button>
            );
          })}
        </div>
          )}
        </>
      )}

      {/* Question Accuracy Breakdown */}
      {analytics &&
        Array.isArray(analytics.questionStats) &&
        analytics.questionStats.length > 0 &&
        (analytics.summary?.totalSubmissions ?? 0) > 0 && (
        <div className="space-y-2 pt-1">
          <SectionTitle title="Question accuracy" sub={`${analytics.questionStats.length} questions`} />
          <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800'}>
            {analytics.questionStats.map((qs, idx) => {
              const correctCount = qs.optionCounts[qs.correctOption] ?? 0;
              const skippedCount = qs.optionCounts.skipped ?? 0;
              const totalAnswers =
                (qs.optionCounts.A ?? 0) +
                (qs.optionCounts.B ?? 0) +
                (qs.optionCounts.C ?? 0) +
                (qs.optionCounts.D ?? 0);
              const wrongCount = Math.max(0, totalAnswers - correctCount);

              return (
                <div key={qs.questionId} className="px-3.5 py-2.5 flex items-center gap-3">
                  <span className="text-xs font-mono font-semibold text-stone-400 dark:text-stone-500 w-7 shrink-0">
                    Q{qs.orderIndex}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs text-stone-800 dark:text-stone-200 truncate">
                        <MathText text={qs.questionText} inline />
                      </div>
                      <span className="text-[10px] font-mono text-stone-400 dark:text-stone-500 shrink-0 tabular-nums hidden sm:inline">
                        {correctCount}✓ · {wrongCount}✕ · {skippedCount}–
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <AccuracyBar percentage={qs.accuracyPct} delay={Math.min(idx * 0.03, 0.3)} />
                    </div>
                  </div>
                  <span
                    className={`text-xs font-mono font-semibold tabular-nums shrink-0 w-10 text-right ${
                      qs.accuracyPct >= 70
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : qs.accuracyPct >= 40
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {qs.accuracyPct}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Attempt Detail Sheet */}
      {detailOpen && detailAttempt && (
        <Sheet
          title={detailAttempt.student_name}
          subtitle={`${selectedExam.title}${detailAttempt.student_roll ? ` · Roll ${detailAttempt.student_roll}` : ''}`}
          icon={<Trophy className="w-4 h-4" />}
          onClose={() => setDetailOpen(false)}
          footer={
            <button
              type="button"
              onClick={() => void deleteAttempt(detailAttempt)}
              className={btnD + ' w-full justify-center'}
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove attempt
            </button>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#101318] p-2.5 text-center">
                <div className="text-base font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                  {detailAttempt.score}/{detailAttempt.max_score}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400">Score</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#101318] p-2.5 text-center">
                <div className="text-base font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {detailAttempt.percentage}%
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400">Percent</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#101318] p-2.5 text-center">
                <div className="text-base font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                  {formatDuration(detailAttempt.time_taken_seconds)}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400">Time</div>
              </div>
            </div>

            {detailLoading ? (
              <AttemptBreakdownSkeleton />
            ) : (
              <div className="space-y-2">
                {detailQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="rounded-lg border border-stone-200 dark:border-stone-800 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-stone-500 dark:text-stone-400">
                        Q{idx + 1}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${
                          q.result_status === 'correct'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : q.result_status === 'wrong'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-stone-500 dark:text-stone-400'
                        }`}
                      >
                        {q.result_status === 'correct' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : q.result_status === 'wrong' ? (
                          <XCircle className="w-3.5 h-3.5" />
                        ) : (
                          <MinusCircle className="w-3.5 h-3.5" />
                        )}
                        {q.marks_awarded > 0 ? `+${q.marks_awarded}` : q.marks_awarded}
                      </span>
                    </div>

                    {q.question_diagram_url && (
                      <img
                        src={resolveMediaUrl(q.question_diagram_url)}
                        alt={`Q${idx + 1} diagram`}
                        className="max-h-32 object-contain rounded-md border border-stone-200 dark:border-stone-700 bg-white p-1"
                      />
                    )}

                    <MathText
                      text={q.question_text}
                      className="text-xs font-medium text-stone-900 dark:text-stone-100"
                    />

                    <div className="space-y-1">
                      {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                        const text = q[
                          `option_${L.toLowerCase()}` as
                            | 'option_a'
                            | 'option_b'
                            | 'option_c'
                            | 'option_d'
                        ];
                        const isCorrect = q.correct_option === L;
                        const isPicked = q.selected_option === L;
                        return (
                          <div
                            key={L}
                            className={`rounded-md border px-2.5 py-1.5 text-xs flex items-center gap-2 ${
                              isCorrect
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 font-semibold'
                                : isPicked
                                  ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                                  : 'border-stone-200/80 dark:border-stone-800 bg-stone-50/50 dark:bg-[#101318] text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            <span className="font-mono font-bold w-4 shrink-0">{L}.</span>
                            <MathText text={text} inline className="flex-1" />
                            {isPicked && (
                              <span className="text-[10px] font-semibold shrink-0">Chosen</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
