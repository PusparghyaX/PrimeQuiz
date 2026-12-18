export const TERMINAL_SUBMIT_STATUSES = new Set([400, 401, 403, 404, 409, 410, 422]);
export const MAX_AUTO_SUBMIT_RETRIES = 8;

export interface SubmitFailureClassification {
  terminal: boolean;
  shouldScheduleRetry: boolean;
  nextAttempts: number;
  delayMs: number;
  bannerMessage: string;
}

export function classifySubmitFailure(params: {
  err: unknown;
  autoSubmitted: boolean;
  attemptsSoFar: number;
}): SubmitFailureClassification {
  const rawMessage =
    params.err instanceof Error && params.err.message
      ? params.err.message
      : 'Submission failed. Your answers are saved on this device.';

  const rawStatus =
    typeof params.err === 'object' && params.err !== null && 'status' in params.err
      ? (params.err as { status?: unknown }).status
      : 0;
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : 0;

  if (TERMINAL_SUBMIT_STATUSES.has(status)) {
    return {
      terminal: true,
      shouldScheduleRetry: false,
      nextAttempts: params.attemptsSoFar,
      delayMs: 0,
      bannerMessage: `Submission could not be completed (${rawMessage}). Your answers remain saved locally.`,
    };
  }

  if (!params.autoSubmitted) {
    return {
      terminal: false,
      shouldScheduleRetry: false,
      nextAttempts: params.attemptsSoFar,
      delayMs: 0,
      bannerMessage: `Submission failed: ${rawMessage} Your answers are saved - tap Retry to try again.`,
    };
  }

  const nextAttempts = params.attemptsSoFar + 1;
  if (nextAttempts > MAX_AUTO_SUBMIT_RETRIES) {
    return {
      terminal: true,
      shouldScheduleRetry: false,
      nextAttempts,
      delayMs: 0,
      bannerMessage: `Auto-submit stopped after ${MAX_AUTO_SUBMIT_RETRIES} retries (${rawMessage}). Your answers are saved on this device - tap Retry submit when back online.`,
    };
  }

  const delayMs = Math.min(30_000, 3_000 * 2 ** (nextAttempts - 1));
  return {
    terminal: false,
    shouldScheduleRetry: true,
    nextAttempts,
    delayMs,
    bannerMessage: `Auto-submit failed: ${rawMessage} Retrying automatically (${nextAttempts}/${MAX_AUTO_SUBMIT_RETRIES}).`,
  };
}
