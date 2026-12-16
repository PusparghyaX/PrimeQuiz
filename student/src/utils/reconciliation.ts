import type {
  AttemptResultRecord,
  LocalAttemptState,
  OptionKey,
  QuestionReviewItem,
} from '../types';

/**
 * Explicit deadline policy for expired ranked attempts. Answers that only
 * exist on this device after the deadline are not graded. The student is
 * told this plainly and the unsynced copy is kept until the result is
 * acknowledged, instead of being silently deleted.
 */
export const OFFLINE_UNSYNCED_WARNING =
  'Only answers last saved on the server counted. Offline changes that did not sync did not count.';

export const OFFLINE_UNSYNCED_PENDING_WARNING =
  'Only answers last saved on the server will count. Offline changes that did not sync will not count.';

export interface UnsyncedOfflineCopy {
  answers: Record<string, OptionKey>;
  clearedQuestionIds: string[];
  hasUnsyncedChanges: boolean;
}

/**
 * Work out which local changes are not reflected in the graded answers.
 * When the graded answers are unknown (solutions hidden or unavailable),
 * preserve the whole local copy rather than guessing that it counted.
 */
export function diffOfflineUnsyncedChanges(params: {
  answers: Record<string, OptionKey>;
  clearedQuestionIds?: string[];
  gradedAnswers: Record<string, OptionKey | null> | null;
}): UnsyncedOfflineCopy {
  const cleared = (params.clearedQuestionIds ?? []).filter(
    (id) => typeof id === 'string' && id && !(id in params.answers)
  );
  if (!params.gradedAnswers) {
    const answers = { ...params.answers };
    return {
      answers,
      clearedQuestionIds: [...new Set(cleared)],
      hasUnsyncedChanges: Object.keys(answers).length > 0 || cleared.length > 0,
    };
  }
  const graded = params.gradedAnswers;
  const answers: Record<string, OptionKey> = {};
  for (const [questionId, option] of Object.entries(params.answers)) {
    if (!(questionId in graded) || graded[questionId] !== option) {
      answers[questionId] = option;
    }
  }
  const clearedQuestionIds = [...new Set(cleared)].filter(
    (questionId) => !(questionId in graded) || graded[questionId] !== null
  );
  return {
    answers,
    clearedQuestionIds,
    hasUnsyncedChanges:
      Object.keys(answers).length > 0 || clearedQuestionIds.length > 0,
  };
}

export function snapshotOfflineCopy(
  snapshot: Pick<LocalAttemptState, 'answers' | 'clearedQuestionIds'>,
  gradedAnswers: Record<string, OptionKey | null> | null
): UnsyncedOfflineCopy {
  return diffOfflineUnsyncedChanges({
    answers: snapshot.answers ?? {},
    clearedQuestionIds: snapshot.clearedQuestionIds ?? [],
    gradedAnswers,
  });
}

export function gradedAnswersFromReviewItems(
  reviewItems: QuestionReviewItem[]
): Record<string, OptionKey | null> {
  const graded: Record<string, OptionKey | null> = {};
  for (const item of reviewItems) {
    graded[item.question.id] = item.selectedOption;
  }
  return graded;
}

/** Remove the preserved unsynced copy once the student acknowledges it. */
export function acknowledgeOfflineUnsyncedResult(
  record: AttemptResultRecord
): AttemptResultRecord {
  return {
    ...record,
    offlineUnsyncedChangesDidNotCount: undefined,
    unsyncedAnswers: undefined,
    unsyncedClearedQuestionIds: undefined,
  };
}
