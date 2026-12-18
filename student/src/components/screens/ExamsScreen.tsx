import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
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
import {
  buildExamShareLink,
  getExamAvailabilityState,
  resolveDeliveryChannel,
} from '../../utils/examLogic';

interface ExamsScreenProps {
  exams: ExamMeta[];
  batches: EnrolledBatchFeed[];
  selectedBatchId: string;
  savedAttempts: LocalAttemptState[];
  isActive?: boolean;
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
  isActive = true,
  onSelectBatchId,
  onOpenJoinBatch,
  onOpenExam,
}: ExamsScreenProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [query, setQuery] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [copyFailedCode, setCopyFailedCode] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isActive) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [isActive]);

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
    const batchNameById = new Map(batches.map((b) => [b.batch.id, b.batch.name]));
    const statusRank = { live: 0, upcoming: 1, ended: 2 } as const;
    return scopedExams
      .filter((exam) => {
        const st = getExamAvailabilityState(exam, nowMs).status;
        if (filter !== 'all' && st !== filter) return false;
        if (!q) return true;
        const batchName =
          exam.batch_name || (exam.batch_id ? batchNameById.get(exam.batch_id) : undefined);
        return (
          exam.title.toLowerCase().includes(q) ||
          exam.subject.toLowerCase().includes(q) ||
          exam.public_code.toLowerCase().includes(q) ||
          (batchName?.toLowerCase().includes(q) ?? false)
        );
      })
      .slice()
      .sort((a, b) => {
        const sa = getExamAvailabilityState(a, nowMs).status;
        const sb = getExamAvailabilityState(b, nowMs).status;
        if (statusRank[sa] !== statusRank[sb]) return statusRank[sa] - statusRank[sb];
        // Within a group: soonest-closing live / soonest-opening scheduled
        // first; most recently ended past exams first.
        if (sa === 'live') return (a.ends_at ?? Infinity) - (b.ends_at ?? Infinity);
        if (sa === 'upcoming') return (a.starts_at ?? Infinity) - (b.starts_at ?? Infinity);
        return (b.ends_at ?? 0) - (a.ends_at ?? 0);
      });
  }, [scopedExams, batches, filter, query, nowMs]);

  const handleCopyLink = async (exam: ExamMeta) => {
    const publicCode = exam.public_code;
    // Telegram and Both share the Telegram direct link; website only
    // shares the student site link.
    const url = buildExamShareLink({
      deliveryMode: resolveDeliveryChannel(exam),
      publicCode,
      tgLink: exam.tgLink,
      origin: window.location.origin,
    });
    try {
      await navigator.clipboard.writeText(url);
      setCopyFailedCode(null);
      setCopiedCode(publicCode);
      window.setTimeout(() => setCopiedCode(null), 1800);
    } catch {
      setCopiedCode(null);
      setCopyFailedCode(publicCode);
      window.setTimeout(() => setCopyFailedCode(null), 5000);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-3.5">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-stone-900">All Exams</h1>
        </div>

        <button
          type="button"
          onClick={onOpenJoinBatch}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Join Batch</span>
        </button>
      </div>

      {/* Batch Switcher */}
      {batches.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            aria-pressed={selectedBatchId === ''}
            onClick={() => onSelectBatchId('')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              selectedBatchId === ''
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>All Batches ({exams.length})</span>
          </button>
          {batches.map((feed) => {
            const active = selectedBatchId === feed.batch.id;
            return (
              <button
                key={feed.batch.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectBatchId(feed.batch.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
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

      {/* Compact Status Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="flex items-center gap-0.5 bg-white border border-stone-200 rounded-lg p-0.5 overflow-x-auto">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'live', label: `Live (${counts.live})` },
              { id: 'upcoming', label: `Scheduled (${counts.upcoming})` },
              { id: 'ended', label: `Past (${counts.ended})` },
            ] as { id: FilterMode; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? 'bg-teal-700 text-white'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-xs">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Search exams by title, subject, batch, or code"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, batch, or code..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-200 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
      </div>

      {/* Exams List */}
      {filteredExams.length === 0 ? (
        <div className="exam-surface rounded-xl p-7 text-center space-y-2.5">
          <p className="text-xs font-semibold text-stone-800">
            {scopedExams.length === 0
              ? 'No exams in your feed yet.'
              : 'No exams match your current filter.'}
          </p>
          {scopedExams.length === 0 ? (
            <button
              type="button"
              onClick={onOpenJoinBatch}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Enroll in a Batch</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-700 bg-teal-50 hover:bg-teal-100/70 text-teal-800 text-xs font-semibold cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Clear search &amp; filters</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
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
                className="exam-surface rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-semibold">
                    <span className="text-teal-800">{exam.batch_name || exam.subject}</span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span className={`inline-flex items-center gap-1 ${statusColor}`}>
                      {avail.status === 'upcoming' && <CalendarClock className="w-3 h-3" />}
                      <span>{avail.label}</span>
                    </span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-stone-500">{exam.public_code}</span>
                  </div>

                  <h2 className="text-sm sm:text-[15px] font-bold text-stone-900 leading-snug">
                    {exam.title}
                  </h2>

                  <p className="text-[11px] font-medium text-stone-600 leading-relaxed">
                    {avail.detail}
                  </p>

                  <div className="text-[11px] font-medium text-stone-500 tabular-nums">
                    {exam.duration_minutes} mins · {exam.question_count} Qs · +
                    {exam.marks_per_question}/
                    {exam.negative_marks > 0 ? `-${exam.negative_marks}` : '0'} ·{' '}
                    {exam.total_participants} ranked
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyLink(exam)}
                    aria-label={`Copy link for ${exam.title}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {copiedCode === exam.public_code ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : copyFailedCode === exam.public_code ? (
                      <>
                        <AlertCircle className="w-3 h-3 text-red-600" />
                        <span className="text-red-700">Copy failed</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-stone-500" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenExam(exam.public_code)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      avail.status === 'upcoming'
                        ? 'border border-amber-300 bg-amber-50 hover:bg-amber-100/80 text-amber-900'
                        : !avail.canStart
                        ? 'border border-stone-200 bg-stone-100 text-stone-600 hover:bg-stone-200/70'
                        : 'bg-teal-700 hover:bg-teal-800 text-white'
                    }`}
                  >
                    {avail.status === 'upcoming' && <Lock className="w-3 h-3" />}
                    <span>
                      {hasSaved
                        ? 'Resume'
                        : avail.status === 'upcoming'
                        ? 'Schedule'
                        : avail.startMode === 'practice'
                        ? 'Practice'
                        : avail.canStart
                        ? 'Open'
                        : 'Details'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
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
