import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  ChevronRight,
  CircleDot,
  ClipboardCheck,
  Edit3,
  FileText,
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
import { btnP, btnS, card, cardInteractive, inp, labelReq } from '../styles/ui';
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
      icon: <FileText className="w-4 h-4" />,
      tone: 'text-stone-900 dark:text-stone-100',
    },
    {
      label: 'Live',
      value: metrics?.publishedExams ?? 0,
      icon: <CircleDot className="w-4 h-4" />,
      tone: 'text-emerald-700 dark:text-emerald-400',
    },
    {
      label: 'Submissions',
      value: metrics?.totalSubmissions ?? 0,
      icon: <ClipboardCheck className="w-4 h-4" />,
      tone: 'text-stone-900 dark:text-stone-100',
    },
    {
      label: 'Students',
      value: metrics?.totalStudents ?? students.length,
      icon: <Users className="w-4 h-4" />,
      tone: 'text-stone-900 dark:text-stone-100',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 leading-7">Home</h1>
          <p className="text-[13px] text-stone-600 dark:text-stone-400 mt-1">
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
              icon: <Plus className="w-4 h-4 text-teal-700 dark:text-teal-500" />,
              onClick: () => navigate('/exams?new=1'),
            },
            {
              label: 'New batch',
              icon: <Layers className="w-4 h-4 text-teal-700 dark:text-teal-500" />,
              onClick: openNewBatch,
            },
          ]}
        />
      </div>

      <div className="grid grid-cols-4 gap-2 sm:gap-3">
        {stats.map((st) => (
          <div key={st.label} className={`${card} min-w-0 p-3 sm:p-5`}>
            <div className="flex items-center gap-1.5 text-stone-400 dark:text-stone-500">
              <span className="hidden sm:inline-flex shrink-0">{st.icon}</span>
              <span className="text-[11px] sm:text-[13px] font-medium text-stone-600 dark:text-stone-400 truncate">
                {st.label}
              </span>
            </div>
            <div className={`mt-1 sm:mt-2 text-lg sm:text-[22px] font-semibold tabular-nums leading-7 ${st.tone}`}>
              <AnimatedCounter value={st.value} />
            </div>
          </div>
        ))}
      </div>

      {/* Performance & Channel Visualizations */}
      {metrics && metrics.totalSubmissions > 0 && (
        <div className={`${card} p-4 sm:p-5 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-stone-600 dark:text-stone-400" />
              <h2 className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                Performance
              </h2>
            </div>
            <span className="text-[13px] text-stone-600 dark:text-stone-400 tabular-nums">
              {metrics.totalSubmissions} submission{metrics.totalSubmissions === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-4">
            <RadialGauge percentage={metrics.avgPercentage} size={90} label="Average score" />
            <div className="w-full flex-1 space-y-3 min-w-0">
              <ScoreDistributionChart buckets={scoreBuckets} title="Score distribution" />
              <ChannelSplitBar
                telegram={metrics.telegramSubmissions}
                website={metrics.websiteSubmissions}
              />
            </div>
          </div>
        </div>
      )}

      {/* Batches / Classes Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-stone-600 dark:text-stone-400" />
            <h2 className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">Batches</h2>
            <span className="text-[13px] text-stone-600 dark:text-stone-400 tabular-nums">
              {batches.length}
            </span>
          </div>
          {batches.length > 0 && (
            <button type="button" onClick={openNewBatch} className={btnS}>
              <Plus className="w-4 h-4" /> New batch
            </button>
          )}
        </div>

        {batches.length === 0 ? (
          <div className={card + ' p-4 sm:p-5 flex items-center justify-between gap-3'}>
            <div className="text-[13px] text-stone-600 dark:text-stone-400">
              Group exams by class or batch.
            </div>
            <button type="button" onClick={openNewBatch} className={btnS + ' shrink-0'}>
              <Plus className="w-4 h-4" /> New batch
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {batches.map((batch) => {
              const selected = activeBatchId === batch.id;
              return (
                <div
                  key={batch.id}
                  className={`${cardInteractive} p-4 flex items-center justify-between gap-3 ${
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
                      <span className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                        {batch.name}
                      </span>
                      {batch.join_code && (
                        <span className="text-[11px] font-medium text-stone-600 dark:text-stone-400 shrink-0 tabular-nums">
                          #{batch.join_code}
                        </span>
                      )}
                    </div>
                    <div className="text-[13px] text-stone-600 dark:text-stone-400 truncate mt-1 tabular-nums">
                      {batch.exam_count ?? 0} exam{(batch.exam_count ?? 0) === 1 ? '' : 's'}
                      {' · '}
                      {batch.student_count ?? 0} student{(batch.student_count ?? 0) === 1 ? '' : 's'}
                      {batch.description ? ` · ${batch.description}` : ''}
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setManagingBatchId(batch.id)}
                      className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center justify-center gap-1.5 text-[13px] font-medium text-stone-700 dark:text-stone-200 cursor-pointer transition-colors"
                      aria-label={`Manage students and invite for ${batch.name}`}
                    >
                      <Users className="w-4 h-4" />
                      <span>Students</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditBatch(batch)}
                      className="w-9 h-9 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center justify-center text-stone-600 dark:text-stone-400 cursor-pointer transition-colors"
                      aria-label={`Edit ${batch.name}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBatch(batch)}
                      className="w-9 h-9 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-200 dark:hover:border-red-900/60 flex items-center justify-center text-red-600 dark:text-red-400 cursor-pointer transition-colors"
                      aria-label={`Delete ${batch.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Students · by performance */}
      <div className="space-y-3">
        <SectionTitle
          icon={<Trophy className="w-4 h-4" />}
          title="Students by performance"
          sub={
            metrics && metrics.totalSubmissions > 0
              ? `Average ${metrics.avgPercentage}% · ${metrics.telegramSubmissions} Telegram · ${metrics.websiteSubmissions} Website`
              : 'Ranked by average score'
          }
        />

        {students.length === 0 ? (
          <div className={card + ' p-6 sm:p-8 text-center'}>
            <div className="mx-auto w-10 h-10 rounded-lg bg-stone-50 dark:bg-pq-dark-control border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-600 dark:text-stone-400 mb-3">
              <Users className="w-5 h-5" />
            </div>
            <p className="text-[13px] text-stone-600 dark:text-stone-400">
              No attempts yet. Share the exam link.
            </p>
            <button
              type="button"
              onClick={() => navigate('/exams?new=1')}
              className={btnP + ' mt-4'}
            >
              <Plus className="w-4 h-4" /> New exam
            </button>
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
                  className="w-full text-left px-4 sm:px-5 py-3 flex items-center gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors cursor-pointer"
                >
                  <span className="w-6 text-[13px] font-medium text-stone-600 dark:text-stone-400 text-center shrink-0 tabular-nums">
                    {rank}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                      {st.student_name}
                    </div>
                    <div className="text-[13px] text-stone-600 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                      {st.student_type === 'telegram' ? 'Telegram' : 'Website'}
                      {' · '}
                      {st.examsCount} exam{st.examsCount === 1 ? '' : 's'}
                      {st.student_roll ? ` · Roll ${st.student_roll}` : ''}
                      {st.student_username ? ` · @${st.student_username}` : ''}
                    </div>
                  </div>
                  <span className={`text-sm font-semibold tabular-nums shrink-0 ${pctTone}`}>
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
          <form onSubmit={handleSaveBatch} className="space-y-4">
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
                className={inp + ' min-h-[80px]'}
                placeholder="Weekly mock tests and practice sheets"
                value={batchDesc}
                onChange={(e) => setBatchDesc(e.target.value)}
              />
            </div>
            <div className="flex gap-3 pt-1">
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
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-3 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {selectedStudent.avgPct}%
                </div>
                <div className="text-[13px] text-stone-600 dark:text-stone-400 mt-0.5">Average</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-3 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {selectedStudent.examsCount}
                </div>
                <div className="text-[13px] text-stone-600 dark:text-stone-400 mt-0.5">Exams</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-3 text-center">
                <div className="text-sm font-medium text-stone-800 dark:text-stone-200 truncate mt-1">
                  {selectedStudent.student_roll ||
                    (selectedStudent.student_username
                      ? `@${selectedStudent.student_username}`
                      : selectedStudent.student_type)}
                </div>
                <div className="text-[13px] text-stone-600 dark:text-stone-400 mt-0.5">Identifier</div>
              </div>
            </div>

            <div className="rounded-lg border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
              {selectedStudent.attempts.map((a) => (
                <div
                  key={a.id}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                      {a.exam_title}
                    </div>
                    <div className="text-[13px] text-stone-600 dark:text-stone-400 mt-0.5">
                      {formatIST(a.submitted_at)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                      {a.score} / {a.max_score}
                    </div>
                    <div className="text-[13px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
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
