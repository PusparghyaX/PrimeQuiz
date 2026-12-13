import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Calendar,
  Check,
  Clock,
  Edit3,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Plus,
  Search,
  Send,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../api';
import { DiagramWorkbench } from '../components/DiagramWorkbench';
import { MathText } from '../components/MathText';
import { ShareExamModal } from '../components/ShareExamModal';
import { AnimatedScanIcon } from '../components/ui/AnimatedIcons';
import { CustomSelect } from '../components/ui/CustomSelect';
import { ActionOverlay, Badge } from '../components/ui/Primitives';
import { SchedulePicker } from '../components/ui/SchedulePicker';
import { Sheet } from '../components/ui/Sheet';
import { ListRowsSkeleton } from '../components/ui/Skeletons';
import { MAX_OCR_FILE_BYTES, prepareImageForOcr } from '../lib/image';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import {
  formatRelativeCountdown,
  formatScheduleCompact,
  getDefaultScheduleStart,
  resolveEffectiveEndTime,
  resolveEffectiveStatus,
} from '../lib/schedule';
import {
  buildExamShareMessage,
  buildExamShareUrl,
  getStudentAppOrigin,
  triggerNativeShare,
} from '../lib/share';
import {
  btnD,
  btnP,
  btnS,
  card,
  cardInteractive,
  inp,
  labelReq,
} from '../styles/ui';
import type {
  Batch,
  DeliveryMode,
  Exam,
  ExamStatus,
  OptionLetter,
  ParsedOcrQuestion,
  Question,
} from '../types';

interface ExamsPageProps {
  exams: Exam[];
  batches: Batch[];
  activeBatchId: string;
  botUsername: string;
  appShortName: string;
  loading?: boolean;
  onRefresh: () => void;
}

interface OcrQueueItem {
  id: string;
  name: string;
  file: File;
  status: 'pending' | 'running' | 'done' | 'error';
  error?: string;
  pageDataUrl?: string;
  isPdf?: boolean;
  extracted?: ParsedOcrQuestion[];
  model?: string;
}

interface ExamFormState {
  title: string;
  description: string;
  batch_id: string;
  delivery_mode: DeliveryMode;
  duration_minutes: number;
  positive_marks: number;
  negative_marks: number;
  starts_at: number | null;
  ends_at: number | null;
  allow_multiple_attempts: boolean;
  show_solutions_after: boolean;
  send_tg_receipt: boolean;
  require_roll_in_web: boolean;
  allow_practice_after_close: boolean;
  status: ExamStatus;
}

function emptyForm(defaultBatchId: string): ExamFormState {
  return {
    title: '',
    description: '',
    batch_id: defaultBatchId,
    delivery_mode: 'telegram',
    duration_minutes: 30,
    positive_marks: 4,
    negative_marks: 1,
    starts_at: null,
    ends_at: null,
    allow_multiple_attempts: false,
    show_solutions_after: true,
    send_tg_receipt: true,
    require_roll_in_web: false,
    allow_practice_after_close: true,
    status: 'published',
  };
}

function emptyQuestion(): Question {
  return {
    id: crypto.randomUUID(),
    question_text: '',
    question_diagram_url: null,
    option_a: '',
    option_a_diagram_url: null,
    option_b: '',
    option_b_diagram_url: null,
    option_c: '',
    option_c_diagram_url: null,
    option_d: '',
    option_d_diagram_url: null,
    correct_option: 'A',
    explanation: '',
  };
}

/**
 * Number input with string state so the field can be cleared while typing;
 * the value is clamped only on blur.
 */
function NumberField({
  value,
  min,
  max,
  step,
  onCommit,
  ariaLabel,
}: {
  value: number;
  min: number;
  max?: number;
  step?: string;
  onCommit: (next: number) => void;
  ariaLabel: string;
}) {
  const [text, setText] = useState(String(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setText(String(value));
  }, [value]);

  const clamp = (n: number) => {
    let next = Math.max(min, n);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };

  return (
    <input
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      aria-label={ariaLabel}
      className={inp + ' tabular-nums'}
      value={text}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(parsed)) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        focusedRef.current = false;
        const parsed = Number(text);
        const next = clamp(Number.isFinite(parsed) && text.trim() !== '' ? parsed : min);
        onCommit(next);
        setText(String(next));
      }}
    />
  );
}

export function ExamsPage({
  exams,
  batches,
  activeBatchId,
  botUsername,
  appShortName,
  loading = false,
  onRefresh,
}: ExamsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [shareExam, setShareExam] = useState<Exam | null>(null);

  // Sheet wizard state (3-step flow: Info -> Questions -> Review)
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [step, setStep] = useState<'info' | 'questions' | 'review'>('info');
  const [infoTab, setInfoTab] = useState<'details' | 'schedule'>('details');
  const [form, setForm] = useState<ExamFormState>(() => emptyForm(activeBatchId));
  const [qs, setQs] = useState<Question[]>([]);
  const [qMode, setQMode] = useState<'list' | 'ocr' | 'manual' | 'json'>('list');
  const [editQ, setEditQ] = useState<Question | null>(null);
  const [jsonText, setJsonText] = useState('');

  // OCR Multi-file Queue + Split-Pane Workbench
  const [ocrQueue, setOcrQueue] = useState<OcrQueueItem[]>([]);
  const [workbenchItem, setWorkbenchItem] = useState<OcrQueueItem | null>(null);
  const [dragOverOcr, setDragOverOcr] = useState(false);

  const [saving, setSaving] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Saving…');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  // Split snapshots so typing in exam details never stringifies the whole question list.
  const initialFormSnapshotRef = useRef<string>('');
  const initialQsSnapshotRef = useRef<string>('');
  // OCR cancellation: bumping the generation invalidates in-flight work.
  const ocrGenerationRef = useRef(0);
  const ocrAbortRef = useRef<Set<AbortController>>(new Set());

  const cancelOcr = () => {
    ocrGenerationRef.current += 1;
    ocrAbortRef.current.forEach((c) => c.abort());
    ocrAbortRef.current.clear();
  };

  const startCreate = () => {
    cancelOcr();
    const initialForm = emptyForm(activeBatchId);
    initialFormSnapshotRef.current = JSON.stringify(initialForm);
    initialQsSnapshotRef.current = '[]';
    setEditId(null);
    setForm(initialForm);
    setQs([]);
    setStep('info');
    setInfoTab('details');
    setQMode('list');
    setEditQ(null);
    setOcrQueue([]);
    setWorkbenchItem(null);
    setOpen(true);
  };

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      startCreate();
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Press `/` anywhere (when not typing in an input) to jump to exam search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || open) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const handleToggleStatus = async (exam: Exam) => {
    const effective = resolveEffectiveStatus(exam);
    if (effective === 'SCHEDULED') {
      void startEdit(exam, 'schedule');
      return;
    }
    const nextStatus: ExamStatus = effective === 'LIVE' ? 'closed' : 'published';
    setTogglingId(exam.id);
    try {
      await apiRequest(`/api/teacher/exams/${exam.id}`, {
        method: 'PUT',
        body: JSON.stringify(
          nextStatus === 'published'
            ? { status: 'published', starts_at: null, ends_at: null }
            : { status: 'closed' }
        ),
      });
      toastSuccess(nextStatus === 'published' ? 'Exam is now Live' : 'Exam marked as Ended');
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setTogglingId(null);
    }
  };

  const startEdit = async (exam: Exam, initialTab: 'details' | 'schedule' = 'details') => {
    setBusyLabel('Loading exam…');
    setSaving(true);
    try {
      const data = await apiRequest<{ exam: Exam; questions: Question[] }>(
        `/api/teacher/exams/${exam.id}`
      );
      cancelOcr();
      const normalizedStatus: ExamStatus = data.exam.status;
      setEditId(data.exam.id);
      const loadedStartsAt =
        normalizedStatus === 'scheduled'
          ? data.exam.starts_at ?? getDefaultScheduleStart()
          : data.exam.starts_at ?? null;
      const loadedEndsAt =
        normalizedStatus === 'scheduled' && loadedStartsAt
          ? data.exam.ends_at ??
            loadedStartsAt + Math.max(1, data.exam.duration_minutes) * 60_000
          : data.exam.ends_at ?? null;
      const loadedForm: ExamFormState = {
        title: data.exam.title,
        description: data.exam.description || '',
        batch_id: data.exam.batch_id || '',
        delivery_mode: data.exam.delivery_mode,
        duration_minutes: data.exam.duration_minutes,
        positive_marks: data.exam.positive_marks,
        negative_marks: data.exam.negative_marks,
        starts_at: loadedStartsAt,
        ends_at: loadedEndsAt,
        allow_multiple_attempts: Boolean(data.exam.allow_multiple_attempts),
        show_solutions_after: Boolean(data.exam.show_solutions_after),
        send_tg_receipt: Boolean(data.exam.send_tg_receipt),
        require_roll_in_web: Boolean(data.exam.require_roll_in_web),
        allow_practice_after_close: data.exam.allow_practice_after_close !== 0,
        status: normalizedStatus,
      };
      const loadedQs = data.questions || [];
      initialFormSnapshotRef.current = JSON.stringify(loadedForm);
      initialQsSnapshotRef.current = JSON.stringify(loadedQs);
      setForm(loadedForm);
      setQs(loadedQs);
      setStep('info');
      setInfoTab(initialTab);
      setQMode('list');
      setEditQ(null);
      setOcrQueue([]);
      setWorkbenchItem(null);
      setOpen(true);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to load exam');
    } finally {
      setSaving(false);
    }
  };

  const deleteExam = async (exam: Exam) => {
    const ok = await confirmAsync(
      `Delete "${exam.title}" and all its questions & student attempts?`,
      { title: 'Delete exam', confirmText: 'Delete', danger: true }
    );
    if (!ok) return;
    setBusyLabel('Deleting exam…');
    setSaving(true);
    try {
      await apiRequest(`/api/teacher/exams/${exam.id}`, { method: 'DELETE' });
      if (shareExam?.id === exam.id) setShareExam(null);
      toastSuccess('Exam deleted');
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete exam');
    } finally {
      setSaving(false);
    }
  };

  const handleCardShare = async (exam: Exam) => {
    const url = buildExamShareUrl(
      exam,
      getStudentAppOrigin(window.location.origin),
      botUsername,
      appShortName
    );
    const fullMessage = buildExamShareMessage(exam, url);
    const outcome = await triggerNativeShare({
      title: exam.title,
      text: fullMessage,
    });
    if (outcome === 'shared') {
      toastSuccess('Exam message shared');
      return;
    }
    if (outcome === 'cancelled') {
      return;
    }
    // Fallback on desktop / iframe where native Web Share isn't available: open centered Share Sheet
    setShareExam(exam);
  };

  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return exams.filter((e) => {
      if (activeBatchId && e.batch_id !== activeBatchId) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.public_code.toLowerCase().includes(q) ||
        (e.batch_name || '').toLowerCase().includes(q)
      );
    });
  }, [exams, activeBatchId, deferredSearch]);

  const formDirty = useMemo(
    () => open && JSON.stringify(form) !== initialFormSnapshotRef.current,
    [open, form]
  );
  const qsDirty = useMemo(
    () => open && JSON.stringify(qs) !== initialQsSnapshotRef.current,
    [open, qs]
  );
  const editQDirty = useMemo(() => {
    if (!open || !editQ) return false;
    const existing = qs.find((q) => q.id === editQ.id) ?? null;
    if (JSON.stringify(editQ) === JSON.stringify(existing)) return false;
    return Boolean(editQ.question_text.trim() || editQ.option_a.trim() || existing);
  }, [open, editQ, qs]);

  const isDirty =
    open &&
    (formDirty ||
      qsDirty ||
      editQDirty ||
      ocrQueue.some((i) => i.status === 'pending' || i.status === 'running' || i.status === 'done'));

  const closeSheet = async () => {
    if (isDirty) {
      const ok = await confirmAsync(
        'You have unsaved changes in this exam. Discard them and close?',
        { title: 'Discard unsaved changes?', confirmText: 'Discard', danger: true }
      );
      if (!ok) return;
    }
    cancelOcr();
    setWorkbenchItem(null);
    setOpen(false);
  };

  // Warn on tab close / reload while the wizard has unsaved work.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Real Gemini Vision OCR queue processor (images + PDFs).
  // Cancellation: closing the wizard bumps ocrGenerationRef and aborts
  // in-flight requests; stale completions must not toast or reopen UI.
  const processOcrItem = async (item: OcrQueueItem, generation: number) => {
    const isStale = () => generation !== ocrGenerationRef.current;
    setOcrQueue((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, status: 'running', error: undefined } : x))
    );
    const controller = new AbortController();
    ocrAbortRef.current.add(controller);
    try {
      const prepared = await prepareImageForOcr(item.file);
      if (isStale()) return;
      const data = await apiRequest<{
        questions: ParsedOcrQuestion[];
        model: string;
      }>('/api/teacher/ocr/parse-page', {
        method: 'POST',
        body: JSON.stringify({
          imageBase64: prepared.base64,
          mimeType: prepared.mimeType,
        }),
        timeoutMs: 120_000,
        signal: controller.signal,
      });
      if (isStale()) return;

      const updated: OcrQueueItem = {
        ...item,
        status: 'done',
        pageDataUrl: prepared.dataUrl,
        isPdf: prepared.isPdf,
        extracted: data.questions || [],
        model: data.model,
      };
      setOcrQueue((prev) => prev.map((x) => (x.id === item.id ? updated : x)));

      if ((data.questions || []).length === 0) {
        toastError(`No questions detected in ${item.name}`);
      } else {
        toastSuccess(
          `Extracted ${data.questions.length} question${data.questions.length === 1 ? '' : 's'} from ${item.name}`
        );
        // Auto-open the Diagram & LaTeX Workbench for images (PDFs can be added directly with 1 click)
        if (!prepared.isPdf) {
          setWorkbenchItem((curr) => curr ?? updated);
        }
      }
    } catch (err) {
      if (isStale()) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'OCR failed';
      setOcrQueue((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, status: 'error', error: msg } : x))
      );
      toastError(msg);
    } finally {
      ocrAbortRef.current.delete(controller);
    }
  };

  const addOcrDirectly = (item: OcrQueueItem) => {
    const extracted = item.extracted || [];
    if (extracted.length === 0) return;
    const mapped: Question[] = extracted.map((q) => ({
      id: crypto.randomUUID(),
      question_text: q.question_text,
      question_diagram_url: null,
      option_a: q.option_a || 'Option A',
      option_a_diagram_url: null,
      option_b: q.option_b || 'Option B',
      option_b_diagram_url: null,
      option_c: q.option_c || 'Option C',
      option_c_diagram_url: null,
      option_d: q.option_d || 'Option D',
      option_d_diagram_url: null,
      correct_option: q.correct_option,
      explanation: q.explanation || '',
    }));
    setQs((prev) => [...prev, ...mapped]);
    toastSuccess(`Added ${mapped.length} question${mapped.length === 1 ? '' : 's'} to exam`);
    setQMode('list');
  };

  const handleOcrFiles = async (fileList: FileList | File[]) => {
    const allFiles = Array.from(fileList).filter(
      (f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.(png|jpe?g|webp|pdf)$/i.test(f.name)
    );
    if (allFiles.length === 0) {
      toastError('Please drop or select PNG, JPG, WebP, or PDF files');
      return;
    }
    const oversized = allFiles.filter((f) => f.size > MAX_OCR_FILE_BYTES);
    const files = allFiles.filter((f) => f.size <= MAX_OCR_FILE_BYTES);
    if (oversized.length > 0) {
      toastError(
        `Skipped ${oversized.length} file${oversized.length === 1 ? '' : 's'} over 10 MB: ${oversized
          .map((f) => f.name)
          .join(', ')}`
      );
    }
    if (files.length === 0) return;
    const newItems: OcrQueueItem[] = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || `pasted-page-${Date.now()}.png`,
      file,
      status: 'pending',
    }));
    setOcrQueue((prev) => [...prev, ...newItems]);

    // Process up to 3 files in parallel; stop feeding the pool if the
    // wizard was closed (generation changed) in the meantime.
    const generation = ocrGenerationRef.current;
    const queue = [...newItems];
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      while (queue.length > 0 && generation === ocrGenerationRef.current) {
        const item = queue.shift();
        if (!item) break;
        await processOcrItem(item, generation);
      }
    });
    await Promise.all(workers);
  };

  // Support Ctrl+V / Cmd+V pasting screenshots directly into Photo OCR
  useEffect(() => {
    if (!open || step !== 'questions' || qMode !== 'ocr' || workbenchItem) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && (f.type.startsWith('image/') || f.type === 'application/pdf')) {
            pastedFiles.push(f);
          }
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        void handleOcrFiles(pastedFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, qMode, workbenchItem]);

  const openManualAdd = () => {
    setEditQ(emptyQuestion());
    setQMode('manual');
  };

  const openManualEdit = (q: Question) => {
    setEditQ({ ...q });
    setQMode('manual');
  };

  const saveManualQuestion = () => {
    if (!editQ) return;
    if (!editQ.question_text.trim()) {
      toastError('Question text is required');
      return;
    }
    const emptyOption = (['A', 'B', 'C', 'D'] as OptionLetter[]).find(
      (L) => !editQ[`option_${L.toLowerCase()}` as 'option_a'].trim()
    );
    if (emptyOption) {
      toastError(`Option ${emptyOption} is required`);
      return;
    }
    setQs((prev) => {
      const exists = prev.some((x) => x.id === editQ.id);
      if (exists) return prev.map((x) => (x.id === editQ.id ? editQ : x));
      return [...prev, editQ];
    });
    setEditQ(null);
    setQMode('list');
    toastSuccess('Question saved');
  };

  const uploadDirectQuestionDiagram = async (
    file: File,
    field:
      | 'question_diagram_url'
      | 'option_a_diagram_url'
      | 'option_b_diagram_url'
      | 'option_c_diagram_url'
      | 'option_d_diagram_url'
  ) => {
    if (!editQ) return;
    setUploadingImg(true);
    try {
      const prepared = await prepareImageForOcr(file);
      const uploaded = await apiRequest<{ url: string }>('/api/teacher/media/upload', {
        method: 'POST',
        body: JSON.stringify({ dataUrl: prepared.dataUrl }),
      });
      // Functional update: don't revert edits typed while uploading.
      setEditQ((prev) => (prev ? { ...prev, [field]: uploaded.url } : prev));
      toastSuccess('Diagram uploaded');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Diagram upload failed');
    } finally {
      setUploadingImg(false);
    }
  };

  const handleImportJson = () => {
    try {
      const parsed = JSON.parse(jsonText);
      const list = Array.isArray(parsed) ? parsed : parsed.questions;
      if (!Array.isArray(list) || list.length === 0) {
        toastError('Paste a JSON array of questions');
        return;
      }
      const letters: OptionLetter[] = ['A', 'B', 'C', 'D'];
      let skipped = 0;
      let fixedAnswers = 0;
      let defaultedOptions = 0;
      const diagramUrl = (value: unknown): string | null =>
        typeof value === 'string' && value.trim() ? value.trim() : null;
      const imported: Question[] = [];
      for (const rawItem of list as Record<string, unknown>[]) {
        const item = rawItem ?? {};
        const questionText = String(item.question_text ?? item.question ?? '').trim();
        if (!questionText) {
          skipped += 1;
          continue;
        }
        const opts = Array.isArray(item.options) ? item.options : [];
        const rawAns = item.correct_option ?? item.answer;
        let correct: OptionLetter = 'A';
        if (typeof rawAns === 'number' && rawAns >= 0 && rawAns <= 3) {
          correct = letters[rawAns];
        } else if (
          typeof rawAns === 'string' &&
          ['A', 'B', 'C', 'D'].includes(rawAns.trim().toUpperCase())
        ) {
          correct = rawAns.trim().toUpperCase() as OptionLetter;
        } else {
          fixedAnswers += 1;
        }
        const optionText = (value: unknown, fallback: string) => {
          const text = String(value ?? '').trim();
          if (!text) defaultedOptions += 1;
          return text || fallback;
        };
        imported.push({
          id: crypto.randomUUID(),
          question_text: questionText,
          question_diagram_url: diagramUrl(
            item.question_diagram_url ?? item.diagram_url ?? item.image_url
          ),
          option_a: optionText(item.option_a ?? opts[0], 'Option A'),
          option_a_diagram_url: diagramUrl(item.option_a_diagram_url),
          option_b: optionText(item.option_b ?? opts[1], 'Option B'),
          option_b_diagram_url: diagramUrl(item.option_b_diagram_url),
          option_c: optionText(item.option_c ?? opts[2], 'Option C'),
          option_c_diagram_url: diagramUrl(item.option_c_diagram_url),
          option_d: optionText(item.option_d ?? opts[3], 'Option D'),
          option_d_diagram_url: diagramUrl(item.option_d_diagram_url),
          correct_option: correct,
          explanation: String(item.explanation ?? '').trim(),
        });
      }

      if (imported.length === 0) {
        toastError('No valid questions found in JSON');
        return;
      }
      setQs((prev) => [...prev, ...imported]);
      setJsonText('');
      setQMode('list');
      const notes: string[] = [];
      if (skipped > 0) notes.push(`${skipped} skipped (no question text)`);
      if (fixedAnswers > 0) notes.push(`${fixedAnswers} answer(s) defaulted to A`);
      if (defaultedOptions > 0) notes.push(`${defaultedOptions} empty option(s) filled in`);
      toastSuccess(
        `Imported ${imported.length} question${imported.length === 1 ? '' : 's'}`,
        notes.length > 0 ? notes.join(' · ') : undefined
      );
    } catch {
      toastError('Invalid JSON format');
    }
  };

  const handleSaveExam = async () => {
    if (!form.title.trim()) {
      toastError('Exam title is required');
      setStep('info');
      setInfoTab('details');
      return;
    }
    if (form.status === 'scheduled') {
      if (!form.starts_at) {
        toastError('Select a start date & time for the scheduled exam');
        setStep('info');
        setInfoTab('schedule');
        return;
      }
      if (form.ends_at && form.ends_at <= form.starts_at) {
        toastError('Close time must be later than start time');
        setStep('info');
        setInfoTab('schedule');
        return;
      }
    }
    if (form.status === 'published' || form.status === 'scheduled') {
      if (qs.length === 0) {
        toastError('Add at least one question before publishing — or save as Draft');
        setStep('questions');
        return;
      }
      const incomplete = qs.findIndex(
        (q) =>
          !q.question_text.trim() ||
          !q.option_a.trim() ||
          !q.option_b.trim() ||
          !q.option_c.trim() ||
          !q.option_d.trim()
      );
      if (incomplete >= 0) {
        toastError(`Question ${incomplete + 1} is incomplete — text and all options are required`);
        setStep('questions');
        return;
      }
    }
    setBusyLabel(editId ? 'Saving exam…' : 'Creating exam…');
    setSaving(true);
    let createdThisAttempt = false;
    try {
      const effectiveEndsAt =
        form.status === 'scheduled' && form.starts_at
          ? form.ends_at ?? form.starts_at + Math.max(1, form.duration_minutes) * 60_000
          : null;
      const payload = {
        ...form,
        batch_id: form.batch_id || null,
        starts_at: form.status === 'scheduled' ? form.starts_at : null,
        ends_at: effectiveEndsAt,
      };
      let examId = editId;
      let savedExam: Exam;

      if (examId) {
        const res = await apiRequest<{ exam: Exam }>(`/api/teacher/exams/${examId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        savedExam = res.exam;
      } else {
        const res = await apiRequest<{ exam: Exam }>('/api/teacher/exams', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedExam = res.exam;
        examId = savedExam.id;
        createdThisAttempt = true;
        // Record the new id immediately: if saving questions fails, a retry
        // updates this exam instead of creating a duplicate.
        setEditId(savedExam.id);
      }

      await apiRequest(`/api/teacher/exams/${examId}/questions`, {
        method: 'PUT',
        body: JSON.stringify({ questions: qs }),
      });

      toastSuccess(createdThisAttempt ? 'Exam created' : 'Exam updated');
      initialFormSnapshotRef.current = JSON.stringify(form);
      initialQsSnapshotRef.current = JSON.stringify(qs);
      cancelOcr();
      setOpen(false);
      setShareExam(savedExam);
      onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save exam';
      toastError(
        createdThisAttempt
          ? `${msg} — the exam was created; press Save again to retry saving questions.`
          : msg
      );
    } finally {
      setSaving(false);
    }
  };

  const ocrBusy = ocrQueue.some((i) => i.status === 'pending' || i.status === 'running');
  const ocrDoneCount = ocrQueue.filter((i) => i.status === 'done').length;

  return (
    <>
      <ActionOverlay show={saving} label={busyLabel} />

      <div className="space-y-3.5">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100 leading-tight">
              Exams
            </h1>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
              {filtered.length} total
            </p>
          </div>
          <button
            type="button"
            className={btnP + ' !py-2 !px-3'}
            onClick={startCreate}
          >
            <Plus className="w-3.5 h-3.5" /> New exam
          </button>
        </div>

        {/* Search bar with `/` shortcut */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 dark:text-stone-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            className={inp + ' pl-9 pr-10'}
            placeholder="Search exams…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex items-center justify-center absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 h-5 rounded border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/80 text-[10px] font-mono text-stone-400 dark:text-stone-500 pointer-events-none">
              /
            </kbd>
          )}
        </div>

        {/* Exam Cards List */}
        <div className="space-y-2">
          {loading && exams.length === 0 && (
            <ListRowsSkeleton rows={4} label="Loading exams" />
          )}

          {!(loading && exams.length === 0) && filtered.length === 0 && (
            <div className={card + ' p-6 text-center text-xs text-stone-500 dark:text-stone-400'}>
              <div className="mx-auto w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-100 dark:border-teal-900/60 flex items-center justify-center text-teal-700 dark:text-teal-500 mb-2">
                <FileText className="w-4 h-4" />
              </div>
              No exams {search ? 'match your search' : 'yet'}. Tap{' '}
              <strong className="text-stone-800 dark:text-stone-200">New exam</strong> to create one.
            </div>
          )}

          {filtered.map((exam) => {
            const effectiveStatus = resolveEffectiveStatus(exam);
            const effectiveEnd = resolveEffectiveEndTime(exam);
            const scheduleCountdown =
              effectiveStatus === 'SCHEDULED' && exam.starts_at
                ? formatRelativeCountdown(exam.starts_at)
                : '';

            return (
              <div key={exam.id} className={cardInteractive + ' p-3.5'}>
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-[13px] text-stone-900 dark:text-stone-100 leading-snug">
                      {exam.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500 dark:text-stone-400 mt-1 tabular-nums">
                      {exam.batch_name ? (
                        <>
                          <span className="inline-flex items-center gap-1">
                            <Layers className="w-3 h-3" />
                            {exam.batch_name}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      ) : null}
                      <span className="inline-flex items-center gap-1">
                        <FileText className="w-3 h-3" />
                        {exam.question_count ?? 0} Qs
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {exam.duration_minutes}m
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px]">
                        +{exam.positive_marks} / -{exam.negative_marks}
                      </span>
                    </div>

                    {effectiveStatus === 'SCHEDULED' && exam.starts_at && (
                      <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 font-medium tabular-nums">
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span>Starts {formatScheduleCompact(exam.starts_at)}</span>
                        {effectiveEnd && (
                          <span className="text-stone-400 dark:text-stone-500">
                            · Ends {formatScheduleCompact(effectiveEnd)}
                          </span>
                        )}
                        {scheduleCountdown && (
                          <span className="text-amber-600/80 dark:text-amber-300/80">
                            ({scheduleCountdown})
                          </span>
                        )}
                      </div>
                    )}

                    {effectiveStatus === 'LIVE' && effectiveEnd && (
                      <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>Ends &amp; publishes ranks {formatScheduleCompact(effectiveEnd)}</span>
                      </div>
                    )}

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                      <button
                        type="button"
                        disabled={togglingId === exam.id}
                        onClick={() => void handleToggleStatus(exam)}
                        title={
                          effectiveStatus === 'SCHEDULED'
                            ? 'Click to edit exam schedule'
                            : effectiveStatus === 'LIVE'
                              ? 'Click to mark as Ended'
                              : 'Click to make Live'
                        }
                        className="inline-flex items-center hover:opacity-75 transition-opacity cursor-pointer disabled:opacity-50"
                      >
                        <Badge s={effectiveStatus} />
                      </button>
                      {effectiveStatus === 'ENDED' && exam.allow_practice_after_close !== 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-teal-700 dark:text-teal-500 font-medium">
                            Practice open
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-stone-600 dark:text-stone-300">
                        {exam.delivery_mode === 'telegram' ? (
                          <Send className="w-2.5 h-2.5" />
                        ) : (
                          <Globe className="w-2.5 h-2.5" />
                        )}
                        {exam.delivery_mode === 'telegram' ? 'Telegram' : 'Website'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-stone-400 dark:text-stone-500">
                        #{exam.public_code}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 shrink-0">
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1 px-2.5 h-8 rounded-lg border border-teal-200 dark:border-teal-950/70 bg-teal-50/60 dark:bg-teal-950/35 text-teal-800 dark:text-teal-500 hover:bg-teal-100/70 dark:hover:bg-teal-950/60 text-[11px] font-semibold cursor-pointer transition-colors"
                      onClick={() => void handleCardShare(exam)}
                      aria-label={`Share ${exam.title}`}
                    >
                      <Share2 className="w-3 h-3" /> Share
                    </button>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className="w-8 h-8 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1A1E26] flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
                        onClick={() => void startEdit(exam)}
                        aria-label={`Edit ${exam.title}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        className="w-8 h-8 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1A1E26] flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-200 dark:hover:border-red-900/60 cursor-pointer transition-colors"
                        onClick={() => void deleteExam(exam)}
                        aria-label={`Delete ${exam.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3-Step Exam Builder Sheet — faithful to original Exams.tsx */}
      {open && (
        <Sheet
          title={editId ? 'Edit exam' : 'New exam'}
          subtitle={editId ? 'Update exam details & questions' : 'Create a new examination'}
          icon={<Edit3 className="w-4 h-4" />}
          onClose={() => void closeSheet()}
          wide={Boolean(workbenchItem)}
        >
          {workbenchItem && workbenchItem.pageDataUrl && workbenchItem.extracted ? (
            <DiagramWorkbench
              pageDataUrl={workbenchItem.pageDataUrl}
              initialQuestions={workbenchItem.extracted}
              onCommitQuestions={(added) => {
                setQs((prev) => [...prev, ...added]);
                setWorkbenchItem(null);
                setQMode('list');
              }}
              onClose={() => setWorkbenchItem(null)}
            />
          ) : (
            <>
              {/* 3-Step Progress Header */}
              <div className="mb-3.5">
                <div className="flex items-start justify-between gap-2 relative">
                  {(
                    [
                      { id: 'info' as const, n: 1, label: 'Info', sub: 'Basic details' },
                      { id: 'questions' as const, n: 2, label: 'Questions', sub: 'OCR & Manual' },
                      { id: 'review' as const, n: 3, label: 'Review', sub: 'Save & share' },
                    ] as const
                  ).map((s) => {
                    const active = step === s.id;
                    const done =
                      (s.id === 'info' && (step === 'questions' || step === 'review')) ||
                      (s.id === 'questions' && step === 'review');
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setStep(s.id)}
                        className="relative z-[1] flex-1 flex flex-col items-center text-center min-w-0 cursor-pointer"
                      >
                        <span
                          className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors ${
                            active
                              ? 'bg-white dark:bg-[#14171D] border-teal-700 dark:border-teal-600 text-teal-700 dark:text-teal-500'
                              : done
                                ? 'bg-teal-700 border-teal-700 text-white'
                                : 'bg-white dark:bg-[#14171D] border-stone-200 dark:border-stone-700 text-stone-400 dark:text-stone-500'
                          }`}
                        >
                          {done && !active ? <Check className="w-4 h-4" /> : s.n}
                        </span>
                        <span
                          className={`mt-1 text-[11px] font-semibold truncate w-full ${
                            active
                              ? 'text-teal-700 dark:text-teal-500'
                              : 'text-stone-600 dark:text-stone-400'
                          }`}
                        >
                          {s.label}
                        </span>
                        <span className="text-[10px] text-stone-400 dark:text-stone-500 truncate w-full hidden sm:block">
                          {s.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 h-0.5 rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-700 dark:bg-teal-600 rounded-full transition-all duration-300"
                    style={{
                      width: step === 'info' ? '33%' : step === 'questions' ? '66%' : '100%',
                    }}
                  />
                </div>
              </div>

              {/* STEP 1: INFO (Details + Schedule Time Selection Tabs) */}
              {step === 'info' && (
                <div className="space-y-3">
                  {/* Details vs Schedule Time Selection Tab Switcher */}
                  <div className="flex gap-0.5 bg-stone-100/90 dark:bg-stone-800/80 border border-stone-200/80 dark:border-stone-700/70 p-0.5 rounded-full">
                    {(
                      [
                        { id: 'details' as const, label: 'Exam Details' },
                        { id: 'schedule' as const, label: 'Schedule Time' },
                      ] as const
                    ).map((t) => {
                      const active = infoTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setInfoTab(t.id)}
                          className={`relative flex-1 py-1.5 min-h-9 rounded-full text-[11px] font-semibold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 inline-flex items-center justify-center gap-1.5 ${
                            active
                              ? 'text-teal-800 dark:text-teal-400'
                              : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                          }`}
                        >
                          {active && (
                            <span
                              className="absolute inset-0 rounded-full bg-white dark:bg-[#1C2029] shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80"
                            />
                          )}
                          <span className="relative z-10 inline-flex items-center gap-1.5">
                            {t.id === 'schedule' && <Calendar className="w-3 h-3" />}
                            {t.label}
                            {t.id === 'schedule' && form.status === 'scheduled' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {infoTab === 'details' ? (
                    <div className="space-y-3">
                      <div>
                        <label className={labelReq}>
                          Exam title <span className="text-red-500">*</span>
                        </label>
                        <input
                          className={inp}
                          value={form.title}
                          onChange={(e) => setForm({ ...form, title: e.target.value })}
                          placeholder="e.g. Mechanics Unit Test 3"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className={labelReq}>Batch / Class</label>
                          <CustomSelect
                            ariaLabel="Batch or Class"
                            value={form.batch_id}
                            onChange={(val) => setForm({ ...form, batch_id: val })}
                            options={[
                              { value: '', label: 'No batch' },
                              ...batches.map((b) => ({
                                value: b.id,
                                label: b.name,
                                description: b.description || undefined,
                              })),
                            ]}
                          />
                        </div>
                        <div>
                          <label className={labelReq}>Status</label>
                          <CustomSelect
                            ariaLabel="Exam status"
                            value={form.status}
                            onChange={(val) => {
                              const next = val as ExamStatus;
                              if (next === 'scheduled') {
                                setForm((prev) => {
                                  const nextStart = prev.starts_at ?? getDefaultScheduleStart();
                                  const nextEnd =
                                    prev.ends_at && prev.ends_at > nextStart
                                      ? prev.ends_at
                                      : nextStart + Math.max(1, prev.duration_minutes) * 60_000;
                                  return {
                                    ...prev,
                                    status: 'scheduled',
                                    starts_at: nextStart,
                                    ends_at: nextEnd,
                                  };
                                });
                                setInfoTab('schedule');
                              } else {
                                setForm((prev) => ({
                                  ...prev,
                                  status: next,
                                  starts_at: null,
                                  ends_at: null,
                                }));
                              }
                            }}
                            options={[
                              {
                                value: 'published',
                                label: 'Live',
                                description: 'Open to students immediately',
                                dotClassName: 'bg-emerald-500',
                              },
                              {
                                value: 'scheduled',
                                label: 'Scheduled',
                                description: 'Opens at your chosen date & time',
                                dotClassName: 'bg-amber-500',
                              },
                              {
                                value: 'draft',
                                label: 'Draft',
                                description: 'Not visible to students yet',
                                dotClassName: 'bg-stone-400',
                              },
                              {
                                value: 'closed',
                                label: 'Ended',
                                description: 'Closed to new attempts',
                                dotClassName: 'bg-stone-400',
                              },
                            ]}
                          />
                        </div>
                      </div>

                      {form.status === 'scheduled' && form.starts_at && (
                        <button
                          type="button"
                          onClick={() => setInfoTab('schedule')}
                          className="w-full flex items-center justify-between gap-2 rounded-lg border border-amber-200/90 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 px-3 py-2 text-left text-xs hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-medium tabular-nums truncate">
                            <Calendar className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              Scheduled: {formatScheduleCompact(form.starts_at)}
                              {form.ends_at ? ` – ${formatScheduleCompact(form.ends_at)}` : ''}
                            </span>
                          </span>
                          <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-500 shrink-0">
                            Edit time →
                          </span>
                        </button>
                      )}

                      {/* Delivery Mode Selector */}
                      <div>
                        <label className={labelReq}>Student delivery channel</label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, delivery_mode: 'telegram' })}
                            className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                              form.delivery_mode === 'telegram'
                                ? 'border-teal-700 dark:border-teal-600 bg-teal-50/60 dark:bg-teal-950/35'
                                : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-[#101318] hover:bg-stone-50 dark:hover:bg-stone-800/70'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100">
                              <Send className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />{' '}
                              Telegram Mini App
                            </div>
                            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                              Opens inside @{botUsername}
                            </p>
                          </button>

                          <button
                            type="button"
                            onClick={() => setForm({ ...form, delivery_mode: 'website' })}
                            className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                              form.delivery_mode === 'website'
                                ? 'border-teal-700 dark:border-teal-600 bg-teal-50/60 dark:bg-teal-950/35'
                                : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-[#101318] hover:bg-stone-50 dark:hover:bg-stone-800/70'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100">
                              <Globe className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />{' '}
                              Website Link
                            </div>
                            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                              Open in any browser
                            </p>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className={labelReq}>Duration (min)</label>
                          <NumberField
                            ariaLabel="Duration in minutes"
                            value={form.duration_minutes}
                            min={1}
                            max={360}
                            onCommit={(next) =>
                              setForm((prev) => {
                                const prevEndMatchedDuration =
                                  prev.status === 'scheduled' &&
                                  prev.starts_at != null &&
                                  (prev.ends_at == null ||
                                    Math.abs(
                                      prev.ends_at -
                                        prev.starts_at -
                                        Math.max(1, prev.duration_minutes) * 60_000
                                    ) < 60_000);
                                return {
                                  ...prev,
                                  duration_minutes: next,
                                  ends_at:
                                    prevEndMatchedDuration && prev.starts_at != null
                                      ? prev.starts_at + Math.max(1, next) * 60_000
                                      : prev.ends_at,
                                };
                              })
                            }
                          />
                        </div>
                        <div>
                          <label className={labelReq}>+ Marks</label>
                          <NumberField
                            ariaLabel="Positive marks"
                            value={form.positive_marks}
                            min={0.25}
                            step="0.25"
                            onCommit={(next) =>
                              setForm((prev) => ({ ...prev, positive_marks: next }))
                            }
                          />
                        </div>
                        <div>
                          <label className={labelReq}>- Negative</label>
                          <NumberField
                            ariaLabel="Negative marks"
                            value={form.negative_marks}
                            min={0}
                            step="0.25"
                            onCommit={(next) =>
                              setForm((prev) => ({ ...prev, negative_marks: next }))
                            }
                          />
                        </div>
                      </div>

                      {/* Toggles */}
                      <div className="space-y-1.5">
                        <label className="flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-800 px-3 py-2 cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800/50">
                          <input
                            type="checkbox"
                            checked={form.show_solutions_after}
                            onChange={(e) =>
                              setForm({ ...form, show_solutions_after: e.target.checked })
                            }
                            className="accent-teal-700"
                          />
                          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">
                            Show solutions after submission
                          </span>
                        </label>
                        <label className="flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-800 px-3 py-2 cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800/50">
                          <input
                            type="checkbox"
                            checked={form.allow_multiple_attempts}
                            onChange={(e) =>
                              setForm({ ...form, allow_multiple_attempts: e.target.checked })
                            }
                            className="accent-teal-700"
                          />
                          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">
                            Allow multiple attempts
                          </span>
                        </label>
                        <label className="flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-800 px-3 py-2 cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800/50">
                          <input
                            type="checkbox"
                            checked={form.allow_practice_after_close}
                            onChange={(e) =>
                              setForm({ ...form, allow_practice_after_close: e.target.checked })
                            }
                            className="accent-teal-700"
                          />
                          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">
                            Allow practice after exam closes (unranked)
                          </span>
                        </label>
                        {form.delivery_mode === 'telegram' ? (
                          <label className="flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-800 px-3 py-2 cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800/50">
                            <input
                              type="checkbox"
                              checked={form.send_tg_receipt}
                              onChange={(e) =>
                                setForm({ ...form, send_tg_receipt: e.target.checked })
                              }
                              className="accent-teal-700"
                            />
                            <span className="text-xs font-medium text-stone-700 dark:text-stone-200">
                              Send Telegram score receipt via @{botUsername}
                            </span>
                          </label>
                        ) : (
                          <label className="flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-800 px-3 py-2 cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800/50">
                            <input
                              type="checkbox"
                              checked={form.require_roll_in_web}
                              onChange={(e) =>
                                setForm({ ...form, require_roll_in_web: e.target.checked })
                              }
                              className="accent-teal-700"
                            />
                            <span className="text-xs font-medium text-stone-700 dark:text-stone-200">
                              Require student Roll Number on website entry
                            </span>
                          </label>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* SCHEDULE TIME SELECTION TAB */
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(
                          [
                            {
                              id: 'published' as const,
                              label: 'Live now',
                              sub: 'Open immediately',
                              dot: 'bg-emerald-500',
                            },
                            {
                              id: 'scheduled' as const,
                              label: 'Schedule',
                              sub: 'Pick start time',
                              dot: 'bg-amber-500',
                            },
                            {
                              id: 'draft' as const,
                              label: 'Draft',
                              sub: 'Not visible yet',
                              dot: 'bg-stone-400',
                            },
                            {
                              id: 'closed' as const,
                              label: 'Ended',
                              sub: 'Close access',
                              dot: 'bg-stone-400',
                            },
                          ] as const
                        ).map((opt) => {
                          const active = form.status === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                if (opt.id === 'scheduled') {
                                  setForm((prev) => {
                                    const nextStart = prev.starts_at ?? getDefaultScheduleStart();
                                    const nextEnd =
                                      prev.ends_at && prev.ends_at > nextStart
                                        ? prev.ends_at
                                        : nextStart + Math.max(1, prev.duration_minutes) * 60_000;
                                    return {
                                      ...prev,
                                      status: 'scheduled',
                                      starts_at: nextStart,
                                      ends_at: nextEnd,
                                    };
                                  });
                                } else {
                                  setForm((prev) => ({
                                    ...prev,
                                    status: opt.id,
                                    starts_at: null,
                                    ends_at: null,
                                  }));
                                }
                              }}
                              className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                                active
                                  ? 'border-teal-700 dark:border-teal-600 bg-teal-50/60 dark:bg-teal-950/35'
                                  : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-[#101318] hover:bg-stone-50 dark:hover:bg-stone-800/70'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100">
                                <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dot}`} />
                                {opt.label}
                              </div>
                              <div className="text-[10px] text-stone-500 dark:text-stone-400 mt-0.5">
                                {opt.sub}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {form.status === 'scheduled' ? (
                        <SchedulePicker
                          startsAt={form.starts_at}
                          endsAt={form.ends_at}
                          durationMinutes={form.duration_minutes}
                          allowPracticeAfterClose={form.allow_practice_after_close}
                          onChange={({ starts_at, ends_at }) =>
                            setForm((prev) => ({ ...prev, starts_at, ends_at }))
                          }
                          onTogglePracticeAfterClose={(enabled) =>
                            setForm((prev) => ({ ...prev, allow_practice_after_close: enabled }))
                          }
                        />
                      ) : (
                        <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-[#101318] p-4 text-center space-y-2.5">
                          <div className="mx-auto w-9 h-9 rounded-xl bg-white dark:bg-[#181C24] border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-500 dark:text-stone-400">
                            <Clock className="w-4 h-4" />
                          </div>
                          <div className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                            {form.status === 'published'
                              ? 'This exam will be Live immediately after saving'
                              : form.status === 'draft'
                                ? 'This exam will be saved as a Draft (not visible to students)'
                                : 'This exam is marked as Ended (closed to students)'}
                          </div>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 max-w-xs mx-auto">
                            Switch to Schedule to set an exact start date, time, and optional
                            auto-closing window.
                          </p>
                          <button
                            type="button"
                            className={btnS + ' !py-1.5 !px-3 text-[11px]'}
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                status: 'scheduled',
                                starts_at: prev.starts_at ?? getDefaultScheduleStart(),
                              }))
                            }
                          >
                            <Calendar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            Schedule exam time
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    className={btnP + ' w-full py-2.5 text-[13px]'}
                    onClick={() => setStep('questions')}
                  >
                    Next: Questions →
                  </button>
                </div>
              )}

              {/* STEP 2: QUESTIONS */}
              {step === 'questions' && (
                <div className="space-y-3">
                  {/* 4-tab mode bar with spring indicator */}
                  <div className="flex gap-0.5 bg-stone-100/90 dark:bg-stone-800/80 border border-stone-200/80 dark:border-stone-700/70 p-0.5 rounded-full">
                    {(
                      [
                        { id: 'list', label: `List (${qs.length})` },
                        { id: 'ocr', label: 'Photo OCR' },
                        { id: 'manual', label: 'Manual' },
                        { id: 'json', label: 'JSON' },
                      ] as const
                    ).map((m) => {
                      const active = qMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setQMode(m.id);
                            if (m.id === 'manual' && !editQ) setEditQ(emptyQuestion());
                          }}
                          className={`relative flex-1 py-1.5 min-h-9 rounded-full text-[11px] font-semibold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 whitespace-nowrap ${
                            active
                              ? 'text-teal-800 dark:text-teal-400'
                              : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                          }`}
                        >
                          {active && (
                            <span
                              className="absolute inset-0 rounded-full bg-white dark:bg-[#1C2029] shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80"
                            />
                          )}
                          <span className="relative z-10">{m.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* LIST MODE */}
                  {qMode === 'list' && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-stone-800 dark:text-stone-200 inline-flex items-center gap-1.5 tabular-nums">
                          <FileText className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
                          {qs.length} question{qs.length === 1 ? '' : 's'}
                        </span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            className={btnS + ' !py-1.5 !px-2.5 text-[11px]'}
                            onClick={() => setQMode('ocr')}
                          >
                            <AnimatedScanIcon className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />{' '}
                            Scan Photo
                          </button>
                          <button
                            type="button"
                            className={btnS + ' !py-1.5 !px-2.5 text-[11px]'}
                            onClick={openManualAdd}
                          >
                            <Plus className="w-3.5 h-3.5" /> Add
                          </button>
                        </div>
                      </div>

                      {qs.length === 0 ? (
                        <p className="text-xs text-stone-500 dark:text-stone-400 text-center py-6">
                          No questions yet. Use{' '}
                          <strong className="text-stone-800 dark:text-stone-200">Photo OCR</strong>,{' '}
                          <strong className="text-stone-800 dark:text-stone-200">Manual</strong>, or{' '}
                          <strong className="text-stone-800 dark:text-stone-200">JSON</strong>.
                        </p>
                      ) : (
                        <div className="space-y-1.5 max-h-[42vh] overflow-y-auto pr-0.5">
                          {qs.map((q, i) => (
                            <div
                              key={q.id}
                              className="border border-stone-200 dark:border-stone-800 rounded-lg p-2.5 hover:border-stone-300 dark:hover:border-stone-700 transition-colors"
                            >
                              <div className="text-[11px] font-mono text-stone-500 dark:text-stone-400 font-semibold mb-1">
                                Q{i + 1} · Ans {q.correct_option}
                                {q.question_diagram_url ? ' · Stem Diagram' : ''}
                              </div>
                              <div className="flex gap-2 items-start">
                                {q.question_diagram_url ? (
                                  <img
                                    src={resolveMediaUrl(q.question_diagram_url)}
                                    alt={`Q${i + 1} diagram`}
                                    className="w-16 h-16 object-contain rounded-md border border-stone-200 dark:border-stone-700 bg-white shrink-0"
                                  />
                                ) : null}
                                <MathText
                                  text={q.question_text}
                                  className="text-xs font-medium text-stone-900 dark:text-stone-100 line-clamp-3 min-w-0 flex-1"
                                />
                              </div>
                              <div className="flex gap-1.5 mt-2">
                                <button
                                  type="button"
                                  className={btnS + ' !py-1 !px-2 text-[11px]'}
                                  onClick={() => openManualEdit(q)}
                                >
                                  <Edit3 className="w-3 h-3" /> Edit
                                </button>
                                <button
                                  type="button"
                                  className={btnD + ' !py-1 text-[11px]'}
                                  onClick={() =>
                                    setQs((prev) => prev.filter((x) => x.id !== q.id))
                                  }
                                >
                                  <Trash2 className="w-3 h-3" /> Remove
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          className={btnS + ' flex-1'}
                          onClick={() => setStep('info')}
                        >
                          ← Back
                        </button>
                        <button
                          type="button"
                          className={btnP + ' flex-1'}
                          onClick={() => setStep('review')}
                        >
                          Review →
                        </button>
                      </div>
                    </>
                  )}

                  {/* PHOTO OCR MODE — supports Images + PDFs, Drag & Drop, and Ctrl+V Paste */}
                  {qMode === 'ocr' && (
                    <div className="space-y-2.5">
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverOcr(true);
                        }}
                        onDragLeave={() => setDragOverOcr(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverOcr(false);
                          if (e.dataTransfer.files?.length) {
                            void handleOcrFiles(e.dataTransfer.files);
                          }
                        }}
                        className={`rounded-xl border border-dashed p-4 text-center transition-colors ${
                          dragOverOcr
                            ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/35'
                            : 'border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#101318]'
                        }`}
                      >
                        <div className="mx-auto w-10 h-10 rounded-xl bg-white dark:bg-stone-800/90 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-teal-700 dark:text-teal-500 mb-2 shadow-xs">
                          <AnimatedScanIcon scanning={ocrBusy} className="w-5 h-5" />
                        </div>
                        {ocrBusy ? (
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-stone-800 dark:text-stone-200 tabular-nums">
                              Scanning exam pages ({ocrDoneCount}/{ocrQueue.length})…
                            </p>
                            <div className="h-1.5 w-full max-w-[220px] mx-auto rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-teal-700 dark:bg-teal-600 transition-all duration-300"
                                style={{
                                  width: ocrQueue.length
                                    ? `${Math.max(15, Math.round((ocrDoneCount / ocrQueue.length) * 100))}%`
                                    : '30%',
                                }}
                              />
                            </div>
                            <p className="text-[11px] text-stone-500 dark:text-stone-400">
                              Extracting LaTeX formulas, options, answer keys, and diagram boxes.
                            </p>
                          </div>
                        ) : (
                          <>
                            <p className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                              Drop photos or PDFs here, or paste screenshot (Ctrl+V)
                            </p>
                            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                              Supports PNG, JPG, WebP &amp; PDF · extracts LaTeX math and diagram crops.
                            </p>
                          </>
                        )}
                      </div>

                      {ocrQueue.length > 0 && (
                        <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                          {ocrQueue.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#101318] px-2.5 py-2 text-[11px]"
                            >
                              <span className="truncate flex-1 font-medium text-stone-700 dark:text-stone-200">
                                {item.name}
                              </span>
                              {item.status === 'pending' && (
                                <span className="text-stone-400 dark:text-stone-500">Queued</span>
                              )}
                              {item.status === 'running' && (
                                <span className="text-teal-700 dark:text-teal-500 font-semibold">
                                  Scanning…
                                </span>
                              )}
                              {item.status === 'done' && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums">
                                    {item.extracted?.length ?? 0} Qs
                                  </span>
                                  {item.extracted && item.extracted.length > 0 && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => addOcrDirectly(item)}
                                        className="px-2 py-0.5 rounded-md bg-emerald-600 text-white font-semibold text-[10px] hover:bg-emerald-700 cursor-pointer"
                                      >
                                        Add all
                                      </button>
                                      {!item.isPdf && (
                                        <button
                                          type="button"
                                          onClick={() => setWorkbenchItem(item)}
                                          className="px-2 py-0.5 rounded-md bg-teal-700 text-white font-semibold text-[10px] hover:bg-teal-800 cursor-pointer"
                                        >
                                          Review &amp; Crop
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                              {item.status === 'error' && (
                                <div className="flex items-center gap-1.5 text-red-600 dark:text-red-400 font-semibold shrink-0">
                                  <span title={item.error} className="truncate max-w-[120px]">
                                    Failed
                                  </span>
                                  <button
                                    type="button"
                                    className="underline text-teal-700 dark:text-teal-500 cursor-pointer"
                                    onClick={() => void processOcrItem(item, ocrGenerationRef.current)}
                                  >
                                    Retry
                                  </button>
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      <label className={btnP + ' w-full cursor-pointer py-2.5'}>
                        <Upload className="w-4 h-4" />
                        {ocrBusy ? 'Add more pages' : 'Choose exam photos or PDFs'}
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.length) void handleOcrFiles(e.target.files);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <button
                        type="button"
                        className={btnS + ' w-full'}
                        onClick={() => setQMode('list')}
                      >
                        Back to question list
                      </button>
                    </div>
                  )}

                  {/* MANUAL MODE */}
                  {qMode === 'manual' && editQ && (
                    <div className="space-y-2.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[11px] font-semibold text-stone-700 dark:text-stone-300">
                            Question (supports $LaTeX$)
                          </span>
                          <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-500 hover:underline cursor-pointer">
                            <ImageIcon className="w-3 h-3" />
                            {uploadingImg
                              ? 'Uploading…'
                              : editQ.question_diagram_url
                                ? 'Replace diagram'
                                : 'Attach diagram'}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              disabled={uploadingImg}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f)
                                  void uploadDirectQuestionDiagram(f, 'question_diagram_url');
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>

                        {editQ.question_diagram_url && (
                          <div className="mb-2 relative rounded-lg border border-stone-200 dark:border-stone-700 bg-white p-2 flex items-center justify-center">
                            <img
                              src={resolveMediaUrl(editQ.question_diagram_url)}
                              alt="Question diagram"
                              className="max-h-28 object-contain rounded"
                            />
                            <button
                              type="button"
                              onClick={() => setEditQ({ ...editQ, question_diagram_url: null })}
                              className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-white border border-stone-200 flex items-center justify-center text-red-600 cursor-pointer"
                              aria-label="Remove diagram"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        <textarea
                          className={inp + ' min-h-[64px] leading-snug'}
                          value={editQ.question_text}
                          placeholder="Type question stem… use $...$ for math"
                          onChange={(e) =>
                            setEditQ({ ...editQ, question_text: e.target.value })
                          }
                        />
                        {editQ.question_text.includes('$') && (
                          <div className="mt-1 rounded-lg bg-stone-50 dark:bg-[#101318] border border-stone-200 dark:border-stone-800 px-2.5 py-1.5">
                            <MathText
                              text={editQ.question_text}
                              className="text-xs text-stone-900 dark:text-stone-100"
                            />
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[11px] font-semibold text-stone-700 dark:text-stone-300">
                            Options
                          </span>
                          <span className="text-[10px] text-stone-400 dark:text-stone-500">
                            Tap row to select correct answer
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                            const field = `option_${L.toLowerCase()}` as
                              | 'option_a'
                              | 'option_b'
                              | 'option_c'
                              | 'option_d';
                            const selected = editQ.correct_option === L;
                            return (
                              <div
                                key={L}
                                role="button"
                                tabIndex={0}
                                onClick={() => setEditQ({ ...editQ, correct_option: L })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setEditQ({ ...editQ, correct_option: L });
                                  }
                                }}
                                className={`w-full flex items-center gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors ${
                                  selected
                                    ? 'border-emerald-500 dark:border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35'
                                    : 'border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#101318]'
                                }`}
                              >
                                <span
                                  className={`shrink-0 w-6 h-6 rounded-md text-[11px] font-mono font-bold flex items-center justify-center ${
                                    selected
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400'
                                  }`}
                                >
                                  {L}
                                </span>
                                <input
                                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500"
                                  value={editQ[field]}
                                  placeholder={`Option ${L}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    setEditQ({ ...editQ, [field]: e.target.value })
                                  }
                                />
                                <span
                                  className={`shrink-0 w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                    selected
                                      ? 'border-emerald-600 dark:border-emerald-500'
                                      : 'border-stone-300 dark:border-stone-600'
                                  }`}
                                >
                                  {selected ? (
                                    <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-500" />
                                  ) : null}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className={labelReq}>Explanation (optional)</label>
                        <textarea
                          className={inp + ' min-h-[48px] text-xs'}
                          value={editQ.explanation || ''}
                          placeholder="Step-by-step solution shown after submission"
                          onChange={(e) =>
                            setEditQ({ ...editQ, explanation: e.target.value })
                          }
                        />
                      </div>

                      <div className="flex gap-2 pt-0.5">
                        <button
                          type="button"
                          className={btnS + ' flex-1'}
                          onClick={() => {
                            setEditQ(null);
                            setQMode('list');
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={btnP + ' flex-1'}
                          onClick={saveManualQuestion}
                        >
                          <Check className="w-3.5 h-3.5" /> Save question
                        </button>
                      </div>
                    </div>
                  )}

                  {/* JSON MODE */}
                  {qMode === 'json' && (
                    <div className="space-y-2.5">
                      <p className="text-[11px] text-stone-500 dark:text-stone-400">
                        Paste a JSON array with <code className="font-mono">question_text</code>,{' '}
                        <code className="font-mono">option_a..d</code> (or{' '}
                        <code className="font-mono">options[]</code>), and{' '}
                        <code className="font-mono">correct_option</code> (A–D or 0–3).
                      </p>
                      <textarea
                        className={inp + ' min-h-[150px] font-mono text-xs'}
                        value={jsonText}
                        onChange={(e) => setJsonText(e.target.value)}
                        placeholder='[{"question_text":"Find $2+2$","option_a":"3","option_b":"4","option_c":"5","option_d":"6","correct_option":"B"}]'
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={btnS + ' flex-1'}
                          onClick={() => setQMode('list')}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={btnP + ' flex-1'}
                          onClick={handleImportJson}
                        >
                          Import
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: REVIEW */}
              {step === 'review' && (
                <div className="space-y-3">
                  <div className={card + ' p-3.5 space-y-1 text-xs'}>
                    <div className="font-bold text-sm text-stone-900 dark:text-stone-100">
                      {form.title || '(Untitled)'}
                    </div>
                    <div className="text-stone-500 dark:text-stone-400 tabular-nums">
                      {form.delivery_mode === 'telegram' ? 'Telegram Mini App' : 'Website Link'} ·{' '}
                      {form.duration_minutes} min · +{form.positive_marks} / -{form.negative_marks}
                    </div>
                    <div className="pt-1 flex flex-wrap items-center gap-2 text-stone-600 dark:text-stone-300 tabular-nums">
                      <Badge s={form.status} />
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold">
                        {qs.length} questions · {qs.length * form.positive_marks} max marks
                      </span>
                    </div>
                    {form.status === 'scheduled' && form.starts_at && (
                      <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Opens {formatScheduleCompact(form.starts_at)}
                          {form.ends_at ? ` · Auto-submits ${formatScheduleCompact(form.ends_at)}` : ''}
                        </span>
                      </div>
                    )}
                    <div className="pt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                      After close:{' '}
                      <span className="font-semibold text-stone-700 dark:text-stone-200">
                        {form.allow_practice_after_close
                          ? 'Open for unranked practice'
                          : 'Strictly closed'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-[38vh] overflow-y-auto pr-0.5">
                    {qs.map((q, i) => (
                      <div
                        key={q.id}
                        className="border border-stone-200 dark:border-stone-800 rounded-lg p-2.5 text-xs"
                      >
                        <div className="font-mono font-semibold text-stone-400 dark:text-stone-500 text-[10px] mb-1">
                          Q{i + 1}
                        </div>
                        {q.question_diagram_url && (
                          <img
                            src={resolveMediaUrl(q.question_diagram_url)}
                            alt={`Q${i + 1} diagram`}
                            className="max-h-24 object-contain rounded border border-stone-200 dark:border-stone-700 mb-1.5 bg-white p-1"
                          />
                        )}
                        <MathText
                          text={q.question_text}
                          className="font-medium text-stone-900 dark:text-stone-100"
                        />
                        <div className="mt-1.5 space-y-0.5 text-[11px] text-stone-600 dark:text-stone-400">
                          {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                            const text = q[
                              `option_${L.toLowerCase()}` as
                                | 'option_a'
                                | 'option_b'
                                | 'option_c'
                                | 'option_d'
                            ];
                            const isAns = q.correct_option === L;
                            return (
                              <div
                                key={L}
                                className={`flex items-center gap-1.5 ${
                                  isAns
                                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                    : ''
                                }`}
                              >
                                <span className="w-4 h-4 rounded bg-stone-100 dark:bg-stone-800 flex items-center justify-center text-[10px] font-mono font-bold shrink-0">
                                  {L}
                                </span>
                                <MathText text={text || '—'} inline />
                                {isAns && (
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={btnS + ' flex-1'}
                      onClick={() => setStep('questions')}
                    >
                      ← Edit questions
                    </button>
                    <button
                      type="button"
                      className={btnP + ' flex-1'}
                      disabled={saving}
                      onClick={() => void handleSaveExam()}
                    >
                      {saving
                        ? editId
                          ? 'Saving…'
                          : 'Creating…'
                        : editId
                          ? 'Save exam'
                          : 'Create exam'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </Sheet>
      )}

      {/* Centered Share Exam Modal — works reliably across mobile, desktop, and iframes */}
      {shareExam && (
        <ShareExamModal
          exam={shareExam}
          botUsername={botUsername}
          appShortName={appShortName}
          onClose={() => setShareExam(null)}
        />
      )}
    </>
  );
}
