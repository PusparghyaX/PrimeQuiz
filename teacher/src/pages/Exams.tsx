import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  ChevronsDown,
  ChevronsUp,
  Clock,
  Copy,
  Crop,
  Edit3,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Plus,
  Search,
  Send,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, getCachedTeacherSession, resolveMediaUrl, uploadMediaBlob } from '../api';
import { DiagramWorkbench } from '../components/DiagramWorkbench';
import { DiagramCropper } from '../components/DiagramCropper';
import { MathText } from '../components/MathText';
import { ShareExamModal } from '../components/ShareExamModal';
import { AnimatedScanIcon } from '../components/ui/AnimatedIcons';
import { CustomSelect } from '../components/ui/CustomSelect';
import { ActionOverlay, Badge } from '../components/ui/Primitives';
import { ListRowsSkeleton, QuestionRowsSkeleton } from '../components/ui/Skeletons';
import { SchedulePicker } from '../components/ui/SchedulePicker';
import { AsyncButton, BouncySwitch, useAsyncStatus } from '../components/ui/MicroInteractions';
import { Sheet } from '../components/ui/Sheet';
import {
  canSafelyRecoverDraft,
  clearExamWizardDraft,
  loadExamWizardDraft,
  saveExamWizardDraft,
} from '../lib/examDraft';
import { compressDiagramForUpload, MAX_OCR_FILE_BYTES, prepareImageForOcr } from '../lib/image';
import { registerNavigationGuard } from '../lib/navigationGuard';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import {
  bulkDeleteQuestions,
  bulkMoveQuestions,
  bulkUpdateQuestionMarks,
  duplicateQuestionInList,
  findOcrMissingAnswerIndices,
  formatMissingAnswerError,
  isJsonImportDirty,
  isQuestionDraftDirty,
  isQuestionEditingLocked,
  loadExamsFilter,
  resolveExamSaveExpectedUpdatedAt,
  saveExamsFilter,
  shouldApplyDiagramUpload,
  shouldSendQuestionsUpdate,
  type BulkMoveDirection,
  type PersistedExamsStatusFilter,
} from '../lib/questionEditor';
import {
  mapOcrQuestion,
  parseJsonQuestions,
  partitionNewQuestions,
  publishBlocker,
  type NumericIndexingMode,
} from '../lib/questionImport';
import {
  formatRelativeCountdown,
  formatScheduleCompact,
  getDefaultScheduleStart,
  liveStartsAt,
  resolveEffectiveStatus,
  type EffectiveExamStatus,
} from '../lib/schedule';
import {
  deliveryChannelLabel,
  deliveryChannelShortLabel,
  resolveDeliveryChannel,
} from '../lib/delivery';
import {
  buildExamShareLinks,
  buildExamShareMessage,
  getStudentAppOrigin,
  triggerNativeShare,
} from '../lib/share';
import { useEscapeLayer } from '../lib/useModalA11y';
import { renderCroppedDiagramWebp } from '../lib/whiteboardFilter';
import {
  btnD,
  btnP,
  btnS,
  card,
  cardInteractive,
  inp,
} from '../styles/ui';
import type {
  Batch,
  DeliveryChannel,
  DiagramTarget,
  Exam,
  ExamStatus,
  OptionLetter,
  ParsedOcrQuestion,
  Question,
} from '../types';

interface ExamsPageProps {
  teacherId?: string;
  loading?: boolean;
  exams: Exam[];
  batches: Batch[];
  activeBatchId: string;
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
  timezone?: string;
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
  /** Questions from this page were already added; adding again would duplicate. */
  added?: boolean;
}

interface ExamFormState {
  title: string;
  batch_id: string;
  delivery_channel: DeliveryChannel;
  duration_minutes: number;
  positive_marks: number;
  negative_marks: number;
  starts_at: number | null;
  ends_at: number | null;
  allow_multiple_attempts: boolean;
  show_solutions_after: boolean;
  send_tg_receipt: boolean;
  require_roll_in_web: boolean;
  require_account_in_web: boolean;
  allow_practice_after_close: boolean;
  status: ExamStatus;
}

function emptyForm(defaultBatchId: string): ExamFormState {
  return {
    title: '',
    batch_id: defaultBatchId,
    delivery_channel: 'both',
    duration_minutes: 30,
    positive_marks: 4,
    negative_marks: 1,
    starts_at: null,
    ends_at: null,
    allow_multiple_attempts: false,
    show_solutions_after: true,
    send_tg_receipt: true,
    require_roll_in_web: false,
    require_account_in_web: false,
    allow_practice_after_close: true,
    status: 'published',
  };
}

/** Form state from exam data already known on the list, so the edit
 *  sheet can render instantly while questions load from the server. */
function examToForm(exam: Exam): ExamFormState {
  return {
    title: exam.title,
    batch_id: exam.batch_id || '',
    delivery_channel: resolveDeliveryChannel(exam),
    duration_minutes: exam.duration_minutes,
    positive_marks: exam.positive_marks,
    negative_marks: exam.negative_marks,
    starts_at:
      exam.status === 'scheduled'
        ? exam.starts_at ?? getDefaultScheduleStart()
        : exam.starts_at ?? null,
    ends_at: exam.ends_at ?? null,
    allow_multiple_attempts: Boolean(exam.allow_multiple_attempts),
    show_solutions_after: Boolean(exam.show_solutions_after),
    send_tg_receipt: Boolean(exam.send_tg_receipt),
    require_roll_in_web: Boolean(exam.require_roll_in_web),
    require_account_in_web: Boolean(exam.require_account_in_web),
    allow_practice_after_close: exam.allow_practice_after_close !== 0,
    status: exam.status,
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

/** Compact wizard field label (11.5px, 4px gap) - denser than labelReq. */
const wizLabel = 'block text-[12.5px] font-medium leading-tight text-[var(--ink-2)] mb-1';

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
  teacherId,
  loading = false,
  exams,
  batches,
  activeBatchId,
  botUsername,
  appShortName,
  studentAppUrl,
  studentAppUrlConfigured,
  timezone,
  onRefresh,
}: ExamsPageProps) {
  const resolvedTeacherId =
    teacherId || getCachedTeacherSession()?.teacher.id || 'default';
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFromPersisted = (
    val: PersistedExamsStatusFilter
  ): 'all' | 'LIVE' | 'SCHEDULED' | 'DRAFT' | 'ENDED' => {
    if (val === 'published') return 'LIVE';
    if (val === 'scheduled') return 'SCHEDULED';
    if (val === 'draft') return 'DRAFT';
    if (val === 'closed') return 'ENDED';
    return 'all';
  };
  const statusToPersisted = (
    val: 'all' | 'LIVE' | 'SCHEDULED' | 'DRAFT' | 'ENDED'
  ): PersistedExamsStatusFilter => {
    if (val === 'LIVE') return 'published';
    if (val === 'SCHEDULED') return 'scheduled';
    if (val === 'DRAFT') return 'draft';
    if (val === 'ENDED') return 'closed';
    return 'all';
  };
  const initialFilter = useMemo(
    () => loadExamsFilter(resolvedTeacherId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedTeacherId]
  );
  const [search, setSearch] = useState(() => initialFilter.search);
  const [statusFilter, setStatusFilter] = useState<'all' | 'LIVE' | 'SCHEDULED' | 'DRAFT' | 'ENDED'>(
    () => statusFromPersisted(initialFilter.statusFilter)
  );
  const [viewMode, setViewMode] = useState<'table' | 'grid'>(() => initialFilter.viewMode);
  const [shareExam, setShareExam] = useState<Exam | null>(null);
  const [duplicatingExamId, setDuplicatingExamId] = useState<string | null>(null);
  const [selectedQIds, setSelectedQIds] = useState<Set<string>>(() => new Set());
  const [bulkMarks, setBulkMarks] = useState('');
  const [bulkNeg, setBulkNeg] = useState('');
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);

  useEffect(() => {
    saveExamsFilter(resolvedTeacherId, {
      search,
      statusFilter: statusToPersisted(statusFilter),
      viewMode,
    });
  }, [resolvedTeacherId, search, statusFilter, viewMode]);

  // Sheet wizard state (3-step flow: Info -> Questions -> Review)
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState<number | null>(null);
  const [initialEffectiveStatus, setInitialEffectiveStatus] =
    useState<EffectiveExamStatus | null>(null);
  const [editingHasSubmissions, setEditingHasSubmissions] = useState(false);
  const [step, setStep] = useState<'info' | 'questions' | 'review'>('info');
  const [infoTab, setInfoTab] = useState<'details' | 'schedule'>('details');
  const [form, setForm] = useState<ExamFormState>(() => emptyForm(activeBatchId));
  const [qs, setQs] = useState<Question[]>([]);
  const [qMode, setQMode] = useState<'list' | 'ocr' | 'manual' | 'json'>('list');
  const [editQ, setEditQ] = useState<Question | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [jsonNumericMode, setJsonNumericMode] = useState<NumericIndexingMode>('auto');

  // OCR Multi-file Queue + Split-Pane Workbench
  const [ocrQueue, setOcrQueue] = useState<OcrQueueItem[]>([]);
  const [workbenchItem, setWorkbenchItem] = useState<OcrQueueItem | null>(null);
  const [dragOverOcr, setDragOverOcr] = useState(false);
  const [addingOcrId, setAddingOcrId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [showSaveConflict, setShowSaveConflict] = useState(false);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [expectedQuestionCount, setExpectedQuestionCount] = useState(0);
  const [visibleQuestionCount, setVisibleQuestionCount] = useState(0);
  const saveStatus = useAsyncStatus();
  const [busyLabel, setBusyLabel] = useState('Saving…');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [cropTarget, setCropTarget] = useState<{
    field: 'question_diagram_url' | 'option_a_diagram_url' | 'option_b_diagram_url' | 'option_c_diagram_url' | 'option_d_diagram_url';
    url: string;
    label: string;
  } | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingExamId, setDeletingExamId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const editLoadSeqRef = useRef(0);
  const editAbortRef = useRef<AbortController | null>(null);
  // Snapshot of form+questions when the wizard opened, for dirty checking.
  const initialSnapshotRef = useRef<string>('');
  const initialQuestionsSnapshotRef = useRef<string>('[]');
  const initialEditQRef = useRef<Question | null>(null);
  // Session token guarding async diagram uploads against writing into another question (Issue 5).
  const editorSessionRef = useRef(0);
  const currentEditQIdRef = useRef<string | null>(null);
  currentEditQIdRef.current = editQ?.id ?? null;
  const formRef = useRef(form);
  formRef.current = form;
  const bumpEditorSession = () => {
    editorSessionRef.current += 1;
  };
  // OCR cancellation: bumping the generation invalidates in-flight work.
  const ocrGenerationRef = useRef(0);
  const ocrAbortRef = useRef<Set<AbortController>>(new Set());

  const cancelOcr = () => {
    ocrGenerationRef.current += 1;
    ocrAbortRef.current.forEach((c) => c.abort());
    ocrAbortRef.current.clear();
  };

  useEffect(() => {
    return () => {
      editAbortRef.current?.abort();
    };
  }, []);

  const startCreate = async () => {
    cancelOcr();
    bumpEditorSession();
    const initialForm = emptyForm(activeBatchId);
    const savedDraft = loadExamWizardDraft<ExamFormState>(resolvedTeacherId, null);
    if (savedDraft && !savedDraft.editId) {
      const restore = await confirmAsync(
        `Restore your unsaved draft${savedDraft.form.title ? ` ("${savedDraft.form.title}")` : ''} with ${savedDraft.questions.length} question${savedDraft.questions.length === 1 ? '' : 's'}?`,
        {
          title: 'Unsaved exam draft found',
          confirmText: 'Restore draft',
          cancelText: 'Start fresh',
        }
      );
      if (restore) {
        const stepIds = ['info', 'questions', 'review'] as const;
        initialSnapshotRef.current = JSON.stringify({ form: initialForm, qs: [] });
        initialQuestionsSnapshotRef.current = JSON.stringify([]);
        initialEditQRef.current = null;
        setEditId(null);
        setLoadedUpdatedAt(null);
        setInitialEffectiveStatus(null);
        setEditingHasSubmissions(false);
        setForm({ ...initialForm, ...savedDraft.form });
        setQs(savedDraft.questions);
        setStep(stepIds[savedDraft.step] ?? 'info');
        setInfoTab('details');
        setQMode('list');
        setEditQ(null);
        setSelectedQIds(new Set());
        setDraftSavedAt(savedDraft.savedAt);
        setJsonText('');
        setJsonNumericMode('auto');
        setOcrQueue([]);
        setWorkbenchItem(null);
        setOpen(true);
        return;
      }
      clearExamWizardDraft(resolvedTeacherId, null);
    }

    initialSnapshotRef.current = JSON.stringify({ form: initialForm, qs: [] });
    initialQuestionsSnapshotRef.current = JSON.stringify([]);
    initialEditQRef.current = null;
    setEditId(null);
    setLoadedUpdatedAt(null);
    setInitialEffectiveStatus(null);
    setEditingHasSubmissions(false);
    setForm(initialForm);
    setQs([]);
    setSelectedQIds(new Set());
    setDraftSavedAt(null);
    setStep('info');
    setInfoTab('details');
    setQMode('list');
    setEditQ(null);
    setJsonText('');
    setJsonNumericMode('auto');
    setOcrQueue([]);
    setWorkbenchItem(null);
    setOpen(true);
  };

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      void startCreate();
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
    if (effective === 'DRAFT') {
      void startEdit(exam, 'details');
      return;
    }
    const nextStatus: ExamStatus = effective === 'LIVE' ? 'closed' : 'published';
    if (nextStatus === 'published' && effective === 'ENDED') {
      const ok = await confirmAsync(
        `Reopen "${exam.title}" for new attempts starting now?`,
        { title: 'Reopen ended exam', confirmText: 'Reopen Live' }
      );
      if (!ok) return;
    }
    setTogglingId(exam.id);
    try {
      if (nextStatus === 'published') {
        // Reopening must not put placeholder/incomplete questions live.
        const data = await apiRequest<{ questions: Question[] }>(
          `/api/teacher/exams/${exam.id}`
        );
        const loaded = data.questions || [];
        const badIdx = loaded.findIndex((q) => publishBlocker(q));
        if (loaded.length === 0 || badIdx >= 0) {
          toastError(
            loaded.length === 0
              ? 'Add at least one question before making this exam Live'
              : `Question ${badIdx + 1} is incomplete (${publishBlocker(loaded[badIdx])}) - fix it before making this exam Live`
          );
          void startEdit(exam, 'details');
          return;
        }
      }
      await apiRequest(`/api/teacher/exams/${exam.id}`, {
        method: 'PUT',
        body: JSON.stringify(
          nextStatus === 'published'
            ? {
                status: 'published',
                reopen: effective === 'ENDED',
                starts_at: liveStartsAt(
                  exam.starts_at,
                  exam.ends_at,
                  exam.duration_minutes
                ),
                ends_at: null,
              }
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
    editAbortRef.current?.abort();
    const controller = new AbortController();
    editAbortRef.current = controller;
    const seq = ++editLoadSeqRef.current;
    // Open the sheet instantly with exam data already known from the list.
    // Only the questions come from the server, so only that area loads.
    cancelOcr();
    bumpEditorSession();
    const seedForm = examToForm(exam);
    const seedFormJson = JSON.stringify(seedForm);
    initialSnapshotRef.current = JSON.stringify({ form: seedForm, qs: [] });
    initialQuestionsSnapshotRef.current = JSON.stringify([]);
    initialEditQRef.current = null;
    setEditId(exam.id);
    setLoadedUpdatedAt(exam.updated_at ?? null);
    setInitialEffectiveStatus(resolveEffectiveStatus(exam));
    setEditingHasSubmissions(
      isQuestionEditingLocked({
        attempt_count: exam.attempt_count ?? 0,
        practice_count: exam.practice_count ?? 0,
        active_attempt_count: exam.active_attempt_count ?? 0,
      })
    );
    setForm(seedForm);
    setQs([]);
    setSelectedQIds(new Set());
    setDraftSavedAt(null);
    setExpectedQuestionCount(exam.question_count ?? 0);
    setVisibleQuestionCount(0);
    setStep('info');
    setInfoTab(initialTab);
    setQMode('list');
    setEditQ(null);
    setJsonText('');
    setJsonNumericMode('auto');
    setOcrQueue([]);
    setWorkbenchItem(null);
    setLoadingQuestions(true);
    setOpen(true);
    try {
      const data = await apiRequest<{ exam: Exam; questions: Question[] }>(
        `/api/teacher/exams/${exam.id}`,
        { signal: controller.signal }
      );
      if (seq !== editLoadSeqRef.current) return;
      const loadedQuestions = data.questions || [];
      const loadedForm = examToForm(data.exam);
      const locked = isQuestionEditingLocked({
        attempt_count: Math.max(exam.attempt_count ?? 0, data.exam.attempt_count ?? 0),
        practice_count: Math.max(exam.practice_count ?? 0, data.exam.practice_count ?? 0),
        active_attempt_count: Math.max(
          exam.active_attempt_count ?? 0,
          data.exam.active_attempt_count ?? 0
        ),
      });
      setLoadedUpdatedAt(data.exam.updated_at ?? null);
      setInitialEffectiveStatus(resolveEffectiveStatus(data.exam));
      setEditingHasSubmissions(locked);
      initialSnapshotRef.current = JSON.stringify({
        form: loadedForm,
        qs: loadedQuestions,
      });
      initialQuestionsSnapshotRef.current = JSON.stringify(loadedQuestions);
      // Keep edits typed while questions were loading.
      if (JSON.stringify(formRef.current) === seedFormJson) {
        setForm(loadedForm);
      }
      setQs(loadedQuestions);
      setExpectedQuestionCount(loadedQuestions.length);
      setVisibleQuestionCount(0);

      // Safe draft recovery for existing exams: never overwrite newer server work.
      const savedDraft = loadExamWizardDraft<ExamFormState>(resolvedTeacherId, data.exam.id);
      if (savedDraft) {
        if (!canSafelyRecoverDraft(savedDraft, data.exam.updated_at)) {
          clearExamWizardDraft(resolvedTeacherId, data.exam.id);
        } else {
          const restore = await confirmAsync(
            `Restore your unsaved changes for "${data.exam.title}" from this device?`,
            {
              title: 'Unsaved exam edits found',
              confirmText: 'Restore edits',
              cancelText: 'Keep saved',
            }
          );
          if (seq !== editLoadSeqRef.current) return;
          if (restore) {
            const stepIds = ['info', 'questions', 'review'] as const;
            setForm({ ...loadedForm, ...savedDraft.form });
            if (!locked) {
              setQs(savedDraft.questions);
              setExpectedQuestionCount(savedDraft.questions.length);
            }
            setStep(stepIds[savedDraft.step] ?? 'info');
            setDraftSavedAt(savedDraft.savedAt);
          } else {
            clearExamWizardDraft(resolvedTeacherId, data.exam.id);
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (seq === editLoadSeqRef.current) {
        toastError(err instanceof Error ? err.message : 'Failed to load questions');
        if (JSON.stringify(formRef.current) === seedFormJson) {
          setOpen(false);
        }
      }
    } finally {
      if (seq === editLoadSeqRef.current) {
        setLoadingQuestions(false);
      }
    }
  };

  const duplicateExam = async (exam: Exam) => {
    if (duplicatingExamId || deletingExamId || saving) return;
    setDuplicatingExamId(exam.id);
    try {
      const res = await apiRequest<{ exam: Exam }>(
        `/api/teacher/exams/${encodeURIComponent(exam.id)}/duplicate`,
        { method: 'POST' }
      );
      toastSuccess(`Duplicated as "${res.exam.title}" (draft)`);
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to duplicate exam');
    } finally {
      setDuplicatingExamId(null);
    }
  };

  const deleteExam = async (exam: Exam) => {
    if (deletingExamId || saving) return;
    const ok = await confirmAsync(
      `Delete "${exam.title}" and all its questions & student attempts?`,
      { title: 'Delete exam', confirmText: 'Delete', danger: true }
    );
    if (!ok) return;
    setDeletingExamId(exam.id);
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
      setDeletingExamId(null);
      setSaving(false);
    }
  };

  const handleCardShare = async (exam: Exam) => {
    const links = buildExamShareLinks(
      exam,
      getStudentAppOrigin(
        window.location.origin,
        undefined,
        studentAppUrl,
        studentAppUrlConfigured
      ),
      botUsername,
      appShortName
    );
    const fullMessage = buildExamShareMessage(exam, links, timezone);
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
  const statusCounts = useMemo(() => {
    const counts = { all: 0, LIVE: 0, SCHEDULED: 0, DRAFT: 0, ENDED: 0 };
    for (const e of exams) {
      if (activeBatchId && e.batch_id !== activeBatchId) continue;
      counts.all += 1;
      const eff = resolveEffectiveStatus(e);
      counts[eff] += 1;
    }
    return counts;
  }, [exams, activeBatchId]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return exams.filter((e) => {
      if (activeBatchId && e.batch_id !== activeBatchId) return false;
      if (statusFilter !== 'all' && resolveEffectiveStatus(e) !== statusFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.public_code.toLowerCase().includes(q) ||
        (e.batch_name || '').toLowerCase().includes(q)
      );
    });
  }, [exams, activeBatchId, statusFilter, deferredSearch]);

  const activeBatchName = useMemo(
    () => batches.find((b) => b.id === activeBatchId)?.name || '',
    [batches, activeBatchId]
  );

  const isDirty =
    open &&
    (JSON.stringify({ form, qs }) !== initialSnapshotRef.current ||
      ocrQueue.some((i) => i.status === 'pending' || i.status === 'running' || i.status === 'done') ||
      isJsonImportDirty(jsonText) ||
      isQuestionDraftDirty(initialEditQRef.current, editQ));

  // Render loaded questions progressively in small batches so a
  // 100 question exam appears one batch at a time without jank.
  useEffect(() => {
    if (!open || loadingQuestions) return;
    if (step !== 'questions' && step !== 'review') return;
    if (visibleQuestionCount >= qs.length) return;
    const timer = window.setTimeout(
      () => setVisibleQuestionCount((v) => Math.min(qs.length, v + 12)),
      visibleQuestionCount === 0 ? 0 : 60
    );
    return () => window.clearTimeout(timer);
  }, [open, loadingQuestions, step, qs.length, visibleQuestionCount]);

  const closeSheet = async () => {
    if (isDirty) {
      const ok = await confirmAsync(
        'You have unsaved changes in this exam. Discard them and close?',
        { title: 'Discard unsaved changes?', confirmText: 'Discard', danger: true }
      );
      if (!ok) return;
    }
    clearExamWizardDraft(resolvedTeacherId, editId);
    setDraftSavedAt(null);
    setSelectedQIds(new Set());
    cancelOcr();
    bumpEditorSession();
    editAbortRef.current?.abort();
    editLoadSeqRef.current += 1;
    setLoadingQuestions(false);
    initialEditQRef.current = null;
    setEditQ(null);
    setJsonText('');
    setJsonNumericMode('auto');
    setWorkbenchItem(null);
    setOpen(false);
  };

  // Layered Escape: closing DiagramWorkbench takes priority over closing the outer wizard Sheet.
  useEscapeLayer(open && Boolean(workbenchItem), () => {
    setWorkbenchItem(null);
  });

  // Protect sidebar/bottom-nav navigation while the wizard has unsaved work.
  useEffect(() => {
    if (!isDirty) return;
    return registerNavigationGuard(async () => {
      const ok = await confirmAsync(
        'You have unsaved changes in this exam. Discard them and leave this page?',
        { title: 'Discard unsaved changes?', confirmText: 'Discard & leave', danger: true }
      );
      if (ok) {
        clearExamWizardDraft(resolvedTeacherId, editId);
        setDraftSavedAt(null);
      }
      return ok;
    });
  }, [isDirty, editId, resolvedTeacherId]);

  // Debounced wizard draft autosave scoped by account and exam ID.
  useEffect(() => {
    if (!open || !isDirty || loadingQuestions) return;
    const stepIdx = step === 'info' ? 0 : step === 'questions' ? 1 : 2;
    const timer = window.setTimeout(() => {
      saveExamWizardDraft(resolvedTeacherId, {
        editId,
        baseUpdatedAt: loadedUpdatedAt,
        step: stepIdx,
        form,
        questions: qs,
      });
      setDraftSavedAt(Date.now());
    }, 600);
    return () => window.clearTimeout(timer);
  }, [open, editId, loadedUpdatedAt, loadingQuestions, isDirty, step, form, qs, resolvedTeacherId]);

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

  /**
   * Append imported questions, dropping exact duplicates (re-adding the
   * same OCR page or JSON import) and reporting what was skipped /
   * still needs fixing. Returns how many were actually added.
   */
  const appendImportedQuestions = (
    incoming: Question[],
    notes: string[] = []
  ): number => {
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return 0;
    }
    const { added, duplicates } = partitionNewQuestions(qs, incoming);
    if (added.length > 0) setQs((prev) => [...prev, ...added]);
    const allNotes = [...notes];
    if (duplicates > 0) {
      allNotes.push(
        `${duplicates} duplicate question${duplicates === 1 ? '' : 's'} skipped`
      );
    }
    const incomplete = added.filter((q) => publishBlocker(q)).length;
    if (incomplete > 0) {
      allNotes.push(
        `${incomplete} question${incomplete === 1 ? '' : 's'} need fixing (missing option or answer) before publishing`
      );
    }
    if (added.length > 0) {
      toastSuccess(
        `Added ${added.length} question${added.length === 1 ? '' : 's'} to exam`,
        allNotes.length > 0 ? allNotes.join(' · ') : undefined
      );
    } else {
      toastError(
        allNotes.length > 0
          ? `No new questions added - ${allNotes.join(' · ')}`
          : 'No new questions added'
      );
    }
    return added.length;
  };

  const markOcrItemAdded = (itemId: string) =>
    setOcrQueue((prev) =>
      prev.map((x) => (x.id === itemId ? { ...x, added: true } : x))
    );

  const updateOcrItemQuestionAnswer = (
    itemId: string,
    qIdx: number,
    letter: OptionLetter
  ) => {
    setOcrQueue((prev) =>
      prev.map((x) => {
        if (x.id !== itemId || !x.extracted) return x;
        const nextExtracted = x.extracted.map((q, idx) =>
          idx === qIdx ? { ...q, correct_option: letter } : q
        );
        return { ...x, extracted: nextExtracted };
      })
    );
  };

  const addOcrDirectly = async (item: OcrQueueItem) => {
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return;
    }
    if (item.added || addingOcrId === item.id) return;
    const extracted = item.extracted || [];
    if (extracted.length === 0) return;
    const missingAnswers = findOcrMissingAnswerIndices(extracted);
    if (missingAnswers.length > 0) {
      toastError(formatMissingAnswerError(missingAnswers));
      if (!item.isPdf) {
        setWorkbenchItem(item);
      }
      return;
    }

    const hasDiagrams = extracted.some((q) => q.diagrams.length > 0);
    if (!hasDiagrams || item.isPdf || !item.pageDataUrl) {
      const notes =
        item.isPdf && hasDiagrams
          ? ['PDF diagrams cannot be auto-cropped; attach them via Edit if needed']
          : [];
      appendImportedQuestions(
        extracted.map((q) => mapOcrQuestion(q)),
        notes
      );
      markOcrItemAdded(item.id);
      setQMode('list');
      return;
    }

    // Check for duplicate diagram targets before uploading crops.
    for (let i = 0; i < extracted.length; i++) {
      const seen = new Set<DiagramTarget>();
      for (const box of extracted[i].diagrams) {
        if (seen.has(box.target)) {
          toastError(
            `Question ${i + 1} has multiple diagrams assigned to ${box.target}. Review & Crop before adding.`
          );
          setWorkbenchItem(item);
          return;
        }
        seen.add(box.target);
      }
    }

    setAddingOcrId(item.id);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode scanned page image'));
        el.src = item.pageDataUrl!;
      });

      const urlsByQuestion: Array<Partial<Record<DiagramTarget, string>>> = extracted.map(
        () => ({})
      );
      const tasks: Array<{ qIdx: number; target: DiagramTarget; box_2d: [number, number, number, number] }> = [];
      extracted.forEach((q, qIdx) => {
        q.diagrams.forEach((box) => {
          tasks.push({ qIdx, target: box.target, box_2d: box.box_2d });
        });
      });

      let cursor = 0;
      const CONCURRENCY = Math.min(4, tasks.length);
      await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
          while (cursor < tasks.length) {
            const t = tasks[cursor++];
            const { dataUrl } = await renderCroppedDiagramWebp(img, t.box_2d, {
              whiteboardFilter: true,
              quality: 0.88,
            });
            const uploaded = await apiRequest<{ url: string }>('/api/teacher/media/upload', {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            });
            urlsByQuestion[t.qIdx][t.target] = uploaded.url;
          }
        })
      );

      appendImportedQuestions(
        extracted.map((q, idx) => mapOcrQuestion(q, urlsByQuestion[idx])),
        tasks.length > 0
          ? [`Uploaded ${tasks.length} cropped diagram${tasks.length === 1 ? '' : 's'}`]
          : []
      );
      markOcrItemAdded(item.id);
      setQMode('list');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to upload cropped diagrams');
    } finally {
      setAddingOcrId(null);
    }
  };

  const handleOcrFiles = async (fileList: FileList | File[]) => {
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return;
    }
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
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return;
    }
    bumpEditorSession();
    const fresh = emptyQuestion();
    initialEditQRef.current = { ...fresh };
    setEditQ(fresh);
    setQMode('manual');
  };

  const openManualEdit = (q: Question) => {
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return;
    }
    bumpEditorSession();
    initialEditQRef.current = { ...q };
    setEditQ({ ...q });
    setQMode('manual');
  };

  const saveManualQuestion = () => {
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return;
    }
    if (!editQ) return;
    if (!editQ.question_text.trim() && !editQ.question_diagram_url?.trim()) {
      toastError('Question text or a question diagram is required');
      return;
    }
    const emptyOption = (['A', 'B', 'C', 'D'] as OptionLetter[]).find((L) => {
      const lower = L.toLowerCase();
      const txt = editQ[`option_${lower}` as 'option_a'].trim();
      const diag = editQ[`option_${lower}_diagram_url` as 'option_a_diagram_url'];
      return !txt && !String(diag || '').trim();
    });
    if (emptyOption) {
      toastError(`Option ${emptyOption} text or diagram is required`);
      return;
    }
    const placeholderOption = (['A', 'B', 'C', 'D'] as OptionLetter[]).find(
      (L) =>
        editQ[`option_${L.toLowerCase()}` as 'option_a'].trim().toLowerCase() ===
        `option ${L.toLowerCase()}`
    );
    if (placeholderOption) {
      toastError(
        `Option ${placeholderOption} is still placeholder text - enter the real option`
      );
      return;
    }
    if (!['A', 'B', 'C', 'D'].includes(editQ.correct_option)) {
      toastError('Select the correct answer option (A-D)');
      return;
    }
    bumpEditorSession();
    setQs((prev) => {
      const exists = prev.some((x) => x.id === editQ.id);
      if (exists) return prev.map((x) => (x.id === editQ.id ? editQ : x));
      return [...prev, editQ];
    });
    initialEditQRef.current = null;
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
    if (!editQ || editingHasSubmissions) return;
    const capturedSession = editorSessionRef.current;
    const capturedQuestionId = editQ.id;
    setUploadingImg(true);
    try {
      const compressed = await compressDiagramForUpload(file, file.name || 'diagram.webp');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read diagram'));
        reader.readAsDataURL(compressed.blob);
      });
      const uploaded = await apiRequest<{ url: string }>('/api/teacher/media/upload', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      // Discard late upload responses if the teacher switched questions or closed the editor (Issue 5).
      if (
        !shouldApplyDiagramUpload({
          capturedSession,
          currentSession: editorSessionRef.current,
          capturedQuestionId,
          currentQuestionId: currentEditQIdRef.current,
        })
      ) {
        toastError('Diagram upload discarded because you left the question');
        return;
      }
      // Functional update: don't revert edits typed while uploading.
      setEditQ((prev) =>
        prev && prev.id === capturedQuestionId ? { ...prev, [field]: uploaded.url } : prev
      );
      toastSuccess('Diagram uploaded');
    } catch (err) {
      if (
        shouldApplyDiagramUpload({
          capturedSession,
          currentSession: editorSessionRef.current,
          capturedQuestionId,
          currentQuestionId: currentEditQIdRef.current,
        })
      ) {
        toastError(err instanceof Error ? err.message : 'Diagram upload failed');
      }
    } finally {
      setUploadingImg(false);
    }
  };

  const uploadCroppedDiagram = async (blob: Blob) => {
    if (!editQ || !cropTarget || editingHasSubmissions) return;
    const field = cropTarget.field;
    const capturedSession = editorSessionRef.current;
    const capturedQuestionId = editQ.id;
    setUploadingImg(true);
    try {
      const uploaded = await uploadMediaBlob(blob);
      if (
        !shouldApplyDiagramUpload({
          capturedSession,
          currentSession: editorSessionRef.current,
          capturedQuestionId,
          currentQuestionId: currentEditQIdRef.current,
        })
      ) {
        toastError('Crop discarded because you left the question');
        return;
      }
      setEditQ((prev) =>
        prev && prev.id === capturedQuestionId ? { ...prev, [field]: uploaded.url } : prev
      );
      // Cropper shows the floating done pill, floats up, then closes itself.
    } finally {
      setUploadingImg(false);
    }
  };

  const jsonPreview = useMemo(() => {
    const trimmed = jsonText.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : parsed?.questions;
      if (!Array.isArray(list) || list.length === 0) return null;
      return parseJsonQuestions(list, { numericMode: jsonNumericMode });
    } catch {
      return null;
    }
  }, [jsonText, jsonNumericMode]);

  const handleImportJson = () => {
    if (editingHasSubmissions) {
      toastError('Questions are locked because students have submitted or are currently attempting this exam');
      return;
    }
    try {
      const parsed = JSON.parse(jsonText);
      const list = Array.isArray(parsed) ? parsed : parsed.questions;
      if (!Array.isArray(list) || list.length === 0) {
        toastError('Paste a JSON array of questions');
        return;
      }
      const result = parseJsonQuestions(list, { numericMode: jsonNumericMode });
      if (result.questions.length === 0) {
        toastError('No valid questions found in JSON');
        return;
      }
      if (
        result.hasNumericAnswers &&
        jsonNumericMode === 'auto' &&
        (result.ambiguousIndexing || result.contradictoryIndexing)
      ) {
        toastError(
          result.contradictoryIndexing
            ? 'JSON mixes 0 and 4 numeric answers. Choose 0-indexed or 1-indexed below before importing.'
            : 'Numeric answers 1-3 are ambiguous. Choose 0-indexed (0=A..3=D) or 1-indexed (1=A..4=D) below before importing.'
        );
        return;
      }
      const notes: string[] = [];
      if (result.skipped > 0) notes.push(`${result.skipped} skipped (no question text or diagram)`);
      if (result.oneIndexedAnswers) {
        notes.push('numeric answers read as 1-4 (1 = A)');
      }
      if (result.missingAnswers > 0) {
        notes.push(
          `${result.missingAnswers} answer(s) missing or invalid - select the correct answer before publishing`
        );
      }
      if (result.emptyOptions > 0) {
        notes.push(`${result.emptyOptions} empty option(s) to fill in`);
      }
      appendImportedQuestions(result.questions, notes);
      setJsonText('');
      setJsonNumericMode('auto');
      setQMode('list');
    } catch {
      toastError('Invalid JSON format');
    }
  };

  const handleSaveExam = async (overrideExpectedUpdatedAt?: number) => {
    if (loadingQuestions) {
      toastError('Questions are still loading');
      return;
    }
    if (!form.title.trim()) {
      saveStatus.setTransient('error');
      toastError('Exam title is required');
      setStep('info');
      setInfoTab('details');
      return;
    }
    if (form.status === 'scheduled') {
      if (!form.starts_at) {
        saveStatus.setTransient('error');
        toastError('Select a start date & time for the scheduled exam');
        setStep('info');
        setInfoTab('schedule');
        return;
      }
      if (form.ends_at && form.ends_at <= form.starts_at) {
        saveStatus.setTransient('error');
        toastError('Close time must be later than start time');
        setStep('info');
        setInfoTab('schedule');
        return;
      }
    }
    if (form.status === 'published' || form.status === 'scheduled') {
      if (qs.length === 0) {
        saveStatus.setTransient('error');
        toastError('Add at least one question before publishing - or save as Draft');
        setStep('questions');
        return;
      }
      const incomplete = qs.findIndex((q) => publishBlocker(q));
      if (incomplete >= 0) {
        saveStatus.setTransient('error');
        toastError(
          `Question ${incomplete + 1} cannot go live: ${publishBlocker(qs[incomplete])}`
        );
        setStep('questions');
        setQMode('list');
        return;
      }
    }
    if (isJsonImportDirty(jsonText)) {
      // Pasted JSON that was never imported would be discarded by saving.
      saveStatus.setTransient('error');
      toastError('Import the pasted JSON questions first, or clear the JSON box');
      setStep('questions');
      setQMode('json');
      return;
    }
    const questionsChanged =
      !editId || JSON.stringify(qs) !== initialQuestionsSnapshotRef.current;
    if (editId && editingHasSubmissions && questionsChanged) {
      // Question mutation is disabled while locked, so changed questions
      // here mean the lock landed after editing. Saving metadata alone
      // would silently drop the question changes: stop before any write.
      saveStatus.setTransient('error');
      toastError(
        'Questions are locked because students have submitted or are currently attempting this exam. Nothing was saved.'
      );
      setStep('questions');
      setQMode('list');
      return;
    }
    const willSendQuestions = shouldSendQuestionsUpdate({
      isNewExam: !editId,
      hasSubmissions: editingHasSubmissions,
      questionsChanged,
    });
    if (willSendQuestions && qs.length > 0) {
      const missingKeyIdx = qs.findIndex(
        (q) => !['A', 'B', 'C', 'D'].includes(q.correct_option)
      );
      if (missingKeyIdx >= 0) {
        saveStatus.setTransient('error');
        toastError(`Select the correct answer (A-D) for Question ${missingKeyIdx + 1}`);
        setStep('questions');
        setQMode('list');
        return;
      }
    }
    const isReopeningEnded =
      Boolean(editId) &&
      initialEffectiveStatus === 'ENDED' &&
      form.status === 'published';
    if (isReopeningEnded) {
      const confirmed = await confirmAsync(
        `Reopen "${form.title}" for new attempts starting now?`,
        { title: 'Reopen ended exam', confirmText: 'Reopen Live' }
      );
      if (!confirmed) return;
    }

    setBusyLabel(editId ? 'Saving exam…' : 'Creating exam…');
    setSaving(true);
    saveStatus.setStatus('loading');
    let createdThisAttempt = false;
    let questionsSavedThisAttempt = false;
    try {
      const payload = {
        ...form,
        delivery_mode: form.delivery_channel,
        batch_id: form.batch_id || null,
        starts_at:
          form.status === 'scheduled'
            ? form.starts_at
            : form.status === 'published'
              ? liveStartsAt(form.starts_at, form.ends_at, form.duration_minutes)
              : null,
        ends_at: form.status === 'scheduled' ? form.ends_at : null,
      };
      let examId = editId;
      let savedExam: Exam;

      if (examId) {
        let questionsSavedUpdatedAt: number | null = null;
        if (willSendQuestions) {
          const fresh = await apiRequest<{ exam: Exam }>(`/api/teacher/exams/${examId}`);
          if (isQuestionEditingLocked(fresh.exam)) {
            setEditingHasSubmissions(true);
            throw new Error(
              'Questions are now locked because a student has submitted or is currently attempting this exam. Nothing was saved.'
            );
          }
          const qRes = await apiRequest<{ exam_updated_at?: number }>(
            `/api/teacher/exams/${examId}/questions`,
            {
              method: 'PUT',
              body: JSON.stringify({
                questions: qs,
                expected_updated_at: overrideExpectedUpdatedAt ?? loadedUpdatedAt ?? undefined,
              }),
            }
          );
          questionsSavedUpdatedAt =
            typeof qRes.exam_updated_at === 'number' ? qRes.exam_updated_at : null;
          if (questionsSavedUpdatedAt !== null) setLoadedUpdatedAt(questionsSavedUpdatedAt);
          questionsSavedThisAttempt = true;
          initialQuestionsSnapshotRef.current = JSON.stringify(qs);
        }
        const res = await apiRequest<{ exam: Exam }>(`/api/teacher/exams/${examId}`, {
          method: 'PUT',
          body: JSON.stringify({
            ...payload,
            reopen: isReopeningEnded,
            expected_updated_at: resolveExamSaveExpectedUpdatedAt(
              overrideExpectedUpdatedAt ?? loadedUpdatedAt,
              questionsSavedUpdatedAt
            ),
          }),
        });
        savedExam = res.exam;
      } else {
        const res = await apiRequest<{ exam: Exam }>('/api/teacher/exams', {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            questions: qs,
          }),
        });
        savedExam = res.exam;
        examId = savedExam.id;
        createdThisAttempt = true;
        questionsSavedThisAttempt = true;
        setEditId(savedExam.id);
      }

      if (typeof savedExam.updated_at === 'number') setLoadedUpdatedAt(savedExam.updated_at);
      clearExamWizardDraft(resolvedTeacherId, null);
      clearExamWizardDraft(resolvedTeacherId, examId);
      setDraftSavedAt(null);
      setSelectedQIds(new Set());
      toastSuccess(createdThisAttempt ? 'Exam created' : 'Exam updated');
      saveStatus.setTransient('success');
      initialSnapshotRef.current = JSON.stringify({ form, qs });
      initialQuestionsSnapshotRef.current = JSON.stringify(qs);
      setJsonText('');
      setJsonNumericMode('auto');
      cancelOcr();
      setOpen(false);
      setShareExam(savedExam);
      onRefresh();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const code = (err as { code?: string })?.code;
      if (status === 409 && (code === 'EXAM_CONFLICT' || code === 'EXAM_QUESTIONS_UPDATED')) {
        // Real concurrent change: keep every local edit untouched and let
        // the teacher choose reload latest or keep mine. No silent overwrite.
        saveStatus.setTransient('error');
        setShowSaveConflict(true);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to save exam';
      saveStatus.setTransient('error');
      toastError(
        questionsSavedThisAttempt && editId && !createdThisAttempt
          ? `${msg} - questions were saved, but exam details were not.`
          : msg
      );
    } finally {
      setSaving(false);
    }
  };

  const handleOpenReviewLink = async () => {
    if (!editId) return;
    try {
      const res = await apiRequest<{ path: string }>(
        `/api/teacher/exams/${editId}/review-link`,
        { method: 'POST' }
      );
      window.open(`${window.location.origin}${res.path}`, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not create review link');
    }
  };

  const handleConflictKeepMine = async () => {
    if (!editId) return;
    setShowSaveConflict(false);
    try {
      const fresh = await apiRequest<{ exam: Exam }>(`/api/teacher/exams/${editId}`);
      const freshUpdatedAt = fresh.exam.updated_at ?? undefined;
      if (typeof freshUpdatedAt === 'number') setLoadedUpdatedAt(freshUpdatedAt);
      await handleSaveExam(freshUpdatedAt);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to save exam');
    }
  };

  const handleConflictReloadLatest = async () => {
    if (!editId) return;
    setShowSaveConflict(false);
    const current = exams.find((e) => e.id === editId);
    if (current) await startEdit(current);
  };

  const ocrBusy = ocrQueue.some((i) => i.status === 'pending' || i.status === 'running');
  const ocrDoneCount = ocrQueue.filter((i) => i.status === 'done').length;

  const statusTabs = [
    { id: 'all' as const, label: 'All', count: statusCounts.all },
    { id: 'LIVE' as const, label: 'Live', count: statusCounts.LIVE },
    { id: 'SCHEDULED' as const, label: 'Scheduled', count: statusCounts.SCHEDULED },
    { id: 'DRAFT' as const, label: 'Draft', count: statusCounts.DRAFT },
    { id: 'ENDED' as const, label: 'Ended', count: statusCounts.ENDED },
  ];

  const qModeTabs = [
    { id: 'list' as const, label: `List (${qs.length})` },
    { id: 'ocr' as const, label: 'Photo OCR' },
    { id: 'manual' as const, label: 'Manual' },
    { id: 'json' as const, label: 'JSON' },
  ];

  return (
    <>
      <ActionOverlay show={saving} label={busyLabel} />
      {showSaveConflict ? (
        <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/45 p-3" role="dialog" aria-modal="true" aria-label="Exam changed">
          <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-5 shadow-xl">
            <h2 className="font-display text-[18px] font-bold text-[var(--ink)]">Exam changed elsewhere</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--ink-2)]">
              This exam was updated in another session or tab while you were editing. Your edits here are still safe.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button type="button" className={btnP} onClick={() => void handleConflictKeepMine()}>
                Keep mine and save
              </button>
              <button type="button" className={btnS} onClick={() => void handleConflictReloadLatest()}>
                Reload latest
              </button>
              <button type="button" className={btnS} onClick={() => setShowSaveConflict(false)}>
                Keep editing
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {cropTarget ? (
        <DiagramCropper
          imageUrl={cropTarget.url}
          label={cropTarget.label}
          onCancel={() => setCropTarget(null)}
          onCrop={uploadCroppedDiagram}
        />
      ) : null}

      <div className="space-y-4">
        {/* Compact Studio Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[10px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <FileText className="w-4.5 h-4.5" />
            </div>
            <div className="flex items-baseline gap-2">
              <h1 className="font-display text-[24px] sm:text-[26px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
                Exams
              </h1>
              <span className="text-[13.5px] font-mono text-[var(--ink-3)] tabular-nums">
                {filtered.length}
              </span>
            </div>
          </div>
          <button type="button" className={`${btnP} sm:hidden`} onClick={startCreate}>
            <Plus className="w-4 h-4" strokeWidth={2.25} /> New exam
          </button>
        </div>

        {/* Studio Filter Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--ink-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              className="w-full h-[44px] sm:h-[42px] rounded-[8px] bg-[var(--surface)] border border-[var(--border-strong)] pl-8 pr-9 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/18 transition-[box-shadow,border-color] duration-150"
              placeholder="Search exams, codes, or batches…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 sm:w-7 sm:h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <kbd className="hidden sm:inline-flex items-center justify-center absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 h-[18px] rounded-[4px] bg-[var(--surface-2)] border border-[var(--border)] text-[12.5px] font-mono text-[var(--ink-3)] pointer-events-none">
                /
              </kbd>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 min-w-0">
            <div
              role="tablist"
              aria-label="Filter exams by status"
              className="apple-segmented inline-grid grid-cols-5 flex-1 lg:flex-initial overflow-x-auto max-w-full"
            >
              <span
                aria-hidden="true"
                className="apple-segmented-thumb"
                style={{
                  width: 'calc((100% - 6px) / 5)',
                  transform: `translateX(${statusTabs.findIndex((t) => t.id === statusFilter) * 100}%)`,
                }}
              />
              {statusTabs.map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setStatusFilter(tab.id)}
                    className={`relative z-10 px-1.5 sm:px-3 h-[32px] sm:h-[32px] rounded-[6px] text-[13px] font-medium transition-colors cursor-pointer tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] whitespace-nowrap ${
                      active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {tab.id === 'SCHEDULED' ? (
                      <>
                        <span className="sm:hidden">Sched.</span>
                        <span className="hidden sm:inline">{tab.label}</span>
                      </>
                    ) : (
                      tab.label
                    )}
                    <span className="ml-1 opacity-55 hidden sm:inline">{tab.count}</span>
                  </button>
                );
              })}
            </div>

            {/* Table / Grid View Toggle */}
            <div
              role="group"
              aria-label="Switch layout"
              className="hidden md:inline-flex items-center p-[3px] rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)]"
            >
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-pressed={viewMode === 'table'}
                title="Table view"
                className={`w-8 h-[26px] rounded-[6px] flex items-center justify-center transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-[var(--shadow-xs)]'
                    : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                title="Card grid view"
                className={`w-8 h-[26px] rounded-[6px] flex items-center justify-center transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-[var(--shadow-xs)]'
                    : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Loading / Empty States */}
        {loading && exams.length === 0 ? (
          <ListRowsSkeleton rows={5} label="Loading exams" />
        ) : !loading && filtered.length === 0 ? (
          search || statusFilter !== 'all' ? (
            <div className={`${card} p-8 text-center`}>
              <p className="text-[15px] font-semibold text-[var(--ink)]">
                No exams match your current filters
              </p>
              <p className="text-[13.5px] text-[var(--ink-2)] mt-1">
                Try clearing your search query or switching status tabs.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                }}
                className={btnS + ' mt-4'}
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className={`${card} p-8 text-center flex flex-col items-center justify-center gap-3`}>
              <div className="w-11 h-11 rounded-[12px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <h2 className="font-display text-[18px] font-semibold text-[var(--ink)] tracking-[-0.02em]">
                {activeBatchName ? `No exams in ${activeBatchName} yet` : 'No exams yet'}
              </h2>
              <button type="button" onClick={() => void startCreate()} className={btnP}>
                <Plus className="w-4 h-4" /> New exam
              </button>
            </div>
          )
        ) : (
          <>
            {/* DESKTOP TABLE VIEW */}
            {viewMode === 'table' && (
              <div className="hidden md:block studio-panel overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/70 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]">
                        <th className="py-3 pl-4 pr-3 font-semibold">Exam</th>
                        <th className="py-3 px-3.5 font-semibold">Batch</th>
                        <th className="py-3 px-3.5 font-semibold">Specs</th>
                        <th className="py-3 px-3.5 font-semibold">Delivery</th>
                        <th className="py-3 px-3.5 font-semibold">Status</th>
                        <th className="py-3 pl-3 pr-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {filtered.map((exam) => {
                        const effectiveStatus = resolveEffectiveStatus(exam);
                        const scheduleCountdown =
                          effectiveStatus === 'SCHEDULED' && exam.starts_at
                            ? formatRelativeCountdown(exam.starts_at)
                            : '';

                        return (
                          <tr
                            key={exam.id}
                            className="group hover:bg-[var(--surface-hover)] transition-colors"
                          >
                            <td className="py-3.5 pl-4 pr-3 max-w-[300px]">
                              <button
                                type="button"
                                onClick={() => void startEdit(exam)}
                                className="text-left block w-full cursor-pointer group/title"
                              >
                                <div className="text-[14.5px] font-medium text-[var(--ink)] group-hover/title:text-[var(--accent-text)] truncate transition-colors">
                                  {exam.title}
                                </div>
                                <div className="flex items-center gap-2 text-[12.5px] text-[var(--ink-3)] mt-0.5 tabular-nums">
                                  <span className="font-mono">#{exam.public_code}</span>
                                  {effectiveStatus === 'SCHEDULED' && exam.starts_at && (
                                    <span className="text-[var(--accent-text)] font-medium truncate">
                                      · {formatScheduleCompact(exam.starts_at, timezone)}
                                      {scheduleCountdown ? ` (${scheduleCountdown})` : ''}
                                    </span>
                                  )}
                                  {effectiveStatus === 'ENDED' &&
                                    exam.allow_practice_after_close !== 0 && (
                                      <span className="text-[var(--accent-text)] font-medium">
                                        · Practice open
                                      </span>
                                    )}
                                </div>
                              </button>
                            </td>
                            <td className="py-3.5 px-3.5 text-[13.5px] text-[var(--ink-2)] whitespace-nowrap">
                              {exam.batch_name ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <Layers className="w-4 h-4 text-[var(--ink-3)]" />
                                  <span className="max-w-[140px] truncate">{exam.batch_name}</span>
                                </span>
                              ) : (
                                <span className="text-[var(--ink-3)]">-</span>
                              )}
                            </td>
                            <td className="py-3.5 px-3.5 text-[13.5px] text-[var(--ink-2)] tabular-nums whitespace-nowrap">
                              <span className="font-medium text-[var(--ink)]">
                                {exam.question_count ?? 0} Qs
                              </span>
                              <span className="mx-1.5 opacity-35">·</span>
                              <span>{exam.duration_minutes}m</span>
                              <span className="mx-1.5 opacity-35">·</span>
                              <span className="font-mono text-[12.5px]">
                                +{exam.positive_marks}/−{exam.negative_marks}
                              </span>
                            </td>
                            <td className="py-3.5 px-3.5 text-[13.5px] text-[var(--ink-2)] whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                {resolveDeliveryChannel(exam) === 'telegram' ? (
                                  <Send className="w-4 h-4 text-[var(--accent-text)]" />
                                ) : resolveDeliveryChannel(exam) === 'website' ? (
                                  <Globe className="w-4 h-4 text-[var(--emerald)]" />
                                ) : (
                                  <Layers className="w-4 h-4 text-[var(--accent-text)]" />
                                )}
                                {deliveryChannelShortLabel(resolveDeliveryChannel(exam))}
                              </span>
                            </td>
                            <td className="py-3.5 px-3.5 whitespace-nowrap">
                              <button
                                type="button"
                                disabled={togglingId === exam.id || deletingExamId === exam.id || saving}
                                onClick={() => void handleToggleStatus(exam)}
                                title={
                                  effectiveStatus === 'SCHEDULED'
                                    ? 'Click to edit exam schedule'
                                    : effectiveStatus === 'DRAFT'
                                      ? 'Click to edit draft exam'
                                      : effectiveStatus === 'LIVE'
                                        ? 'Click to mark as Ended'
                                        : 'Click to reopen Live'
                                }
                                className="inline-flex items-center hover:opacity-75 transition-opacity cursor-pointer disabled:opacity-50"
                              >
                                <Badge s={effectiveStatus} />
                              </button>
                            </td>
                            <td className="py-3.5 pl-3 pr-4 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deletingExamId === exam.id}
                                  className="h-10 sm:h-8 px-3 rounded-[7px] bg-[var(--accent-tint)] text-[var(--accent-text)] hover:brightness-95 inline-flex items-center gap-1 text-[13px] font-medium cursor-pointer transition-[filter] disabled:opacity-45"
                                  onClick={() => void handleCardShare(exam)}
                                  aria-label={`Share ${exam.title}`}
                                >
                                  <Share2 className="w-3 h-3" /> Share
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    duplicatingExamId === exam.id ||
                                    deletingExamId === exam.id ||
                                    saving
                                  }
                                  className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer transition-colors disabled:opacity-45"
                                  onClick={() => void duplicateExam(exam)}
                                  aria-label={`Duplicate ${exam.title}`}
                                  title="Duplicate as draft"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingExamId === exam.id || saving}
                                  className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer transition-colors disabled:opacity-45"
                                  onClick={() => void startEdit(exam)}
                                  aria-label={`Edit ${exam.title}`}
                                  title="Edit exam"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingExamId === exam.id || saving}
                                  className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] bg-[var(--surface-subtle)] hover:bg-[var(--crimson-tint)] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--crimson)] cursor-pointer transition-colors disabled:opacity-45"
                                  onClick={() => void deleteExam(exam)}
                                  aria-label={`Delete ${exam.title}`}
                                  title="Delete exam"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* COMPACT CARD GRID (shown on mobile always, or desktop when viewMode === 'grid') */}
            <div
              className={`grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch ${
                viewMode === 'table' ? 'md:hidden' : ''
              }`}
            >
              {filtered.map((exam) => {
                const effectiveStatus = resolveEffectiveStatus(exam);
                const scheduleCountdown =
                  effectiveStatus === 'SCHEDULED' && exam.starts_at
                    ? formatRelativeCountdown(exam.starts_at)
                    : '';

                return (
                  <div
                    key={exam.id}
                    className={`${cardInteractive} p-5 flex flex-col justify-between gap-3`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => void startEdit(exam)}
                            className="text-left block w-full min-w-0 cursor-pointer group/title"
                          >
                            <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink)] group-hover/title:text-[var(--accent-text)] leading-snug truncate transition-colors">
                              {exam.title}
                            </h2>
                          </button>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--ink-2)] mt-1 tabular-nums">
                            {exam.batch_name && (
                              <>
                                <span className="inline-flex items-center gap-1">
                                  <Layers className="w-3 h-3 text-[var(--ink-3)]" />
                                  {exam.batch_name}
                                </span>
                                <span aria-hidden="true" className="opacity-35">·</span>
                              </>
                            )}
                            <span className="inline-flex items-center gap-1">
                              <FileText className="w-3 h-3 text-[var(--ink-3)]" />
                              {exam.question_count ?? 0} Qs
                            </span>
                            <span aria-hidden="true" className="opacity-35">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 text-[var(--ink-3)]" />
                              {exam.duration_minutes}m
                            </span>
                            <span aria-hidden="true" className="opacity-35">·</span>
                            <span className="font-mono text-[12.5px]">
                              +{exam.positive_marks}/−{exam.negative_marks}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={togglingId === exam.id || deletingExamId === exam.id || saving}
                          onClick={() => void handleToggleStatus(exam)}
                          title={
                            effectiveStatus === 'SCHEDULED'
                              ? 'Click to edit exam schedule'
                              : effectiveStatus === 'DRAFT'
                                ? 'Click to edit draft exam'
                                : effectiveStatus === 'LIVE'
                                  ? 'Click to mark as Ended'
                                  : 'Click to reopen Live'
                          }
                          className="inline-flex items-center shrink-0 hover:opacity-75 transition-opacity cursor-pointer disabled:opacity-50"
                        >
                          <Badge s={effectiveStatus} />
                        </button>
                      </div>

                      {effectiveStatus === 'SCHEDULED' && exam.starts_at && (
                        <div className="inline-flex flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--accent-text)] font-medium tabular-nums bg-[var(--accent-tint)] px-3 py-1 rounded-[7px]">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span>Starts {formatScheduleCompact(exam.starts_at, timezone)}</span>
                          {exam.ends_at && (
                            <span className="text-[var(--ink-2)]">
                              · Closes {formatScheduleCompact(exam.ends_at, timezone)}
                            </span>
                          )}
                          {scheduleCountdown && <span>({scheduleCountdown})</span>}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--ink-2)] tabular-nums min-w-0">
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--ink)]">
                          {resolveDeliveryChannel(exam) === 'telegram' ? (
                            <Send className="w-3 h-3 text-[var(--accent-text)]" />
                          ) : resolveDeliveryChannel(exam) === 'website' ? (
                            <Globe className="w-3 h-3 text-[var(--emerald)]" />
                          ) : (
                            <Layers className="w-3 h-3 text-[var(--accent-text)]" />
                          )}
                          {deliveryChannelShortLabel(resolveDeliveryChannel(exam))}
                        </span>
                        <span aria-hidden="true" className="opacity-35">·</span>
                        <span className="font-mono text-[12.5px]">#{exam.public_code}</span>
                        {effectiveStatus === 'ENDED' && exam.allow_practice_after_close !== 0 && (
                          <>
                            <span aria-hidden="true" className="opacity-35">·</span>
                            <span className="text-[var(--accent-text)] font-medium">
                              Practice open
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={deletingExamId === exam.id}
                          className="h-10 sm:h-8 px-3 rounded-[7px] bg-[var(--accent-tint)] text-[var(--accent-text)] hover:brightness-95 inline-flex items-center justify-center gap-1 text-[13px] font-medium cursor-pointer transition-[filter] disabled:opacity-45"
                          onClick={() => void handleCardShare(exam)}
                          aria-label={`Share ${exam.title}`}
                        >
                          <Share2 className="w-3 h-3" /> Share
                        </button>
                        <button
                          type="button"
                          disabled={
                            duplicatingExamId === exam.id || deletingExamId === exam.id || saving
                          }
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer transition-colors disabled:opacity-45"
                          onClick={() => void duplicateExam(exam)}
                          aria-label={`Duplicate ${exam.title}`}
                          title="Duplicate as draft"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingExamId === exam.id || saving}
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer transition-colors disabled:opacity-45"
                          onClick={() => void startEdit(exam)}
                          aria-label={`Edit ${exam.title}`}
                          title="Edit exam"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingExamId === exam.id || saving}
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] bg-[var(--surface-subtle)] hover:bg-[var(--crimson-tint)] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--crimson)] cursor-pointer transition-colors disabled:opacity-45"
                          onClick={() => void deleteExam(exam)}
                          aria-label={`Delete ${exam.title}`}
                          title="Delete exam"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* 3-Step Apple Sheet Exam Builder */}
      {open && (
        <Sheet
          title={editId ? 'Edit exam' : 'New exam'}
          subtitle={editId ? 'Update exam details & questions' : 'Create a new examination'}
          icon={<Edit3 className="w-4 h-4" />}
          onClose={() => void closeSheet()}
          compact
          wide={Boolean(workbenchItem)}
          footer={
            !workbenchItem ? (
              step === 'info' ? (
                <button
                  type="button"
                  className={btnP + ' w-full'}
                  onClick={() => setStep('questions')}
                >
                  Next: Questions
                </button>
              ) : step === 'questions' && qMode === 'list' ? (
                <div className="flex gap-2">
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
                    Review
                  </button>
                </div>
              ) : step === 'review' ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={btnS + ' flex-1'}
                    onClick={() => setStep('questions')}
                  >
                    ← Edit questions
                  </button>
                  <AsyncButton
                    status={saving ? 'loading' : saveStatus.status}
                    loadingLabel={editId ? 'Saving…' : 'Creating…'}
                    successLabel={editId ? 'Saved' : 'Created'}
                    onClick={() => void handleSaveExam()}
                    className={btnP + ' flex-1'}
                  >
                    {editId ? 'Save exam' : 'Create exam'}
                  </AsyncButton>
                </div>
              ) : undefined
            ) : undefined
          }
        >
          {workbenchItem && workbenchItem.pageDataUrl && workbenchItem.extracted ? (
            <DiagramWorkbench
              pageDataUrl={workbenchItem.pageDataUrl}
              initialQuestions={workbenchItem.extracted}
              onCommitQuestions={(added) => {
                appendImportedQuestions(added);
                markOcrItemAdded(workbenchItem.id);
                setWorkbenchItem(null);
                setQMode('list');
              }}
              onClose={() => setWorkbenchItem(null)}
            />
          ) : (
            <>
              {/* 3-Step Apple Progress Header */}
              <div className="mb-2">
                <div className="flex items-start justify-between gap-2 relative">
                  {(
                    [
                      { id: 'info' as const, n: 1, label: 'Info', sub: 'Basic details' },
                      { id: 'questions' as const, n: 2, label: 'Questions', sub: 'Scan or type' },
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
                          className={`w-5 h-5 rounded-full flex items-center justify-center text-[12px] font-semibold transition-colors duration-200 ${
                            active
                              ? 'bg-[var(--accent-fill)] text-white shadow-[var(--shadow-sm)]'
                              : done
                                ? 'bg-[var(--accent-tint)] text-[var(--accent-text)]'
                                : 'bg-[var(--fill-tertiary)] text-[var(--label-2)]'
                          }`}
                        >
                          {done && !active ? <Check className="w-3 h-3" strokeWidth={2.5} /> : s.n}
                        </span>
                        <span
                          className={`mt-1 text-[12.5px] font-semibold leading-tight truncate w-full ${
                            active ? 'text-[var(--accent-text)]' : 'text-[var(--label-2)]'
                          }`}
                        >
                          {s.label}
                        </span>
                        <span className="text-[12px] leading-tight text-[var(--label-2)] truncate w-full hidden sm:block">
                          {s.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1.5 h-0.5 rounded-full bg-[var(--fill-secondary)] overflow-hidden">
                  <div
                    className="h-full w-full origin-left bg-[var(--accent)] rounded-full transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
                    style={{
                      transform: `scaleX(${step === 'info' ? 0.33 : step === 'questions' ? 0.66 : 1})`,
                    }}
                  />
                </div>
              </div>

              {/* STEP 1: INFO (Details + Schedule Time Selection Tabs) */}
              {step === 'info' && (
                <div className="space-y-2">
                  <div className="apple-segmented grid grid-cols-2">
                    <span
                      aria-hidden="true"
                      className="apple-segmented-thumb"
                      style={{
                        width: 'calc((100% - 6px) / 2)',
                        transform: `translate3d(${infoTab === 'schedule' ? 100 : 0}%, 0, 0)`,
                      }}
                    />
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
                          className={`relative z-10 min-h-8 px-3 rounded-[7px] text-[13.5px] font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                            active
                              ? 'text-[var(--label)]'
                              : 'text-[var(--label-2)] hover:text-[var(--label)]'
                          }`}
                        >
                          {t.id === 'schedule' && <Calendar className="w-3 h-3" />}
                          {t.label}
                          {t.id === 'schedule' && form.status === 'scheduled' && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {infoTab === 'details' ? (
                    <div className="space-y-2">
                      <div>
                        <label className={wizLabel}>
                          Exam title <span className="text-[var(--crimson)]">*</span>
                        </label>
                        <input
                          className={inp}
                          value={form.title}
                          onChange={(e) => setForm({ ...form, title: e.target.value })}
                          placeholder="e.g. Mechanics Unit Test 3"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className={wizLabel}>Batch / Class</label>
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
                          <label className={wizLabel}>Status</label>
                          <CustomSelect
                            ariaLabel="Exam status"
                            value={form.status}
                            onChange={(val) => {
                              const next = val as ExamStatus;
                              if (next === 'scheduled') {
                                setForm((prev) => ({
                                  ...prev,
                                  status: 'scheduled',
                                  starts_at: prev.starts_at ?? getDefaultScheduleStart(),
                                }));
                                setInfoTab('schedule');
                              } else {
                                setForm((prev) => ({
                                  ...prev,
                                  status: next,
                                  starts_at:
                                    next === 'published'
                                      ? liveStartsAt(
                                          prev.starts_at,
                                          prev.ends_at,
                                          prev.duration_minutes
                                        )
                                      : null,
                                  ends_at: null,
                                }));
                              }
                            }}
                            options={[
                              {
                                value: 'published',
                                label: 'Live',
                                dotClassName: 'bg-[var(--emerald)]',
                              },
                              {
                                value: 'scheduled',
                                label: 'Scheduled',
                                dotClassName: 'bg-[var(--accent)]',
                              },
                              {
                                value: 'draft',
                                label: 'Draft',
                                dotClassName: 'bg-[var(--amber)]',
                              },
                              {
                                value: 'closed',
                                label: 'Ended',
                                dotClassName: 'bg-[var(--ink-3)]',
                              },
                            ]}
                          />
                        </div>
                      </div>

                      {form.status === 'scheduled' && form.starts_at && (
                        <button
                          type="button"
                          onClick={() => setInfoTab('schedule')}
                          className="w-full flex items-center justify-between gap-2 rounded-[8px] bg-[var(--accent-tint)] px-3 py-2 text-left text-[13.5px] hover:brightness-95 transition-[filter] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2 text-[var(--accent-text)] font-medium tabular-nums truncate">
                            <Calendar className="w-4 h-4 shrink-0" />
                            <span className="truncate">
                              Scheduled: {formatScheduleCompact(form.starts_at, timezone)}
                              {form.ends_at ? ` - ${formatScheduleCompact(form.ends_at, timezone)}` : ''}
                            </span>
                          </span>
                          <span className="text-[13px] font-semibold text-[var(--accent-text)] shrink-0">
                            Edit
                          </span>
                        </button>
                      )}

                      {/* Delivery channel: Telegram / Website / Both in one row */}
                      <div>
                        <label className={wizLabel}>Student delivery channel</label>
                        <div className="grid grid-cols-3 gap-2">
                          {(
                            [
                              {
                                value: 'telegram',
                                label: 'Telegram',
                                sub: `@${botUsername}`,
                                icon: (
                                  <Send className="w-4 h-4 shrink-0 text-[var(--accent-text)]" />
                                ),
                              },
                              {
                                value: 'website',
                                label: 'Website',
                                sub: 'Any browser',
                                icon: (
                                  <Globe className="w-4 h-4 shrink-0 text-[var(--emerald)]" />
                                ),
                              },
                              {
                                value: 'both',
                                label: 'Both',
                                sub: 'Either link',
                                icon: (
                                  <Layers className="w-4 h-4 shrink-0 text-[var(--accent-text)]" />
                                ),
                              },
                            ] as const
                          ).map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              aria-pressed={form.delivery_channel === option.value}
                              onClick={() =>
                                setForm({ ...form, delivery_channel: option.value })
                              }
                              className={`rounded-[10px] p-2 text-left transition-[background-color,box-shadow] cursor-pointer min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                                form.delivery_channel === option.value
                                  ? 'bg-[var(--accent-tint)] ring-2 ring-[var(--accent)]'
                                  : 'bg-[var(--surface-subtle)] hover:bg-[var(--fill-secondary)]'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 text-[13.5px] font-semibold leading-tight text-[var(--label)]">
                                {option.icon}
                                <span className="truncate">{option.label}</span>
                              </div>
                              <p className="text-[12px] leading-tight text-[var(--label-2)] mt-0.5 truncate">
                                {option.sub}
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className={wizLabel + ' whitespace-nowrap'}>Duration (min)</label>
                          <NumberField
                            ariaLabel="Duration in minutes"
                            value={form.duration_minutes}
                            min={1}
                            max={360}
                            onCommit={(next) =>
                              setForm((prev) => ({ ...prev, duration_minutes: next }))
                            }
                          />
                        </div>
                        <div>
                          <label className={wizLabel + ' whitespace-nowrap'}>+ Marks</label>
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
                          <label className={wizLabel + ' whitespace-nowrap'}>− Negative</label>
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

                      {/* Grouped Toggles */}
                      <div className="rounded-[12px] border border-[var(--separator)] bg-[var(--surface-subtle)] divide-y divide-[var(--separator)] overflow-hidden">
                        <BouncySwitch
                          className="px-3 py-2"
                          label="Show solutions after submission"
                          checked={form.show_solutions_after}
                          onChange={(checked) => setForm({ ...form, show_solutions_after: checked })}
                        />
                        <BouncySwitch
                          className="px-3 py-2"
                          label="Allow multiple attempts"
                          checked={form.allow_multiple_attempts}
                          onChange={(checked) =>
                            setForm({ ...form, allow_multiple_attempts: checked })
                          }
                        />
                        <BouncySwitch
                          className="px-3 py-2"
                          label="Allow practice after exam closes (unranked)"
                          checked={form.allow_practice_after_close}
                          onChange={(checked) =>
                            setForm({ ...form, allow_practice_after_close: checked })
                          }
                        />
                        {form.delivery_channel !== 'website' && (
                          <BouncySwitch
                            className="px-3 py-2"
                            label={<>Send Telegram score receipt via @{botUsername}</>}
                            checked={form.send_tg_receipt}
                            onChange={(checked) => setForm({ ...form, send_tg_receipt: checked })}
                          />
                        )}
                        {form.delivery_channel !== 'telegram' && (
                          <>
                            <BouncySwitch
                              className="px-3 py-2"
                              label="Require student Roll Number on website entry"
                              checked={form.require_roll_in_web}
                              onChange={(checked) =>
                                setForm({ ...form, require_roll_in_web: checked })
                              }
                            />
                            <BouncySwitch
                              className="px-3 py-2"
                              label="Require signed-in student account on website"
                              checked={form.require_account_in_web}
                              onChange={(checked) =>
                                setForm({ ...form, require_account_in_web: checked })
                              }
                            />
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* DIRECT SCHEDULE TIME PICKER */
                    <div className="space-y-2">
                      {form.status !== 'scheduled' && (
                        <div className="flex items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-subtle)] px-3 py-2 text-[13px]">
                          <span className="text-[var(--label-2)]">
                            Adjusting a time below switches status to <strong className="font-semibold text-[var(--label)]">Scheduled</strong>.
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                status: 'scheduled',
                                starts_at: prev.starts_at ?? getDefaultScheduleStart(),
                              }))
                            }
                            className="text-[13px] font-semibold text-[var(--accent-text)] hover:underline shrink-0 cursor-pointer"
                          >
                            Enable schedule
                          </button>
                        </div>
                      )}
                      <SchedulePicker
                        startsAt={form.starts_at ?? getDefaultScheduleStart()}
                        endsAt={form.ends_at}
                        durationMinutes={form.duration_minutes}
                        allowPracticeAfterClose={form.allow_practice_after_close}
                        timezone={timezone}
                        onChange={({ starts_at, ends_at }) =>
                          setForm((prev) => ({
                            ...prev,
                            status: 'scheduled',
                            starts_at,
                            ends_at,
                          }))
                        }
                        onTogglePracticeAfterClose={(enabled) =>
                          setForm((prev) => ({ ...prev, allow_practice_after_close: enabled }))
                        }
                      />
                      {form.status === 'scheduled' && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setForm((prev) => ({
                                ...prev,
                                status: 'published',
                                starts_at: liveStartsAt(
                                  prev.starts_at,
                                  prev.ends_at,
                                  prev.duration_minutes
                                ),
                                ends_at: null,
                              }));
                              setInfoTab('details');
                            }}
                            className="text-[13px] font-medium text-[var(--label-2)] hover:text-[var(--crimson)] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--crimson)] rounded"
                          >
                            Clear schedule
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 2: QUESTIONS */}
              {step === 'questions' && (
                <div className="space-y-2">
                  {editingHasSubmissions && (
                    <div className="rounded-[8px] border border-[var(--amber)]/35 bg-[var(--amber-tint)] px-3 py-2 text-[13px] leading-[18px] text-[var(--amber)]">
                      Questions are locked because students have submitted or are currently attempting this exam. You can still update exam title, batch, status, or schedule.
                    </div>
                  )}

                  {/* 4-tab Apple Segmented Mode Bar */}
                  <div className="apple-segmented grid grid-cols-4">
                    <span
                      aria-hidden="true"
                      className="apple-segmented-thumb"
                      style={{
                        width: 'calc((100% - 6px) / 4)',
                        transform: `translateX(${qModeTabs.findIndex((m) => m.id === qMode) * 100}%)`,
                      }}
                    />
                    {qModeTabs.map((m) => {
                      const active = qMode === m.id;
                      const lockedTab = (editingHasSubmissions || loadingQuestions) && m.id !== 'list';
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={lockedTab}
                          aria-disabled={lockedTab}
                          onClick={() => {
                            if (lockedTab) return;
                            bumpEditorSession();
                            setQMode(m.id);
                            if (m.id === 'manual' && !editQ) {
                              const fresh = emptyQuestion();
                              initialEditQRef.current = { ...fresh };
                              setEditQ(fresh);
                            }
                          }}
                          className={`relative z-10 min-h-8 px-1.5 rounded-[7px] text-[13px] font-medium transition-colors whitespace-nowrap ${
                            lockedTab
                              ? 'opacity-40 cursor-not-allowed text-[var(--label-2)]'
                              : active
                                ? 'text-[var(--label)] cursor-pointer'
                                : 'text-[var(--label-2)] hover:text-[var(--label)] cursor-pointer'
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* LIST MODE */}
                  {qMode === 'list' && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          {qs.length > 0 && !editingHasSubmissions && !loadingQuestions ? (
                            <label className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--label-2)] cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={qs.length > 0 && selectedQIds.size === qs.length}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedQIds(new Set(qs.map((q) => q.id)));
                                  } else {
                                    setSelectedQIds(new Set());
                                  }
                                }}
                                className="w-4 h-4 accent-[var(--accent-fill)] rounded cursor-pointer"
                              />
                              All
                            </label>
                          ) : null}
                          <span className="text-[13.5px] font-semibold text-[var(--label)] inline-flex items-center gap-1.5 tabular-nums">
                            <FileText className="w-4 h-4 text-[var(--label-2)]" />
                            {loadingQuestions ? expectedQuestionCount : qs.length} question
                            {(loadingQuestions ? expectedQuestionCount : qs.length) === 1 ? '' : 's'}
                          </span>
                          {draftSavedAt ? (
                            <span className="text-[12px] text-[var(--label-3)] tabular-nums">
                              Draft saved
                            </span>
                          ) : null}
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={editingHasSubmissions || loadingQuestions}
                            className={`${btnS} ${editingHasSubmissions || loadingQuestions ? 'opacity-45 cursor-not-allowed' : ''}`}
                            onClick={() => {
                              if (editingHasSubmissions) return;
                              bumpEditorSession();
                              setQMode('ocr');
                            }}
                          >
                            <AnimatedScanIcon className="w-4 h-4 text-[var(--accent-text)]" />
                            Scan Photo
                          </button>
                          <button
                            type="button"
                            disabled={editingHasSubmissions || loadingQuestions}
                            className={`${btnS} ${editingHasSubmissions || loadingQuestions ? 'opacity-45 cursor-not-allowed' : ''}`}
                            onClick={openManualAdd}
                          >
                            <Plus className="w-4 h-4" /> Add
                          </button>
                        </div>
                      </div>

                      {selectedQIds.size > 0 && !editingHasSubmissions && !loadingQuestions ? (
                        <div className="rounded-[10px] border border-[var(--accent)]/35 bg-[var(--accent-tint)]/75 p-2.5 flex flex-wrap items-center gap-2 text-[12.5px]">
                          <span className="font-semibold text-[var(--label)] tabular-nums">
                            {selectedQIds.size} selected
                          </span>
                          <div className="flex items-center gap-1">
                            {(
                              [
                                { dir: 'top', label: 'Move top', Icon: ChevronsUp },
                                { dir: 'up', label: 'Move up', Icon: ArrowUp },
                                { dir: 'down', label: 'Move down', Icon: ArrowDown },
                                { dir: 'bottom', label: 'Move bottom', Icon: ChevronsDown },
                              ] as Array<{ dir: BulkMoveDirection; label: string; Icon: typeof ArrowUp }>
                            ).map(({ dir, label, Icon }) => (
                              <button
                                key={dir}
                                type="button"
                                aria-label={label}
                                title={label}
                                onClick={() => setQs((prev) => bulkMoveQuestions(prev, selectedQIds, dir))}
                                className="w-8 h-8 rounded-[6px] border border-[var(--separator)] bg-[var(--surface)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              >
                                <Icon className="w-3.5 h-3.5" />
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.25"
                              min="0"
                              placeholder="+Marks"
                              value={bulkMarks}
                              onChange={(e) => setBulkMarks(e.target.value)}
                              className="w-[70px] h-7 rounded-[6px] border border-[var(--separator)] bg-[var(--surface)] px-1.5 text-[12px] text-[var(--ink)]"
                            />
                            <input
                              type="number"
                              step="0.25"
                              min="0"
                              placeholder="-Neg"
                              value={bulkNeg}
                              onChange={(e) => setBulkNeg(e.target.value)}
                              className="w-[64px] h-7 rounded-[6px] border border-[var(--separator)] bg-[var(--surface)] px-1.5 text-[12px] text-[var(--ink)]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const patch: {
                                  marks_override?: number | null;
                                  negative_override?: number | null;
                                } = {};
                                if (bulkMarks.trim() !== '') {
                                  const m = Number(bulkMarks);
                                  if (Number.isFinite(m) && m >= 0) patch.marks_override = m;
                                }
                                if (bulkNeg.trim() !== '') {
                                  const n = Number(bulkNeg);
                                  if (Number.isFinite(n) && n >= 0) patch.negative_override = n;
                                }
                                if (Object.keys(patch).length === 0) {
                                  toastError('Enter marks or negative value to apply');
                                  return;
                                }
                                setQs((prev) => bulkUpdateQuestionMarks(prev, selectedQIds, patch));
                                toastSuccess(`Updated marks on ${selectedQIds.size} questions`);
                                setBulkMarks('');
                                setBulkNeg('');
                              }}
                              className="h-8 px-2.5 rounded-[6px] bg-[var(--accent-fill)] text-white font-medium text-[12px] cursor-pointer hover:bg-[var(--accent-fill-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setQs((prev) =>
                                  bulkUpdateQuestionMarks(prev, selectedQIds, {
                                    marks_override: null,
                                    negative_override: null,
                                  })
                                );
                                toastSuccess('Cleared mark overrides');
                              }}
                              className="h-8 px-2 rounded-[6px] border border-[var(--separator)] bg-[var(--surface)] text-[var(--ink-2)] text-[12px] cursor-pointer hover:text-[var(--ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                            >
                              Reset
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              const count = selectedQIds.size;
                              const ok = await confirmAsync(
                                `Remove ${count} selected question${count === 1 ? '' : 's'}?`,
                                { title: 'Delete selected questions', confirmText: 'Delete', danger: true }
                              );
                              if (!ok) return;
                              setQs((prev) => bulkDeleteQuestions(prev, selectedQIds));
                              setSelectedQIds(new Set());
                            }}
                            className="h-8 px-2.5 rounded-[6px] bg-[var(--crimson-tint)] text-[var(--crimson)] font-medium text-[12px] inline-flex items-center gap-1 cursor-pointer ml-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--crimson)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </div>
                      ) : null}

                      {loadingQuestions ? (
                        <QuestionRowsSkeleton rows={4} />
                      ) : qs.length === 0 ? (
                        <p className="text-[14px] text-[var(--label-2)] text-center py-6">
                          No questions yet. Use <strong className="text-[var(--label)]">Photo OCR</strong>,{' '}
                          <strong className="text-[var(--label)]">Manual</strong>, or{' '}
                          <strong className="text-[var(--label)]">JSON</strong>.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-[46vh] overflow-y-auto pr-0.5">
                          {qs.slice(0, visibleQuestionCount).map((q, i) => {
                            const isSelected = selectedQIds.has(q.id);
                            return (
                              <div
                                key={q.id}
                                className={`rounded-[12px] border p-3 transition-colors ${
                                  isSelected
                                    ? 'border-[var(--accent)]/60 bg-[var(--accent-tint)]/60'
                                    : 'border-[var(--separator)] bg-[var(--surface-subtle)]'
                                }`}
                              >
                                <div className="text-[12.5px] text-[var(--label-2)] font-medium mb-1.5 flex flex-wrap items-center gap-1.5">
                                  {!editingHasSubmissions ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`Select question ${i + 1}`}
                                      checked={isSelected}
                                      onChange={(e) => {
                                        setSelectedQIds((prev) => {
                                          const next = new Set(prev);
                                          if (e.target.checked) next.add(q.id);
                                          else next.delete(q.id);
                                          return next;
                                        });
                                      }}
                                      className="w-4 h-4 accent-[var(--accent-fill)] rounded cursor-pointer mr-0.5"
                                    />
                                  ) : null}
                                  <span className="font-semibold text-[var(--label)]">Q{i + 1}</span>
                                  {q.correct_option ? (
                                    <span className="text-[var(--emerald)] font-semibold">
                                      · Answer {q.correct_option}
                                    </span>
                                  ) : (
                                    <span className="text-[var(--amber)] font-semibold">
                                      · Select correct answer
                                    </span>
                                  )}
                                  {q.marks_override != null || q.negative_override != null ? (
                                    <span className="font-mono text-[12px] text-[var(--accent-text)]">
                                      · +{q.marks_override ?? form.positive_marks}/−
                                      {q.negative_override ?? form.negative_marks}
                                    </span>
                                  ) : null}
                                  {publishBlocker(q) && q.correct_option ? (
                                    <span className="text-[var(--amber)] font-medium">
                                      · Incomplete: {publishBlocker(q)}
                                    </span>
                                  ) : null}
                                  {q.question_diagram_url ? <span>· Stem Diagram</span> : null}
                                  {(q.option_a_diagram_url ||
                                    q.option_b_diagram_url ||
                                    q.option_c_diagram_url ||
                                    q.option_d_diagram_url) ? (
                                    <span>· Option Diagrams</span>
                                  ) : null}
                                </div>
                                <div className="flex gap-2 items-start">
                                  {q.question_diagram_url ? (
                                    <img
                                      src={resolveMediaUrl(q.question_diagram_url)}
                                      alt={`Q${i + 1} diagram`}
                                      className="w-12 h-12 object-contain rounded-[8px] border border-[var(--separator)] bg-white shrink-0"
                                    />
                                  ) : null}
                                  <MathText
                                    text={q.question_text}
                                    className="text-[14px] text-[var(--label)] leading-5 line-clamp-3 min-w-0 flex-1"
                                  />
                                </div>
                                <div className="flex flex-wrap gap-1.5 mt-2">
                                  <button
                                    type="button"
                                    disabled={editingHasSubmissions}
                                    className={`${btnS} ${editingHasSubmissions ? 'opacity-45 cursor-not-allowed' : ''}`}
                                    onClick={() => openManualEdit(q)}
                                  >
                                    <Edit3 className="w-4 h-4" /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={editingHasSubmissions}
                                    className={`${btnS} ${editingHasSubmissions ? 'opacity-45 cursor-not-allowed' : ''}`}
                                    onClick={() => {
                                      if (editingHasSubmissions) return;
                                      const { questions: next } = duplicateQuestionInList(
                                        qs,
                                        q.id,
                                        crypto.randomUUID()
                                      );
                                      setQs(next);
                                      setVisibleQuestionCount((v) => Math.max(v + 1, next.length));
                                      toastSuccess(`Duplicated Q${i + 1}`);
                                    }}
                                  >
                                    <Copy className="w-3.5 h-3.5" /> Duplicate
                                  </button>
                                  <button
                                    type="button"
                                    disabled={editingHasSubmissions}
                                    className={`${btnD} ${editingHasSubmissions ? 'opacity-45 cursor-not-allowed' : ''}`}
                                    onClick={() => {
                                      if (editingHasSubmissions) return;
                                      setQs((prev) => prev.filter((x) => x.id !== q.id));
                                      setSelectedQIds((prev) => {
                                        if (!prev.has(q.id)) return prev;
                                        const next = new Set(prev);
                                        next.delete(q.id);
                                        return next;
                                      });
                                    }}
                                  >
                                    <Trash2 className="w-4 h-4" /> Remove
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {/* PHOTO OCR MODE */}
                  {qMode === 'ocr' && (
                    <div className="space-y-2">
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
                        className={`rounded-[14px] border border-dashed p-5 text-center transition-colors ${
                          dragOverOcr
                            ? 'border-[var(--accent)] bg-[var(--accent-tint)]'
                            : 'border-[var(--separator)] bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <div className="mx-auto w-10 h-10 rounded-[9px] bg-[var(--bg-cell)] shadow-[var(--shadow-card)] flex items-center justify-center text-[var(--accent-text)] mb-2">
                          <AnimatedScanIcon scanning={ocrBusy} className="w-[18px] h-[18px]" />
                        </div>
                        {ocrBusy ? (
                          <div className="space-y-2">
                            <p className="text-[14px] font-semibold text-[var(--label)] tabular-nums">
                              Scanning exam pages ({ocrDoneCount}/{ocrQueue.length})…
                            </p>
                            <div className="h-1.5 w-full max-w-[220px] mx-auto rounded-full bg-[var(--fill-secondary)] overflow-hidden">
                              <div
                                className="h-full w-full origin-left rounded-full bg-[var(--accent)] transition-transform duration-300 motion-reduce:transition-none"
                                style={{
                                  transform: `scaleX(${ocrQueue.length ? Math.max(0.15, ocrDoneCount / ocrQueue.length) : 0.3})`,
                                }}
                              />
                            </div>
                            <p className="text-[13px] text-[var(--label-2)]">
                              Extracting questions, math formulas, and diagrams…
                            </p>
                          </div>
                        ) : (
                          <>
                            <p className="text-[14px] font-semibold text-[var(--label)]">
                              Drop photos or PDFs here, or paste screenshot (Ctrl+V)
                            </p>
                            <p className="text-[12.5px] text-[var(--label-2)] mt-0.5">
                              PNG, JPG, WebP, or PDF. Math and diagrams are extracted automatically.
                            </p>
                          </>
                        )}
                      </div>

                      {ocrQueue.length > 0 && (
                        <ul className="space-y-1.5 max-h-60 overflow-y-auto">
                          {ocrQueue.map((item) => {
                            const missingIndices =
                              item.status === 'done' && item.extracted && !item.added
                                ? findOcrMissingAnswerIndices(item.extracted)
                                : [];
                            const lowConfCount =
                              item.status === 'done' && item.extracted && !item.added
                                ? item.extracted.filter(
                                    (q) =>
                                      !q.correct_option || (q.low_confidence_fields?.length ?? 0) > 0
                                  ).length
                                : 0;
                            return (
                              <li
                                key={item.id}
                                className="rounded-[8px] border border-[var(--separator)] bg-[var(--surface-subtle)] px-3 py-2.5 text-[13.5px] space-y-2"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="truncate flex-1 font-medium text-[var(--label)]">
                                    {item.name}
                                  </span>
                                  {item.status === 'pending' && (
                                    <span className="text-[var(--label-2)]">Queued</span>
                                  )}
                                  {item.status === 'running' && (
                                    <span className="text-[var(--accent-text)] font-medium">
                                      Scanning…
                                    </span>
                                  )}
                                  {item.status === 'done' && (
                                    <div className="flex items-center gap-2 shrink-0">
                                      {lowConfCount > 0 && !item.added && (
                                        <span className="px-2 py-0.5 rounded-full bg-[var(--amber-tint)] text-[var(--amber)] font-semibold text-[12px] tabular-nums">
                                          {lowConfCount} to review
                                        </span>
                                      )}
                                      <span className="text-[var(--emerald)] font-semibold tabular-nums">
                                        {item.extracted?.length ?? 0} Qs
                                      </span>
                                      {item.extracted && item.extracted.length > 0 && (
                                        <>
                                          {item.added ? (
                                            <span className="px-2 py-0.5 rounded-full bg-[var(--fill-secondary)] text-[var(--label-2)] font-medium text-[12px]">
                                              Added
                                            </span>
                                          ) : (
                                            <>
                                              <button
                                                type="button"
                                                disabled={addingOcrId === item.id}
                                                onClick={() => void addOcrDirectly(item)}
                                                className="px-3 min-h-8 rounded-full bg-[var(--emerald)] text-white font-medium text-[13px] hover:brightness-95 cursor-pointer disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--emerald)]"
                                              >
                                                {addingOcrId === item.id ? 'Uploading…' : 'Add all'}
                                              </button>
                                              {!item.isPdf && (
                                                <button
                                                  type="button"
                                                  disabled={addingOcrId === item.id}
                                                  onClick={() => setWorkbenchItem(item)}
                                                  className="px-3 min-h-8 rounded-full bg-[var(--accent-fill)] text-white font-medium text-[13px] hover:brightness-105 cursor-pointer disabled:opacity-60"
                                                >
                                                  Review &amp; Crop
                                                </button>
                                              )}
                                            </>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  )}
                                  {item.status === 'error' && (
                                    <div className="flex items-center gap-2 text-[var(--crimson)] font-medium shrink-0">
                                      <span title={item.error} className="truncate max-w-[120px]">
                                        Failed
                                      </span>
                                      <button
                                        type="button"
                                        className="underline text-[var(--accent-text)] cursor-pointer"
                                        onClick={() =>
                                          void processOcrItem(item, ocrGenerationRef.current)
                                        }
                                      >
                                        Retry
                                      </button>
                                    </div>
                                  )}
                                </div>
                                {item.status === 'done' &&
                                  item.isPdf &&
                                  item.extracted?.some((q) => q.diagrams.length > 0) && (
                                    <div className="rounded-[7px] border border-[var(--amber)]/35 bg-[var(--amber-tint)] px-2.5 py-1.5 text-[12px] text-[var(--amber)]">
                                      Diagrams detected in this PDF cannot be auto-cropped. Attach diagram images manually via Edit after adding, or upload page screenshots instead.
                                    </div>
                                  )}
                                {missingIndices.length > 0 && (
                                  <div className="rounded-[7px] border border-[var(--amber)]/35 bg-[var(--amber-tint)] px-2.5 py-2 text-[12px] text-[var(--amber)] space-y-1.5">
                                    <div>{formatMissingAnswerError(missingIndices)}</div>
                                    {item.isPdf && item.extracted && (
                                      <div className="space-y-1">
                                        {missingIndices.map((qNum) => {
                                          const qIdx = qNum - 1;
                                          const q = item.extracted?.[qIdx];
                                          if (!q) return null;
                                          return (
                                            <div
                                              key={qNum}
                                              className="flex items-center justify-between gap-2"
                                            >
                                              <span className="truncate text-[var(--label)] font-medium">
                                                Q{qNum}: {q.question_text.slice(0, 48)}
                                              </span>
                                              <div className="flex items-center gap-1 shrink-0">
                                                {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => (
                                                  <button
                                                    key={L}
                                                    type="button"
                                                    onClick={() =>
                                                      updateOcrItemQuestionAnswer(item.id, qIdx, L)
                                                    }
                                                    className="w-7 h-7 rounded-full bg-[var(--surface)] border border-[var(--separator)] text-[12px] font-semibold text-[var(--label)] hover:bg-[var(--accent-fill)] hover:text-white cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                                  >
                                                    {L}
                                                  </button>
                                                ))}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      <label className={btnP + ' w-full cursor-pointer'}>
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
                          <span className="text-[13.5px] font-medium text-[var(--label)]">
                            Question (supports $LaTeX$)
                          </span>
                          <label className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer">
                            <ImageIcon className="w-4 h-4" />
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
                          <div className="mb-2 relative rounded-[10px] border border-[var(--separator)] bg-white p-1.5 flex items-center justify-center">
                            <img
                              src={resolveMediaUrl(editQ.question_diagram_url)}
                              alt="Question diagram"
                              className="max-h-24 object-contain rounded"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setCropTarget({
                                  field: 'question_diagram_url',
                                  url: resolveMediaUrl(editQ.question_diagram_url),
                                  label: 'diagram',
                                })
                              }
                              disabled={uploadingImg}
                              className="absolute top-1.5 left-1.5 h-9 sm:h-8 px-2.5 rounded-full bg-white/95 hover:bg-white border border-black/10 hover:border-black/20 shadow-sm hover:shadow flex items-center gap-1 text-[13px] font-medium text-[var(--ink)] cursor-pointer transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.94] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:bg-[var(--surface)] dark:text-[var(--ink)] dark:border-[var(--border-strong)]"
                            >
                              <Crop className="w-3.5 h-3.5" /> Crop
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditQ({ ...editQ, question_diagram_url: null })}
                              className="absolute top-1.5 right-1.5 w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-white/95 hover:bg-[var(--crimson-tint)] border border-black/10 hover:border-[var(--crimson)]/35 shadow-sm flex items-center justify-center text-[var(--crimson)] cursor-pointer transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.92] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--crimson)] dark:bg-[var(--surface)] dark:border-[var(--border-strong)]"
                              aria-label="Remove diagram"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        )}

                        <textarea
                          className={inp + ' min-h-[64px] leading-5'}
                          value={editQ.question_text}
                          placeholder="Type question stem… use $...$ for math"
                          onChange={(e) =>
                            setEditQ({ ...editQ, question_text: e.target.value })
                          }
                        />
                        {editQ.question_text.includes('$') && (
                          <div className="mt-1.5 rounded-[10px] bg-[var(--surface-subtle)] border border-[var(--separator)] px-3 py-2.5">
                            <MathText
                              text={editQ.question_text}
                              className="text-[15px] text-[var(--label)]"
                            />
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[13.5px] font-medium text-[var(--label)]">Options</span>
                          <span className="text-[12.5px] text-[var(--label-2)]">
                            Tap letter to set correct answer
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                            const field = `option_${L.toLowerCase()}` as
                              | 'option_a'
                              | 'option_b'
                              | 'option_c'
                              | 'option_d';
                            const diagramField = `option_${L.toLowerCase()}_diagram_url` as
                              | 'option_a_diagram_url'
                              | 'option_b_diagram_url'
                              | 'option_c_diagram_url'
                              | 'option_d_diagram_url';
                            const optionDiagramUrl = editQ[diagramField];
                            const selected = editQ.correct_option === L;
                            return (
                              <div
                                key={L}
                                className={`w-full rounded-[10px] border px-3 py-2 transition-[border-color,background-color] space-y-1.5 ${
                                  selected
                                    ? 'border-[var(--emerald)]/60 bg-[var(--emerald-tint)]'
                                    : 'border-[var(--separator)] bg-[var(--surface-subtle)]'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditQ({ ...editQ, correct_option: L })}
                                    aria-label={`Mark option ${L} as correct`}
                                    aria-pressed={selected}
                                    className={`shrink-0 w-8 h-8 rounded-full text-[13.5px] font-semibold flex items-center justify-center cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                                      selected
                                        ? 'bg-[var(--emerald)] text-white'
                                        : 'bg-[var(--surface)] text-[var(--ink-2)] hover:text-[var(--ink)] border border-[var(--border)]'
                                    }`}
                                  >
                                    {L}
                                  </button>
                                  <input
                                    className="flex-1 min-w-0 h-8 bg-transparent border-0 outline-none text-[14px] text-[var(--label)] placeholder:text-[var(--label-3)]"
                                    value={editQ[field]}
                                    placeholder={`Option ${L}`}
                                    onChange={(e) =>
                                      setEditQ({ ...editQ, [field]: e.target.value })
                                    }
                                  />
                                  <label
                                    title={
                                      optionDiagramUrl
                                        ? `Replace Option ${L} diagram`
                                        : `Attach Option ${L} diagram`
                                    }
                                    className="shrink-0 w-9 h-9 rounded-full bg-[var(--bg-cell)] hover:bg-[var(--fill-secondary)] flex items-center justify-center text-[var(--label-2)] cursor-pointer transition-colors"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span className="sr-only">
                                      {optionDiagramUrl
                                        ? `Replace Option ${L} diagram`
                                        : `Attach Option ${L} diagram`}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      disabled={uploadingImg}
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        if (f) void uploadDirectQuestionDiagram(f, diagramField);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                </div>
                                {optionDiagramUrl && (
                                  <div className="relative rounded-[10px] border border-[var(--separator)] bg-white p-1.5 flex items-center justify-center">
                                    <img
                                      src={resolveMediaUrl(optionDiagramUrl)}
                                      alt={`Option ${L} diagram`}
                                      className="max-h-16 object-contain rounded"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCropTarget({
                                          field: diagramField,
                                          url: resolveMediaUrl(optionDiagramUrl),
                                          label: `Option ${L} diagram`,
                                        })
                                      }
                                      disabled={uploadingImg}
                                      className="absolute top-1 left-1 h-8 px-2.5 rounded-full bg-white/95 hover:bg-white border border-black/10 hover:border-black/20 shadow-sm hover:shadow flex items-center gap-1 text-[13px] font-medium text-[var(--ink)] cursor-pointer transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.94] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:bg-[var(--surface)] dark:text-[var(--ink)] dark:border-[var(--border-strong)]"
                                    >
                                      <Crop className="w-3.5 h-3.5" /> Crop
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditQ({ ...editQ, [diagramField]: null })}
                                      className="absolute top-1 right-1 w-8 h-8 sm:w-7 sm:h-7 rounded-full bg-white/95 hover:bg-[var(--crimson-tint)] border border-black/10 hover:border-[var(--crimson)]/35 shadow-sm flex items-center justify-center text-[var(--crimson)] cursor-pointer transition-[background-color,border-color,box-shadow,transform] duration-150 active:scale-[0.92] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--crimson)] dark:bg-[var(--surface)] dark:border-[var(--border-strong)]"
                                      aria-label={`Remove Option ${L} diagram`}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className={wizLabel}>Explanation (optional)</label>
                        <textarea
                          className={inp + ' min-h-[52px]'}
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
                            bumpEditorSession();
                            initialEditQRef.current = null;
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
                          disabled={uploadingImg}
                        >
                          {uploadingImg ? (
                            <span
                              aria-hidden="true"
                              className="w-3.5 h-3.5 rounded-full border-2 border-white/35 border-t-white animate-spin shrink-0"
                            />
                          ) : (
                            <Check className="w-4 h-4" />
                          )}
                          {uploadingImg ? 'Uploading diagram' : 'Save question'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* JSON MODE */}
                  {qMode === 'json' && (
                    <div className="space-y-2">
                      <p className="text-[13px] leading-[18px] text-[var(--label-2)]">
                        Paste a JSON array with <code className="font-mono text-[var(--label)]">question_text</code>,{' '}
                        <code className="font-mono text-[var(--label)]">option_a..d</code> (or{' '}
                        <code className="font-mono text-[var(--label)]">options[]</code>), and{' '}
                        <code className="font-mono text-[var(--label)]">correct_option</code> (A-D, or 0-3; 1-4 is also detected).
                      </p>
                      <textarea
                        className={inp + ' min-h-[140px] font-mono text-[13.5px] leading-5'}
                        disabled={editingHasSubmissions}
                        value={jsonText}
                        onChange={(e) => {
                          setJsonText(e.target.value);
                          setJsonNumericMode('auto');
                        }}
                        placeholder='[{"question_text":"Find $2+2$","option_a":"3","option_b":"4","option_c":"5","option_d":"6","correct_option":"B"}]'
                      />
                      {jsonPreview && jsonPreview.hasNumericAnswers && (
                        <div
                          className={`rounded-[10px] border p-3 text-[12.5px] space-y-2 ${
                            jsonNumericMode === 'auto' &&
                            (jsonPreview.ambiguousIndexing || jsonPreview.contradictoryIndexing)
                              ? 'border-[var(--amber)]/45 bg-[var(--amber-tint)] text-[var(--amber)]'
                              : 'border-[var(--separator)] bg-[var(--surface-subtle)] text-[var(--label-2)]'
                          }`}
                        >
                          <div className="font-semibold text-[var(--label)]">
                            {jsonPreview.contradictoryIndexing
                              ? 'Conflicting numeric answer indexes (0 and 4 both appear)'
                              : jsonPreview.ambiguousIndexing && jsonNumericMode === 'auto'
                                ? 'Confirm numeric answer indexing before importing'
                                : `Numeric answers mapped as ${jsonPreview.oneIndexedAnswers ? '1-indexed (1=A..4=D)' : '0-indexed (0=A..3=D)'}`}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => setJsonNumericMode('zero')}
                              className={`px-2.5 py-1 rounded-[7px] text-[12px] font-medium border cursor-pointer transition-colors ${
                                (jsonNumericMode === 'zero' || (jsonNumericMode === 'auto' && !jsonPreview.oneIndexedAnswers && !jsonPreview.ambiguousIndexing))
                                  ? 'bg-[var(--accent-fill)] text-white border-transparent'
                                  : 'bg-[var(--surface)] text-[var(--ink)] border-[var(--border)]'
                              }`}
                            >
                              0-indexed (0=A, 1=B, 2=C, 3=D)
                            </button>
                            <button
                              type="button"
                              onClick={() => setJsonNumericMode('one')}
                              className={`px-2.5 py-1 rounded-[7px] text-[12px] font-medium border cursor-pointer transition-colors ${
                                (jsonNumericMode === 'one' || (jsonNumericMode === 'auto' && jsonPreview.oneIndexedAnswers))
                                  ? 'bg-[var(--accent-fill)] text-white border-transparent'
                                  : 'bg-[var(--surface)] text-[var(--ink)] border-[var(--border)]'
                              }`}
                            >
                              1-indexed (1=A, 2=B, 3=C, 4=D)
                            </button>
                          </div>
                          {jsonPreview.numericPreview.length > 0 && (
                            <div className="text-[12px] space-y-0.5 tabular-nums">
                              {jsonPreview.numericPreview.map((item) => (
                                <div key={item.questionNumber} className="truncate">
                                  Q{item.questionNumber}: raw <code className="font-mono">{item.rawValue}</code> {'->'}{' '}
                                  <strong className="text-[var(--label)]">
                                    {item.mappedLetter || 'Unmapped'}
                                  </strong>{' '}
                                  <span className="opacity-75">({item.questionText.slice(0, 42)})</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {jsonPreview && jsonPreview.itemErrors.length > 0 && (
                        <div className="rounded-[10px] border border-[var(--amber)]/45 bg-[var(--amber-tint)]/70 p-3 text-[12.5px] space-y-1.5">
                          <div className="font-semibold text-[var(--amber)] tabular-nums">
                            {jsonPreview.itemErrors.length} item
                            {jsonPreview.itemErrors.length === 1 ? '' : 's'} with issues
                          </div>
                          <ul className="space-y-1 max-h-40 overflow-y-auto pr-1 text-[var(--ink)]">
                            {jsonPreview.itemErrors.map((errItem) => (
                              <li
                                key={errItem.itemNumber}
                                className="rounded-[7px] bg-[var(--surface)]/80 border border-[var(--border)] px-2.5 py-1.5"
                              >
                                <div className="font-medium truncate tabular-nums">
                                  Item {errItem.itemNumber}
                                  {errItem.skipped ? ' (skipped)' : ''}:{' '}
                                  <span className="text-[var(--ink-2)] font-normal">
                                    {errItem.questionText.slice(0, 64)}
                                  </span>
                                </div>
                                <div className="text-[12px] text-[var(--crimson)]">
                                  {errItem.errors.join(' · ')}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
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
                          disabled={editingHasSubmissions}
                          className={`${btnP} flex-1 ${editingHasSubmissions ? 'opacity-45 cursor-not-allowed' : ''}`}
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
                <div className="space-y-2">
                  <div className="rounded-[12px] bg-[var(--surface-subtle)] border border-[var(--separator)] p-3 space-y-1.5 text-[13.5px]">
                    <div className="font-semibold tracking-[-0.015em] text-[16px] leading-tight text-[var(--label)]">
                      {form.title || '(Untitled)'}
                    </div>
                    <div className="text-[var(--label-2)] tabular-nums">
                      {deliveryChannelLabel(form.delivery_channel)} ·{' '}
                      {form.duration_minutes} min · Marks +{form.positive_marks} / −{form.negative_marks}
                    </div>
                    <div className="pt-1 flex flex-wrap items-center gap-2 text-[var(--label)] tabular-nums">
                      <Badge
                        s={resolveEffectiveStatus({ ...form, created_at: form.starts_at ?? Date.now() })}
                      />
                      <span aria-hidden="true" className="opacity-40">·</span>
                      <span className="font-medium text-[13.5px]">
                        {loadingQuestions ? expectedQuestionCount : qs.length} questions · {(loadingQuestions ? expectedQuestionCount : qs.length) * form.positive_marks} max marks
                      </span>
                    </div>
                    {form.status === 'scheduled' && form.starts_at && (
                      <div className="pt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-[var(--accent-text)] tabular-nums">
                        <Calendar className="w-4 h-4 shrink-0" />
                        <span>
                          Opens {formatScheduleCompact(form.starts_at, timezone)}
                          {` · Auto-submits ${formatScheduleCompact(
                            form.ends_at ??
                              form.starts_at + Math.max(1, form.duration_minutes) * 60 * 1000,
                            timezone
                          )}`}
                        </span>
                      </div>
                    )}
                    {editId ? (
                      <button
                        type="button"
                        className={btnS + ' w-full mt-1'}
                        onClick={() => void handleOpenReviewLink()}
                      >
                        <Eye className="w-4 h-4" /> View all questions
                      </button>
                    ) : null}
                    <div className="text-[13px] text-[var(--label-2)]">
                      After close:{' '}
                      <span className="font-medium text-[var(--label)]">
                        {form.allow_practice_after_close
                          ? 'Open for unranked practice'
                          : 'Strictly closed'}
                      </span>
                    </div>
                  </div>

                  {loadingQuestions ? (
                    <QuestionRowsSkeleton rows={3} />
                  ) : (
                  <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-0.5">
                    {qs.slice(0, visibleQuestionCount).map((q, i) => (
                      <div
                        key={q.id}
                        className="rounded-[12px] border border-[var(--separator)] bg-[var(--surface-subtle)] p-3 text-[14px]"
                      >
                        <div className="font-semibold text-[var(--label-2)] text-[12.5px] mb-1">
                          Q{i + 1}
                        </div>
                        {q.question_diagram_url && (
                          <img
                            src={resolveMediaUrl(q.question_diagram_url)}
                            alt={`Q${i + 1} diagram`}
                            className="max-h-20 object-contain rounded-[8px] border border-[var(--separator)] mb-1.5 bg-white p-1"
                          />
                        )}
                        <MathText
                          text={q.question_text}
                          className="text-[14px] leading-5 text-[var(--label)]"
                        />
                        <div className="mt-2 space-y-1 text-[13.5px] text-[var(--label-2)]">
                          {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                            const text = q[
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
                            const isAns = q.correct_option === L;
                            return (
                              <div
                                key={L}
                                className={`flex items-start gap-2 ${
                                  isAns ? 'text-[var(--emerald)] font-medium' : ''
                                }`}
                              >
                                <span
                                  className={`w-[20px] h-[20px] rounded-full flex items-center justify-center text-[12px] font-semibold shrink-0 mt-0.5 ${
                                    isAns
                                      ? 'bg-[var(--emerald)] text-white'
                                      : 'bg-[var(--fill-tertiary)] text-[var(--ink-2)]'
                                  }`}
                                >
                                  {L}
                                </span>
                                <div className="flex-1 min-w-0 space-y-1">
                                  <MathText text={text || '-'} inline />
                                  {optDiagram && (
                                    <img
                                      src={resolveMediaUrl(optDiagram)}
                                      alt={`Q${i + 1} option ${L} diagram`}
                                      className="max-h-14 object-contain rounded-[6px] border border-[var(--separator)] bg-white p-0.5"
                                    />
                                  )}
                                </div>
                                {isAns && (
                                  <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--emerald-tint)] border border-[var(--emerald)]/30 px-1.5 py-0.5 text-[12px] font-semibold text-[var(--emerald)] shrink-0">
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                    Correct
                                  </span>
                                )}
                              </div>
                            );
                          })}
                          {!q.correct_option && (
                            <div className="text-[13px] font-medium text-[var(--amber)] pt-0.5">
                              No correct answer selected
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  )}
                </div>
              )}
            </>
          )}
        </Sheet>
      )}

      {/* Share Exam Sheet */}
      {shareExam && (
        <ShareExamModal
          exam={shareExam}
          botUsername={botUsername}
          appShortName={appShortName}
          studentAppUrl={studentAppUrl}
          studentAppUrlConfigured={studentAppUrlConfigured}
          timezone={timezone}
          onClose={() => setShareExam(null)}
        />
      )}
    </>
  );
}
