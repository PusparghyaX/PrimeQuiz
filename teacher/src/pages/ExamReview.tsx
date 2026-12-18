import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, Crop, Edit3, Eye, Image as ImageIcon, X } from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../api';
import { DiagramCropper } from '../components/DiagramCropper';
import { MathText } from '../components/MathText';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { toastError, toastSuccess } from '../lib/notify';
import { btnP, btnS, card, inp } from '../styles/ui';
import type { OptionLetter, Question } from '../types';

interface ReviewExam {
  id?: string;
  public_code: string;
  title: string;
  description: string;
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

  const patchQuestion = (id: string, patch: Partial<Question>) =>
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));

  const uploadDiagram = async (questionId: string, field: DiagramField, dataUrl: string) => {
    const uploaded = await apiRequest<{ url: string }>('/api/teacher/media/upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    });
    patchQuestion(questionId, { [field]: uploaded.url } as Partial<Question>);
  };

  const replaceDiagram = async (questionId: string, field: DiagramField, file: File) => {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read image'));
        reader.readAsDataURL(file);
      });
      await uploadDiagram(questionId, field, dataUrl);
      toastSuccess('Diagram replaced');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Diagram upload failed');
    }
  };

  const save = async () => {
    if (!exam?.id || saving) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ exam_updated_at?: number }>(
        `/api/teacher/exams/${exam.id}/questions`,
        {
          method: 'PUT',
          body: JSON.stringify({
            questions,
            expected_updated_at: exam.updated_at,
          }),
        }
      );
      if (typeof res.exam_updated_at === 'number') {
        setExam({ ...exam, updated_at: res.exam_updated_at });
      }
      setEditing(false);
      toastSuccess('Questions saved');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      toastError(
        code === 'EXAM_CONFLICT'
          ? 'This exam changed elsewhere. Reload the page and try again.'
          : err instanceof Error
            ? err.message
            : 'Failed to save questions'
      );
    } finally {
      setSaving(false);
    }
  };

  const diagramBlock = (q: Question, field: DiagramField, label: string) => {
    const url = q[field];
    if (!url && !editing) return null;
    return (
      <div className="space-y-1.5">
        {url ? (
          <div className="relative rounded-[10px] border border-[var(--separator)] bg-white p-1.5 flex items-center justify-center">
            <img
              src={resolveMediaUrl(url)}
              alt={label}
              className="max-h-56 object-contain rounded"
            />
            {editing ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setCropTarget({ questionId: q.id, field, url: resolveMediaUrl(url), label })
                  }
                  className="absolute top-1.5 left-1.5 h-9 px-2.5 rounded-full bg-white border border-black/10 flex items-center gap-1 text-[13px] font-medium text-[var(--ink)] cursor-pointer"
                >
                  <Crop className="w-3.5 h-3.5" /> Crop
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  onClick={() => patchQuestion(q.id, { [field]: null } as Partial<Question>)}
                  className="absolute top-1.5 right-1.5 w-9 h-9 rounded-full bg-white border border-black/10 flex items-center justify-center text-[#ff3b30] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {editing ? (
          <label className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer">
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
          onCrop={async (dataUrl) => {
            await uploadDiagram(cropTarget.questionId, cropTarget.field, dataUrl);
            setCropTarget(null);
            toastSuccess('Diagram cropped');
          }}
        />
      ) : null}
      <div className="max-w-3xl mx-auto px-4 py-6 sm:py-10 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-2 font-display font-bold text-[var(--ink)]">
            <img src="/icon.svg" alt="" className="w-8 h-8 rounded-[8px]" /> PrimeQuiz
          </Link>
          <ThemeToggleButton />
        </div>

        {loading ? (
          <div className={card + ' p-8 text-center text-[14px] text-[var(--ink-3)]'}>
            Loading questions
          </div>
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
            <div className={card + ' p-5 sm:p-6 space-y-2'}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-[22px] font-bold tracking-[-0.02em] text-[var(--ink)]">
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
                        disabled={saving}
                      >
                        <Check className="w-4 h-4" /> {saving ? 'Saving' : 'Save questions'}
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
              {exam.description ? (
                <p className="text-[14px] text-[var(--ink-2)]">{exam.description}</p>
              ) : null}
            </div>

            {questions.map((q, i) => (
              <div key={q.id} className={card + ' p-5 space-y-3'}>
                <div className="text-[12.5px] font-semibold text-[var(--ink-3)]">Q{i + 1}</div>
                {diagramBlock(q, 'question_diagram_url', `Q${i + 1} diagram`)}
                {editing ? (
                  <textarea
                    className={inp + ' min-h-[64px] leading-5'}
                    value={q.question_text}
                    onChange={(e) => patchQuestion(q.id, { question_text: e.target.value })}
                  />
                ) : (
                  <MathText text={q.question_text} className="text-[15px] leading-6 text-[var(--ink)]" />
                )}
                <div className="space-y-1.5">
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
                        className={`rounded-[10px] border px-3 py-2 space-y-1.5 ${
                          isAns
                            ? 'border-[#28cd41] bg-[#28cd41]/10'
                            : 'border-[var(--separator)] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={!editing}
                            aria-label={`Mark option ${L} as correct`}
                            onClick={() => patchQuestion(q.id, { correct_option: L })}
                            className={`shrink-0 w-8 h-8 rounded-full text-[13.5px] font-semibold flex items-center justify-center ${
                              isAns
                                ? 'bg-[#28cd41] text-white'
                                : 'bg-[var(--bg-cell)] text-[var(--label-2)]'
                            } ${editing ? 'cursor-pointer' : 'cursor-default'}`}
                          >
                            {L}
                          </button>
                          {editing ? (
                            <input
                              className="flex-1 min-w-0 h-8 bg-transparent border-0 outline-none text-[14px] text-[var(--label)]"
                              value={q[field]}
                              onChange={(e) =>
                                patchQuestion(q.id, { [field]: e.target.value } as Partial<Question>)
                              }
                            />
                          ) : (
                            <MathText
                              text={q[field]}
                              className={`text-[14px] ${isAns ? 'font-medium text-[#1d8338] dark:text-[#30d158]' : 'text-[var(--label-2)]'}`}
                            />
                          )}
                          {isAns ? <Check className="w-4 h-4 shrink-0 text-[#1d8338]" /> : null}
                        </div>
                        {diagramBlock(q, diagramField, `Q${i + 1} option ${L} diagram`)}
                      </div>
                    );
                  })}
                </div>
                {editing ? (
                  <textarea
                    className={inp + ' min-h-[52px]'}
                    value={q.explanation || ''}
                    placeholder="Explanation (optional)"
                    onChange={(e) => patchQuestion(q.id, { explanation: e.target.value })}
                  />
                ) : q.explanation ? (
                  <div className="rounded-[10px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] border border-[var(--separator)] px-3 py-2.5">
                    <MathText text={q.explanation} className="text-[13.5px] text-[var(--label-2)]" />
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
