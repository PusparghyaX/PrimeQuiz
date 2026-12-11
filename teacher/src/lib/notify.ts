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
  pendingConfirm = null;
  emitConfirm();
  req?.resolve(result);
}

export function confirmAsync(
  message: string,
  opts?: { title?: string; confirmText?: string; cancelText?: string; danger?: boolean }
): Promise<boolean> {
  return new Promise((resolve) => {
    pendingConfirm = {
      message,
      title: opts?.title || 'Confirm action',
      confirmText: opts?.confirmText || 'Confirm',
      cancelText: opts?.cancelText || 'Cancel',
      danger: opts?.danger,
      resolve,
    };
    emitConfirm();
  });
}

export function dismissToast(id: string): void {
  activeToasts = activeToasts.filter((t) => t.id !== id);
  emitToasts();
}

export function notify(kind: ToastKind, title: string, detail?: string): void {
  const item: ToastItem = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    title,
    detail,
    createdAt: Date.now(),
  };
  activeToasts = [item, ...activeToasts].slice(0, 4);
  emitToasts();

  setTimeout(() => {
    dismissToast(item.id);
  }, 4000);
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
