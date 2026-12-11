import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Check,
  Copy,
  Layers,
  Lock,
  Plus,
  Search,
} from 'lucide-react';
import type { EnrolledBatchFeed, ExamMeta, LocalAttemptState } from '../../types';
import { getExamAvailabilityState } from '../../utils/examLogic';

interface ExamsScreenProps {
  exams: ExamMeta[];
  batches: EnrolledBatchFeed[];
  selectedBatchId: string;
  savedAttempts: LocalAttemptState[];
  onSelectBatchId: (batchId: string) => void;
  onOpenJoinBatch: () => void;
  onOpenExam: (publicCode: string) => void;
}

type FilterMode = 'all' | 'live' | 'upcoming' | 'ended';

export function ExamsScreen({
  exams,
  batches,
  selectedBatchId,
  savedAttempts,
  onSelectBatchId,
  onOpenJoinBatch,
  onOpenExam,
}: ExamsScreenProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [query, setQuery] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const scopedExams = useMemo(() => {
    if (!selectedBatchId) return exams;
    const matchBatch = batches.find((b) => b.batch.id === selectedBatchId);
    if (matchBatch) return matchBatch.exams;
    return exams.filter((e) => e.batch_id === selectedBatchId);
  }, [exams, batches, selectedBatchId]);

  const counts = useMemo(() => {
    let live = 0;
    let upcoming = 0;
    let ended = 0;
    for (const ex of scopedExams) {
      const st = getExamAvailabilityState(ex, nowMs).status;
      if (st === 'live') live += 1;
      else if (st === 'upcoming') upcoming += 1;
      else ended += 1;
    }
    return { all: scopedExams.length, live, upcoming, ended };
  }, [scopedExams, nowMs]);

  const filteredExams = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedExams.filter((exam) => {
      const st = getExamAvailabilityState(exam, nowMs).status;
      if (filter !== 'all' && st !== filter) return false;
      if (!q) return true;
      return (
        exam.title.toLowerCase().includes(q) ||
        exam.subject.toLowerCase().includes(q) ||
        exam.public_code.toLowerCase().includes(q)
      );
    });
  }, [scopedExams, filter, query, nowMs]);

  const handleCopyLink = async (publicCode: string) => {
    const url = `${window.location.origin}/exam/${publicCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(publicCode);
      window.setTimeout(() => setCopiedCode(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">All Exams</h1>
          <p className="text-sm text-stone-600 mt-1">
            Live leaderboard exams, upcoming scheduled tests, and past papers open for practice.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenJoinBatch}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Join Batch</span>
        </button>
      </div>

      {/* Batch Switcher (when enrolled in 1+ batches) */}
      {batches.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => onSelectBatchId('')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              selectedBatchId === ''
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>All Batches ({exams.length})</span>
          </button>
          {batches.map((feed) => {
            const active = selectedBatchId === feed.batch.id;
            return (
              <button
                key={feed.batch.id}
                type="button"
                onClick={() => onSelectBatchId(feed.batch.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                <span>{feed.batch.name}</span>
                <span className="font-mono opacity-80">({feed.exams.length})</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Status Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-white border border-stone-200 rounded-xl p-1 overflow-x-auto">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'live', label: `Live (${counts.live})` },
              { id: 'upcoming', label: `Scheduled (${counts.upcoming})` },
              { id: 'ended', label: `Past / Practice (${counts.ended})` },
            ] as { id: FilterMode; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? 'bg-teal-700 text-white'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by title, batch, or code..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-stone-200 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
      </div>

      {/* Exams List */}
      {filteredExams.length === 0 ? (
        <div className="exam-surface rounded-2xl p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-stone-800">
            {scopedExams.length === 0
              ? 'No exams in your feed yet.'
              : 'No exams match your current filter.'}
          </p>
          {scopedExams.length === 0 && (
            <button
              type="button"
              onClick={onOpenJoinBatch}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Enroll in a Batch</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredExams.map((exam) => {
            const avail = getExamAvailabilityState(exam, nowMs);
            const hasSaved = savedAttempts.some(
              (s) => s.examCode.toLowerCase() === exam.public_code.toLowerCase()
            );

            const statusColor =
              avail.status === 'live'
                ? 'text-emerald-700'
                : avail.status === 'upcoming'
                ? 'text-amber-700'
                : avail.canStart
                ? 'text-teal-700'
                : 'text-stone-500';

            return (
              <article
                key={exam.id}
                className="exam-surface rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                    <span className="text-teal-800">{exam.batch_name || exam.subject}</span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span className={`inline-flex items-center gap-1 ${statusColor}`}>
                      {avail.status === 'upcoming' && <CalendarClock className="w-3.5 h-3.5" />}
                      <span>{avail.label}</span>
                    </span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-stone-500">{exam.public_code}</span>
                  </div>

                  <h2 className="text-base sm:text-lg font-bold text-stone-900 leading-snug">
                    {exam.title}
                  </h2>

                  <p className="text-xs font-medium text-stone-600 leading-relaxed">
                    {avail.detail}
                  </p>

                  <div className="text-xs font-medium text-stone-500 tabular-nums">
                    {exam.duration_minutes} mins · {exam.question_count} Questions · Marking +
                    {exam.marks_per_question}/
                    {exam.negative_marks > 0 ? `-${exam.negative_marks}` : '0'} ·{' '}
                    {exam.total_participants} ranked
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyLink(exam.public_code)}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {copiedCode === exam.public_code ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-stone-500" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenExam(exam.public_code)}
                    className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      avail.status === 'upcoming'
                        ? 'border border-amber-300 bg-amber-50 hover:bg-amber-100/80 text-amber-900'
                        : !avail.canStart
                        ? 'border border-stone-200 bg-stone-100 text-stone-600 hover:bg-stone-200/70'
                        : 'bg-teal-700 hover:bg-teal-800 text-white'
                    }`}
                  >
                    {avail.status === 'upcoming' && <Lock className="w-3.5 h-3.5" />}
                    <span>
                      {hasSaved
                        ? 'Resume'
                        : avail.status === 'upcoming'
                        ? 'View Schedule'
                        : avail.startMode === 'practice'
                        ? 'Practice'
                        : avail.canStart
                        ? 'Open Exam'
                        : 'Details'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
