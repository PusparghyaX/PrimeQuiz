import type { Question } from '../types';

export interface ExamWizardDraft<TForm = Record<string, unknown>> {
  version: 1;
  savedAt: number;
  editId: string | null;
  baseUpdatedAt: number | null;
  step: number;
  form: TForm;
  questions: Question[];
}

const DRAFT_KEY_PREFIX = 'primequiz_exam_draft_v2_';

function safeKeyPart(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || fallback;
}

export function draftStorageKey(teacherId: string, editId: string | null = null): string {
  const owner = safeKeyPart(teacherId, 'default');
  const scope = editId ? `exam_${safeKeyPart(editId, 'unknown')}` : 'new';
  return `${DRAFT_KEY_PREFIX}${owner}_${scope}`;
}

/**
 * Returns false if the server has a newer saved revision than the one
 * this draft was based on, preventing stale draft recovery from
 * overwriting newer saved work.
 */
export function canSafelyRecoverDraft(
  draft: Pick<ExamWizardDraft, 'editId' | 'baseUpdatedAt'> | null,
  serverUpdatedAt: number | null | undefined
): boolean {
  if (!draft) return false;
  if (!draft.editId) return true;
  if (typeof serverUpdatedAt !== 'number' || !Number.isFinite(serverUpdatedAt)) return true;
  if (typeof draft.baseUpdatedAt !== 'number' || !Number.isFinite(draft.baseUpdatedAt)) return false;
  return serverUpdatedAt <= draft.baseUpdatedAt;
}

export function saveExamWizardDraft<TForm>(
  teacherId: string,
  draft: Omit<ExamWizardDraft<TForm>, 'version' | 'savedAt' | 'baseUpdatedAt'> & {
    baseUpdatedAt?: number | null;
  },
  storage: Pick<Storage, 'setItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!storage || !teacherId) return;
  try {
    const payload: ExamWizardDraft<TForm> = {
      version: 1,
      savedAt: Date.now(),
      editId: draft.editId ?? null,
      baseUpdatedAt:
        typeof draft.baseUpdatedAt === 'number' && Number.isFinite(draft.baseUpdatedAt)
          ? draft.baseUpdatedAt
          : null,
      step: draft.step,
      form: draft.form,
      questions: draft.questions,
    };
    storage.setItem(draftStorageKey(teacherId, payload.editId), JSON.stringify(payload));
  } catch {
    // Ignore quota or restricted storage errors
  }
}

export function loadExamWizardDraft<TForm>(
  teacherId: string,
  editIdOrMaxAge: string | null | number = null,
  maxAgeOrStorage?: number | Pick<Storage, 'getItem' | 'removeItem'> | null,
  maybeStorage?: Pick<Storage, 'getItem' | 'removeItem'> | null
): ExamWizardDraft<TForm> | null {
  let editId: string | null = null;
  let maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  let storage: Pick<Storage, 'getItem' | 'removeItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null;

  if (typeof editIdOrMaxAge === 'number') {
    maxAgeMs = editIdOrMaxAge;
    if (maxAgeOrStorage && typeof maxAgeOrStorage === 'object') {
      storage = maxAgeOrStorage;
    }
  } else {
    editId = editIdOrMaxAge;
    if (typeof maxAgeOrStorage === 'number') maxAgeMs = maxAgeOrStorage;
    if (maybeStorage !== undefined) storage = maybeStorage;
  }

  if (!storage || !teacherId) return null;
  const key = draftStorageKey(teacherId, editId);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExamWizardDraft<TForm>>;
    if (parsed?.version !== 1 || !parsed.form || !Array.isArray(parsed.questions)) {
      return null;
    }
    const parsedEditId = typeof parsed.editId === 'string' ? parsed.editId : null;
    if (parsedEditId !== editId) {
      return null;
    }
    if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > maxAgeMs) {
      storage.removeItem(key);
      return null;
    }
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      editId: parsedEditId,
      baseUpdatedAt:
        typeof parsed.baseUpdatedAt === 'number' && Number.isFinite(parsed.baseUpdatedAt)
          ? parsed.baseUpdatedAt
          : null,
      step: typeof parsed.step === 'number' ? parsed.step : 0,
      form: parsed.form,
      questions: parsed.questions,
    };
  } catch {
    return null;
  }
}

export function clearExamWizardDraft(
  teacherId: string,
  editIdOrStorage?: string | null | Pick<Storage, 'removeItem'>,
  maybeStorage?: Pick<Storage, 'removeItem'> | null
): void {
  let editId: string | null = null;
  let storage: Pick<Storage, 'removeItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null;

  if (editIdOrStorage && typeof editIdOrStorage === 'object') {
    storage = editIdOrStorage;
  } else {
    editId = editIdOrStorage ?? null;
    if (maybeStorage !== undefined) storage = maybeStorage;
  }

  if (!storage || !teacherId) return;
  try {
    storage.removeItem(draftStorageKey(teacherId, editId));
  } catch {
    // Ignore restricted storage errors
  }
}
