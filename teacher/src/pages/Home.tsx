import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  ChevronRight,
  Edit3,
  Layers,
  Plus,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { apiRequest } from '../api';
import { BatchManageModal } from '../components/BatchManageModal';
import {
  AnimatedCounter,
  ChannelSplitBar,
  RadialGauge,
  ScoreDistributionChart,
} from '../components/ui/Charts';
import { HomeSkeleton, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { PlusMenu } from '../components/ui/MicroInteractions';
import { computeScoreBuckets } from '../lib/analytics';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import { formatIST } from '../lib/time';
import { btnD, btnP, btnS, card, cardInteractive, inp, labelReq } from '../styles/ui';
import type {
  Batch,
  Exam,
  OverviewResponse,
  StudentPerformanceSummary,
} from '../types';

interface HomePageProps {
  overview: OverviewResponse | null;
  loading: boolean;
  batches: Batch[];
  exams: Exam[];
  botUsername: string;
  appShortName: string;
  activeBatchId: string;
  onSelectBatch: (batchId: string) => void;
  onRefresh: () => void;
}

export function HomePage({
  overview,
  loading,
  batches,
  exams,
  botUsername,
  appShortName,
  activeBatchId,
  onSelectBatch,
  onRefresh,
}: HomePageProps) {
  const navigate = useNavigate();
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<Batch | null>(null);
  const [batchName, setBatchName] = useState('');
  const [batchDesc, setBatchDesc] = useState('');
  const [savingBatch, setSavingBatch] = useState(false);

  const [selectedStudent, setSelectedStudent] = useState<StudentPerformanceSummary | null>(null);
  const [managingBatchId, setManagingBatchId] = useState<string | null>(null);
  const managingBatch = useMemo(
    () => (managingBatchId ? batches.find((b) => b.id === managingBatchId) || null : null),
    [managingBatchId, batches]
  );

  const openNewBatch = () => {
    setEditingBatch(null);
    setBatchName('');
    setBatchDesc('');
    setBatchModalOpen(true);
  };

  const openEditBatch = (batch: Batch) => {
    setEditingBatch(batch);
    setBatchName(batch.name);
    setBatchDesc(batch.description || '');
    setBatchModalOpen(true);
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchName.trim()) {
      toastError('Batch name is required');
      return;
    }
    setSavingBatch(true);
    try {
      if (editingBatch) {
        await apiRequest(`/api/teacher/batches/${editingBatch.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: batchName.trim(), description: batchDesc.trim() }),
        });
        toastSuccess('Batch updated');
      } else {
        await apiRequest('/api/teacher/batches', {
          method: 'POST',
          body: JSON.stringify({ name: batchName.trim(), description: batchDesc.trim() }),
        });
        toastSuccess('Batch created');
      }
      setBatchModalOpen(false);
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to save batch');
    } finally {
      setSavingBatch(false);
    }
  };

  const handleDeleteBatch = async (batch: Batch) => {
    const ok = await confirmAsync(
      `Delete batch "${batch.name}"? Exams inside it will be kept and unassigned.`,
      { title: 'Delete batch', confirmText: 'Delete', danger: true }
    );
    if (!ok) return;
    try {
      await apiRequest(`/api/teacher/batches/${batch.id}`, { method: 'DELETE' });
      if (activeBatchId === batch.id) onSelectBatch('');
      toastSuccess('Batch deleted');
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete batch');
    }
  };

  const metrics = overview?.metrics;
  const students = overview?.students || [];

  const scoreBuckets = useMemo(() => {
    const attemptPcts = (overview?.recentAttempts || []).map((a) => a.percentage);
    if (attemptPcts.length > 0) return computeScoreBuckets(attemptPcts);
    return computeScoreBuckets(students.map((s) => s.avgPct));
  }, [overview?.recentAttempts, students]);

  if (loading && !overview) {
    return <HomeSkeleton />;
  }

  const stats = [
    {
      label: 'Exams',
      value: metrics?.totalExams ?? 0,
      tone: 'text-stone-900 dark:text-stone-100',
    },
    {
      label: 'Live',
      value: metrics?.publishedExams ?? 0,
      tone: 'text-emerald-700 dark:text-emerald-400',
    },
    {
      label: 'Submissions',
      value: metrics?.totalSubmissions ?? 0,
      tone: 'text-stone-900 dark:text-stone-100',
    },
    {
      label: 'Students',
      value: metrics?.totalStudents ?? students.length,
      tone: 'text-stone-900 dark:text-stone-100',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Student-style hero card: title + stat strip in one surface */}
      <section className="exam-surface rounded-2xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100 leading-tight">Home</h1>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            {activeBatchId
              ? `Filtered: ${batches.find((b) => b.id === activeBatchId)?.name || 'Batch'}`
              : 'Overview of your exams and student performance'}
          </p>
        </div>
        <PlusMenu
          label="New"
          items={[
            {
              label: 'New exam',
              icon: <Plus className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />,
              onClick: () => navigate('/exams?new=1'),
            },
            {
              label: 'New batch',
              icon: <Layers className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />,
              onClick: openNewBatch,
            },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4 pt-3.5 border-t border-stone-100 dark:border-stone-800">
        {stats.map((st) => (
          <div key={st.label} className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-500 border border-teal-100 dark:border-teal-900/60 hidden sm:flex items-center justify-center shrink-0">
              <BarChart3 className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">{st.label}</div>
              <div className={`text-base font-extrabold font-mono tabular-nums leading-tight ${st.tone}`}>
                <AnimatedCounter value={st.value} />
              </div>
            </div>
          </div>
        ))}
      </div>
      </section>

      {/* Performance & Channel Visualizations */}
      {metrics && metrics.totalSubmissions > 0 && (
        <div className={`${card} p-3.5 space-y-3`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />
              <h2 className="font-bold text-sm text-stone-900 dark:text-stone-100">
                Performance
              </h2>
            </div>
            <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
              {metrics.totalSubmissions} submission{metrics.totalSubmissions === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-4">
            <RadialGauge percentage={metrics.avgPercentage} size={90} label="Avg score" />
            <div className="w-full flex-1 space-y-3 min-w-0">
              <ScoreDistributionChart buckets={scoreBuckets} title="Recent score bands" />
              <ChannelSplitBar
                telegram={metrics.telegramSubmissions}
                website={metrics.websiteSubmissions}
              />
            </div>
          </div>
        </div>
      )}

      {/* Batches / Classes Section */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />
            <h2 className="font-bold text-sm text-stone-900 dark:text-stone-100">Batches</h2>
            <span className="text-[11px] font-mono text-stone-500 dark:text-stone-400 tabular-nums">
              ({batches.length})
            </span>
          </div>
          <button
            type="button"
            onClick={openNewBatch}
            className={btnS + ' !py-1.5 !px-2.5 text-[11px]'}
          >
            <Plus className="w-3 h-3" /> New batch
          </button>
        </div>

        {batches.length === 0 ? (
          <div className={card + ' p-3.5 flex items-center justify-between gap-3'}>
            <div className="text-xs text-stone-500 dark:text-stone-400">
              Group exams by class or batch.
            </div>
            <button
              type="button"
              onClick={openNewBatch}
              className={btnS + ' !py-1.5 !px-3 text-[11px] shrink-0'}
            >
              Create
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {batches.map((batch) => {
              const selected = activeBatchId === batch.id;
              return (
                <div
                  key={batch.id}
                  className={`${cardInteractive} p-3 flex items-center justify-between gap-2 ${
                    selected
                      ? 'border-teal-700 dark:border-teal-600 bg-teal-50/40 dark:bg-teal-950/25'
                      : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectBatch(selected ? '' : batch.id)}
                    aria-pressed={selected}
                    className="min-w-0 flex-1 text-left cursor-pointer rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {batch.name}
                      </span>
                      {batch.join_code && (
                        <span className="font-mono text-[10px] font-semibold text-stone-500 dark:text-stone-400 shrink-0">
                          #{batch.join_code}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                      {batch.exam_count ?? 0} exam{(batch.exam_count ?? 0) === 1 ? '' : 's'}
                      {' · '}
                      {batch.student_count ?? 0} student{(batch.student_count ?? 0) === 1 ? '' : 's'}
                      {batch.description ? ` · ${batch.description}` : ''}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setManagingBatchId(batch.id)}
                      className="h-7 px-2 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-teal-50 dark:hover:bg-teal-950/40 hover:border-teal-200 dark:hover:border-teal-900 flex items-center justify-center gap-1 text-[11px] font-semibold text-teal-800 dark:text-teal-500 cursor-pointer"
                      aria-label={`Manage students and invite for ${batch.name}`}
                    >
                      <Users className="w-3 h-3" />
                      <span>Students</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditBatch(batch)}
                      className="w-7 h-7 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center justify-center text-stone-500 dark:text-stone-400 cursor-pointer"
                      aria-label={`Edit ${batch.name}`}
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBatch(batch)}
                      className="w-7 h-7 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-200 dark:hover:border-red-900/60 flex items-center justify-center text-red-600 dark:text-red-400 cursor-pointer"
                      aria-label={`Delete ${batch.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Students · by performance */}
      <div className="space-y-2">
        <SectionTitle
          icon={<Trophy className="w-3.5 h-3.5" />}
          title="Students by performance"
          sub={
            metrics && metrics.totalSubmissions > 0
              ? `Avg ${metrics.avgPercentage}% · ${metrics.telegramSubmissions} TG · ${metrics.websiteSubmissions} Web`
              : 'Ranked by average score'
          }
        />

        {students.length === 0 ? (
          <div className={card + ' p-6 text-center text-xs text-stone-500 dark:text-stone-400'}>
            <div className="mx-auto w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-100 dark:border-teal-900/60 flex items-center justify-center text-teal-700 dark:text-teal-500 mb-2">
              <Users className="w-4 h-4" />
            </div>
            No attempts yet. Share the exam link.
          </div>
        ) : (
          <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800 overflow-hidden'}>
            {students.map((st, idx) => {
              const rank = idx + 1;
              const pctTone =
                st.avgPct >= 75
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : st.avgPct >= 45
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-red-600 dark:text-red-400';

              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setSelectedStudent(st)}
                  className="w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors cursor-pointer"
                >
                  <span className="w-6 text-xs font-mono font-semibold text-stone-500 dark:text-stone-400 text-center shrink-0 tabular-nums">
                    {rank}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {st.student_name}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                      {st.student_type === 'telegram' ? 'Telegram' : 'Website'}
                      {' · '}
                      {st.examsCount} exam{st.examsCount === 1 ? '' : 's'}
                      {st.student_roll ? ` · Roll ${st.student_roll}` : ''}
                      {st.student_username ? ` · @${st.student_username}` : ''}
                    </div>
                  </div>
                  <span className={`text-xs font-mono font-bold tabular-nums shrink-0 ${pctTone}`}>
                    {st.avgPct}%
                  </span>
                  <ChevronRight className="w-4 h-4 text-stone-300 dark:text-stone-600 shrink-0" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Batch Sheet */}
      {batchModalOpen && (
        <Sheet
          title={editingBatch ? 'Edit batch' : 'New batch'}
          popup
          subtitle="Group exams by class"
          icon={<Layers className="w-4 h-4" />}
          onClose={() => setBatchModalOpen(false)}
        >
          <form onSubmit={handleSaveBatch} className="space-y-3">
            <div>
              <label className={labelReq}>
                Batch name <span className="text-red-500">*</span>
              </label>
              <input
                className={inp}
                required
                placeholder="e.g. Class 12 Physics — JEE Batch"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
              />
            </div>
            <div>
              <label className={labelReq}>Description (optional)</label>
              <textarea
                className={inp + ' min-h-[72px]'}
                placeholder="Weekly mock tests and practice sheets"
                value={batchDesc}
                onChange={(e) => setBatchDesc(e.target.value)}
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                className={btnS + ' flex-1'}
                onClick={() => setBatchModalOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" disabled={savingBatch} className={btnP + ' flex-1'}>
                {savingBatch ? 'Saving…' : editingBatch ? 'Save changes' : 'Create batch'}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {/* Student Profile & Attempt History Sheet */}
      {selectedStudent && (
        <Sheet
          title={selectedStudent.student_name}
          subtitle={`${selectedStudent.examsCount} exam${selectedStudent.examsCount === 1 ? '' : 's'} · Avg ${selectedStudent.avgPct}%`}
          icon={<Users className="w-4 h-4" />}
          onClose={() => setSelectedStudent(null)}
        >
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-2.5 text-center">
                <div className="text-base font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                  {selectedStudent.avgPct}%
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400">Average</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-2.5 text-center">
                <div className="text-base font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                  {selectedStudent.examsCount}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400">Exams</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-2.5 text-center">
                <div className="text-xs font-semibold text-stone-800 dark:text-stone-200 truncate mt-1">
                  {selectedStudent.student_roll ||
                    (selectedStudent.student_username
                      ? `@${selectedStudent.student_username}`
                      : selectedStudent.student_type)}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">Identifier</div>
              </div>
            </div>

            <div className="rounded-lg border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
              {selectedStudent.attempts.map((a) => (
                <div
                  key={a.id}
                  className="p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {a.exam_title}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                      {formatIST(a.submitted_at)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                      {a.score} / {a.max_score}
                    </div>
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {a.percentage}%
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              className={btnS + ' w-full justify-center'}
              onClick={() => {
                setSelectedStudent(null);
                navigate('/results');
              }}
            >
              Open results
            </button>
          </div>
        </Sheet>
      )}
      {/* Batch Students, Join Code & Student Feed Sheet */}
      {managingBatch && (
        <BatchManageModal
          batch={managingBatch}
          exams={exams}
          botUsername={botUsername}
          appShortName={appShortName}
          onClose={() => setManagingBatchId(null)}
          onChanged={onRefresh}
        />
      )}
    </div>
  );
}
