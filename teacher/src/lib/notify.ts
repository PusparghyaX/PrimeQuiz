export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
  createdAt: number;
}

export interface ConfirmRequest {
  message: string;
  title?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  resolve: (value: boolean) => void;
}

type ToastListener = (items: ToastItem[]) => void;
type ConfirmListener = (req: ConfirmRequest | null) => void;

const toastListeners = new Set<ToastListener>();
const confirmListeners = new Set<ConfirmListener>();

let activeToasts: ToastItem[] = [];
let pendingConfirm: ConfirmRequest | null = null;
const confirmQueue: ConfirmRequest[] = [];

function emitToasts() {
  const snapshot = [...activeToasts];
  toastListeners.forEach((fn) => fn(snapshot));
}

function emitConfirm() {
  confirmListeners.forEach((fn) => fn(pendingConfirm));
}

export function subscribeToasts(fn: ToastListener): () => void {
  toastListeners.add(fn);
  fn([...activeToasts]);
  return () => {
    toastListeners.delete(fn);
  };
}

export function subscribeConfirm(fn: ConfirmListener): () => void {
  confirmListeners.add(fn);
  fn(pendingConfirm);
  return () => {
    confirmListeners.delete(fn);
  };
}

export function resolveConfirm(result: boolean): void {
  const req = pendingConfirm;
  // Advance the queue so a confirm requested while another was open is
  // shown next instead of overwriting (and orphaning) the first promise.
  pendingConfirm = confirmQueue.shift() ?? null;
  emitConfirm();
  req?.resolve(result);
}

export function confirmAsync(
  message: string,
  opts?: { title?: string; confirmText?: string; cancelText?: string; danger?: boolean }
): Promise<boolean> {
  return new Promise((resolve) => {
    const req: ConfirmRequest = {
      message,
      title: opts?.title || 'Confirm action',
      confirmText: opts?.confirmText || 'Confirm',
      cancelText: opts?.cancelText || 'Cancel',
      danger: opts?.danger,
      resolve,
    };
    if (pendingConfirm) {
      confirmQueue.push(req);
    } else {
      pendingConfirm = req;
      emitConfirm();
    }
  });
}

interface ToastTimer {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
}

const toastTimers = new Map<string, ToastTimer>();

function scheduleToastDismiss(id: string, ms: number) {
  const entry: ToastTimer = {
    timer: setTimeout(() => dismissToast(id), ms),
    remainingMs: ms,
    startedAt: Date.now(),
  };
  toastTimers.set(id, entry);
}

export function dismissToast(id: string): void {
  const entry = toastTimers.get(id);
  if (entry?.timer) clearTimeout(entry.timer);
  toastTimers.delete(id);
  activeToasts = activeToasts.filter((t) => t.id !== id);
  emitToasts();
}

/** Pause auto-dismiss while the user hovers/focuses a toast. */
export function pauseToast(id: string): void {
  const entry = toastTimers.get(id);
  if (!entry || !entry.timer) return;
  clearTimeout(entry.timer);
  entry.timer = null;
  entry.remainingMs = Math.max(0, entry.remainingMs - (Date.now() - entry.startedAt));
}

export function resumeToast(id: string): void {
  const entry = toastTimers.get(id);
  if (!entry || entry.timer) return;
  scheduleToastDismiss(id, Math.max(entry.remainingMs, 1000));
}

export function notify(kind: ToastKind, title: string, detail?: string): void {
  const item: ToastItem = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    title,
    detail,
    createdAt: Date.now(),
  };
  const dropped = activeToasts.slice(3);
  dropped.forEach((t) => {
    const entry = toastTimers.get(t.id);
    if (entry?.timer) clearTimeout(entry.timer);
    toastTimers.delete(t.id);
  });
  activeToasts = [item, ...activeToasts].slice(0, 4);
  emitToasts();

  // Errors stay longer so long messages can actually be read.
  scheduleToastDismiss(item.id, kind === 'error' ? 8000 : 4000);
}

export function toastSuccess(title: string, detail?: string): void {
  notify('success', title, detail);
}

export function toastError(title: string, detail?: string): void {
  notify('error', title, detail);
}

export function toastInfo(title: string, detail?: string): void {
  notify('info', title, detail);
}
