import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, Crop, Edit3, Eye, Image as ImageIcon, X } from 'lucide-react';
import { apiRequest, resolveMediaUrl, uploadMediaBlob } from '../api';
import { DiagramCropper } from '../components/DiagramCropper';
import { MathText } from '../components/MathText';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { ExamReviewSkeleton } from '../components/ui/Skeletons';
import { compressDiagramForUpload } from '../lib/image';
import { toastError, toastSuccess } from '../lib/notify';
import { btnP, btnS, card, inp } from '../styles/ui';
import type { OptionLetter, Question } from '../types';

interface ReviewExam {
  id?: string;
  public_code: string;
  title: string;
  duration_minutes: number;
  positive_marks: number;
  negative_marks: number;
  status: string;
  updated_at?: number;
  question_count: number;
}

type DiagramField =
  | 'question_diagram_url'
  | 'option_a_diagram_url'
  | 'option_b_diagram_url'
  | 'option_c_diagram_url'
  | 'option_d_diagram_url';

export function ExamReviewPage() {
  const { token } = useParams();
  const [exam, setExam] = useState<ReviewExam | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const savingRef = useRef(false);
  const [conflict, setConflict] = useState(false);
  const [activeQIndex, setActiveQIndex] = useState(1);
  const [cropTarget, setCropTarget] = useState<{
    questionId: string;
    field: DiagramField;
    url: string;
    label: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<{
        exam: ReviewExam;
        questions: Question[];
        can_edit: boolean;
      }>(`/api/review/${encodeURIComponent(token || '')}`);
      setExam(data.exam);
      setQuestions(data.questions || []);
      setCanEdit(Boolean(data.can_edit));
      document.title = `${data.exam.title} | PrimeQuiz`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review link not found');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
    return () => {
      document.title = 'PrimeQuiz';
    };
  }, [load]);

  useEffect(() => {
    if (!questions.length || typeof IntersectionObserver === 'undefined') return;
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
    questions.forEach((_, idx) => {
      const el = document.getElementById(`review-q-${idx + 1}`);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [questions]);

  const jumpToQuestion = (qNumber: number) => {
    setActiveQIndex(qNumber);
    const el = document.getElementById(`review-q-${qNumber}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const patchQuestion = (id: string, patch: Partial<Question>) =>
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));

  const uploadDiagramBlob = async (
    questionId: string,
    field: DiagramField,
    blob: Blob,
    filename = 'diagram.webp'
  ) => {
    setUploadingCount((c) => c + 1);
    try {
      const uploaded = await uploadMediaBlob(blob, filename);
      patchQuestion(questionId, { [field]: uploaded.url } as Partial<Question>);
    } finally {
      setUploadingCount((c) => Math.max(0, c - 1));
    }
  };

  const replaceDiagram = async (questionId: string, field: DiagramField, file: File) => {
    try {
      const prepared = await compressDiagramForUpload(file, file.name || 'diagram.webp');
      await uploadDiagramBlob(questionId, field, prepared.blob, prepared.filename);
      toastSuccess('Diagram replaced');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Diagram upload failed');
    }
  };

  const save = async (overrideUpdatedAt?: number) => {
    if (!exam?.id || savingRef.current || uploadingCount > 0) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await apiRequest<{ exam_updated_at?: number }>(
        `/api/teacher/exams/${exam.id}/questions`,
        {
          method: 'PUT',
          body: JSON.stringify({
            questions,
            expected_updated_at: overrideUpdatedAt ?? exam.updated_at,
          }),
        }
      );
      if (typeof res.exam_updated_at === 'number') {
        setExam({ ...exam, updated_at: res.exam_updated_at });
      }
      setConflict(false);
      setEditing(false);
      toastSuccess('Questions saved');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'EXAM_CONFLICT' || code === 'EXAM_QUESTIONS_UPDATED') {
        setConflict(true);
      } else {
        toastError(err instanceof Error ? err.message : 'Failed to save questions');
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const keepMineAndSave = async () => {
    try {
      const data = await apiRequest<{ exam: ReviewExam }>(
        `/api/review/${encodeURIComponent(token || '')}`
      );
      setConflict(false);
      await save(data.exam.updated_at);
    } catch {
      toastError('Could not reload the latest version. Try again.');
    }
  };

  const diagramBlock = (q: Question, field: DiagramField, label: string) => {
    const url = q[field];
    if (!url && !editing) return null;
    return (
      <div className="space-y-1">
        {url ? (
          <div className="relative rounded-[10px] border border-[var(--separator)] bg-white p-1.5 flex items-center justify-center">
            <img
              src={resolveMediaUrl(url)}
              alt={label}
              className="max-h-40 object-contain rounded"
            />
            {editing ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setCropTarget({ questionId: q.id, field, url: resolveMediaUrl(url), label })
                  }
                  disabled={uploadingCount > 0}
                  className="absolute top-1.5 left-1.5 h-9 px-2.5 rounded-full bg-white/95 hover:bg-white border border-black/10 hover:border-black/20 shadow-sm hover:shadow flex items-center gap-1 text-[13px] font-medium text-[var(--ink)] cursor-pointer transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.94] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:bg-[var(--surface)] dark:text-[var(--ink)] dark:border-[var(--border-strong)]"
                >
                  <Crop className="w-3.5 h-3.5" /> Crop
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  onClick={() => patchQuestion(q.id, { [field]: null } as Partial<Question>)}
                  className="absolute top-1.5 right-1.5 w-9 h-9 rounded-full bg-white/95 hover:bg-[var(--crimson-tint)] border border-black/10 hover:border-[var(--crimson)]/35 shadow-sm flex items-center justify-center text-[var(--crimson)] cursor-pointer transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.92] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--crimson)] dark:bg-[var(--surface)] dark:border-[var(--border-strong)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {editing ? (
          <label className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer">
            <ImageIcon className="w-4 h-4" /> {url ? 'Replace diagram' : 'Attach diagram'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void replaceDiagram(q.id, field, f);
                e.target.value = '';
              }}
            />
          </label>
        ) : null}
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-[var(--bg-grouped)]">
      {cropTarget ? (
        <DiagramCropper
          imageUrl={cropTarget.url}
          label={cropTarget.label}
          onCancel={() => setCropTarget(null)}
          onCrop={async (blob) => {
            await uploadDiagramBlob(cropTarget.questionId, cropTarget.field, blob);
          }}
        />
      ) : null}
      <div className="max-w-3xl mx-auto px-3 py-3 sm:py-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-2 font-display font-bold text-[var(--ink)] hover:opacity-85 transition-opacity">
            <img src="/icon.svg" alt="" className="w-8 h-8 rounded-[8px]" /> PrimeQuiz
          </Link>
          <ThemeToggleButton />
        </div>

        {loading ? (
          <ExamReviewSkeleton />
        ) : error || !exam ? (
          <div className={card + ' p-8 text-center space-y-2'}>
            <h1 className="font-display text-[18px] font-bold text-[var(--ink)]">
              Review link not found
            </h1>
            <p className="text-[14px] text-[var(--ink-2)]">
              This link may have been revoked or replaced.
            </p>
          </div>
        ) : (
          <>
            <div className={card + ' p-3.5 sm:p-4 space-y-1.5'}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-[18px] font-bold tracking-[-0.02em] text-[var(--ink)] leading-tight">
                    {exam.title}
                  </h1>
                  <p className="text-[13.5px] text-[var(--ink-2)] tabular-nums">
                    #{exam.public_code} · {exam.question_count} questions · {exam.duration_minutes}{' '}
                    min · Marks +{exam.positive_marks} / -{exam.negative_marks}
                  </p>
                </div>
                {canEdit ? (
                  editing ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={btnS}
                        onClick={() => {
                          setEditing(false);
                          void load();
                        }}
                        disabled={saving}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className={btnP}
                        onClick={() => void save()}
                        disabled={saving || uploadingCount > 0}
                      >
                        {saving || uploadingCount > 0 ? (
                          <span
                            aria-hidden="true"
                            className="w-3.5 h-3.5 rounded-full border-2 border-white/35 border-t-white animate-spin shrink-0"
                          />
                        ) : (
                          <Check className="w-4 h-4" />
                        )}
                        {saving ? 'Saving' : uploadingCount > 0 ? 'Uploading' : 'Save questions'}
                      </button>
                    </div>
                  ) : (
                    <button type="button" className={btnP} onClick={() => setEditing(true)}>
                      <Edit3 className="w-4 h-4" /> Edit questions
                    </button>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-2)]">
                    <Eye className="w-4 h-4" /> View only
                  </span>
                )}
              </div>
            </div>

            {conflict ? (
              <div className={card + ' p-3.5 space-y-2 border !border-[var(--crimson)]/40'}>
                <p className="text-[13.5px] font-medium text-[var(--ink)]">
                  This exam changed elsewhere. Your edits here are preserved.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnP} disabled={saving} onClick={() => void keepMineAndSave()}>
                    Keep mine and save
                  </button>
                  <button
                    type="button"
                    className={btnS}
                    disabled={saving}
                    onClick={() => {
                      setConflict(false);
                      setEditing(false);
                      void load();
                    }}
                  >
                    Reload latest
                  </button>
                  <button type="button" className={btnS} onClick={() => setConflict(false)}>
                    Keep editing
                  </button>
                </div>
              </div>
            ) : null}
            {questions.length > 0 ? (
              <div className="sticky top-2 z-20 rounded-[12px] border border-[var(--separator)] bg-[var(--surface)] px-3 py-2 shadow-[var(--shadow-sm)] space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="font-semibold text-[var(--ink)] tabular-nums">
                    Viewing Q{activeQIndex} of {questions.length}
                  </span>
                  <span className="text-[12px] text-[var(--ink-3)]">Jump to question</span>
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  {questions.map((q, i) => {
                    const num = i + 1;
                    const isActive = activeQIndex === num;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => jumpToQuestion(num)}
                        aria-current={isActive ? 'true' : undefined}
                        aria-label={`Jump to question ${num}`}
                        className={`shrink-0 min-w-[32px] h-8 px-1.5 rounded-[7px] text-[12px] font-semibold tabular-nums cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                          isActive
                            ? 'bg-[var(--accent-fill)] text-white'
                            : 'bg-[var(--surface-subtle)] text-[var(--ink-2)] border border-[var(--border)] hover:border-[var(--accent)]/60'
                        }`}
                      >
                        {num}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {questions.map((q, i) => (
              <div
                key={q.id}
                id={`review-q-${i + 1}`}
                data-q-index={i + 1}
                className={card + ' p-3 sm:p-3.5 space-y-2 scroll-mt-24'}
              >
                <div className="text-[12.5px] font-semibold text-[var(--ink-3)]">Q{i + 1}</div>
                {diagramBlock(q, 'question_diagram_url', `Q${i + 1} diagram`)}
                {editing ? (
                  <textarea
                    className={inp + ' min-h-[40px] leading-5 !py-1.5 text-[14px]'} rows={Math.max(1, Math.ceil(q.question_text.length / 55))}
                    value={q.question_text}
                    onChange={(e) => patchQuestion(q.id, { question_text: e.target.value })}
                  />
                ) : (
                  <MathText text={q.question_text} className="text-[14px] leading-5 text-[var(--ink)]" />
                )}
                <div className="space-y-1">
                  {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                    const field = `option_${L.toLowerCase()}` as
                      | 'option_a'
                      | 'option_b'
                      | 'option_c'
                      | 'option_d';
                    const diagramField = `option_${L.toLowerCase()}_diagram_url` as DiagramField;
                    const isAns = q.correct_option === L;
                    return (
                      <div
                        key={L}
                        className={`rounded-[9px] border px-2.5 py-2 space-y-1 ${
                          isAns
                            ? 'border-[var(--emerald)]/55 bg-[var(--emerald-tint)]'
                            : 'border-[var(--separator)] bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={!editing}
                            aria-label={`Mark option ${L} as correct`}
                            aria-pressed={isAns}
                            onClick={() => patchQuestion(q.id, { correct_option: L })}
                            className={`shrink-0 w-[28px] h-[28px] rounded-full text-[12.5px] font-semibold flex items-center justify-center transition-[background-color,color,transform,box-shadow] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                              isAns
                                ? 'bg-[var(--emerald)] text-white shadow-sm'
                                : 'bg-[var(--surface)] text-[var(--ink-2)] border border-[var(--border)]'
                            } ${editing ? 'cursor-pointer hover:scale-105 active:scale-95' : 'cursor-default'}`}
                          >
                            {L}
                          </button>
                          {editing ? (
                            <input
                              className="flex-1 min-w-0 h-8 bg-transparent border-0 outline-none text-[14px] text-[var(--ink)]"
                              value={q[field]}
                              aria-label={`Question ${i + 1} option ${L}`}
                              onChange={(e) =>
                                patchQuestion(q.id, { [field]: e.target.value } as Partial<Question>)
                              }
                            />
                          ) : (
                            <MathText
                              text={q[field]}
                              className={`text-[14px] flex-1 min-w-0 ${isAns ? 'font-medium text-[var(--emerald)]' : 'text-[var(--ink-2)]'}`}
                            />
                          )}
                          {isAns ? (
                            <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--emerald-tint)] border border-[var(--emerald)]/30 px-1.5 py-0.5 text-[12px] font-semibold text-[var(--emerald)] shrink-0">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              Correct
                            </span>
                          ) : null}
                        </div>
                        {diagramBlock(q, diagramField, `Q${i + 1} option ${L} diagram`)}
                      </div>
                    );
                  })}
                </div>
                {editing ? (
                  <textarea
                    className={inp + ' min-h-[36px] !py-1.5 text-[13px]'} rows={1}
                    value={q.explanation || ''}
                    aria-label={`Question ${i + 1} explanation`}
                    placeholder="Explanation (optional)"
                    onChange={(e) => patchQuestion(q.id, { explanation: e.target.value })}
                  />
                ) : q.explanation ? (
                  <div className="rounded-[9px] bg-[var(--surface-subtle)] border border-[var(--separator)] px-2.5 py-1.5">
                    <MathText text={q.explanation} className="text-[12.5px] leading-4.5 text-[var(--ink-2)]" />
                  </div>
                ) : null}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
