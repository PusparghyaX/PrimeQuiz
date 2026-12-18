import type { Question } from '../types';

export interface ExamWizardDraft<TForm = Record<string, unknown>> {
  version: 1;
  savedAt: number;
  editId: string | null;
  step: number;
  form: TForm;
  questions: Question[];
}

const DRAFT_KEY_PREFIX = 'primequiz_exam_draft_v1_';

function draftStorageKey(teacherId: string): string {
  return `${DRAFT_KEY_PREFIX}${teacherId || 'default'}`;
}

export function saveExamWizardDraft<TForm>(
  teacherId: string,
  draft: Omit<ExamWizardDraft<TForm>, 'version' | 'savedAt'>,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!storage) return;
  try {
    const payload: ExamWizardDraft<TForm> = {
      version: 1,
      savedAt: Date.now(),
      ...draft,
    };
    storage.setItem(draftStorageKey(teacherId), JSON.stringify(payload));
  } catch {
    // Ignore quota or restricted storage errors
  }
}

export function loadExamWizardDraft<TForm>(
  teacherId: string,
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): ExamWizardDraft<TForm> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(draftStorageKey(teacherId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExamWizardDraft<TForm>>;
    if (parsed?.version !== 1 || !parsed.form || !Array.isArray(parsed.questions)) {
      return null;
    }
    if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > maxAgeMs) {
      storage.removeItem(draftStorageKey(teacherId));
      return null;
    }
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      editId: typeof parsed.editId === 'string' ? parsed.editId : null,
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
  storage: Pick<Storage, 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!storage) return;
  try {
    storage.removeItem(draftStorageKey(teacherId));
  } catch {
    // Ignore restricted storage errors
  }
}
