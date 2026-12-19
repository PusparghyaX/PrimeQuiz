import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import {
  dismissToast,
  pauseToast,
  resolveConfirm,
  resumeToast,
  subscribeConfirm,
  subscribeToasts,
  type ConfirmRequest,
  type ToastItem,
} from '../lib/notify';
import { useModalA11y } from '../lib/useModalA11y';

export const NotifyHost: React.FC = () => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const confirmRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(Boolean(confirmReq), () => resolveConfirm(false), confirmRef);

  useEffect(() => {
    const u1 = subscribeToasts(setItems);
    const u2 = subscribeConfirm(setConfirmReq);
    return () => {
      u1();
      u2();
    };
  }, []);

  const content = (
    <>
      {items.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-[76px] right-4 z-[150] flex flex-col gap-2 w-[min(350px,calc(100%-2rem))]"
        >
          {items.map((item) => {
            const Icon =
              item.kind === 'success'
                ? CheckCircle2
                : item.kind === 'error'
                  ? AlertCircle
                  : item.kind === 'loading'
                    ? Loader2
                    : Info;
            const iconColor =
              item.kind === 'success'
                ? 'text-[var(--emerald)]'
                : item.kind === 'error'
                  ? 'text-[var(--crimson)]'
                  : item.kind === 'loading'
                    ? 'text-[var(--accent-text)] animate-spin'
                    : 'text-[var(--accent-text)]';
            const surfaceClass =
              item.kind === 'success'
                ? 'bg-[var(--surface)] border-[var(--emerald)]/35 shadow-[var(--shadow-md)]'
                : item.kind === 'error'
                  ? 'bg-[var(--surface)] border-[var(--crimson)]/40 shadow-[var(--shadow-md)]'
                  : item.kind === 'loading'
                    ? 'bg-[var(--surface)] border-[var(--accent)]/35 shadow-[var(--shadow-md)]'
                    : 'studio-popover';
            const tintClass =
              item.kind === 'success'
                ? 'bg-[var(--emerald-tint)] text-[var(--emerald)]'
                : item.kind === 'error'
                  ? 'bg-[var(--crimson-tint)] text-[var(--crimson)]'
                  : item.kind === 'loading'
                    ? 'bg-[var(--accent-tint)] text-[var(--accent-text)]'
                    : 'bg-[var(--surface-subtle)] text-[var(--accent-text)]';
            const kindLabel =
              item.kind === 'success'
                ? 'Success'
                : item.kind === 'error'
                  ? 'Error'
                  : item.kind === 'loading'
                    ? 'Loading'
                    : '';

            return (
              <div
                key={item.id}
                role={item.kind === 'error' ? 'alert' : 'status'}
                aria-busy={item.kind === 'loading' || undefined}
                onMouseEnter={() => pauseToast(item.id)}
                onMouseLeave={() => resumeToast(item.id)}
                onFocus={() => pauseToast(item.id)}
                onBlur={() => resumeToast(item.id)}
                className={`animate-notif-in flex items-start gap-2.5 border rounded-[12px] px-3.5 py-3 ${surfaceClass}`}
              >
                <span
                  className={`w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 mt-0.5 ${tintClass}`}
                >
                  <Icon className={`w-4 h-4 ${iconColor}`} />
                </span>
                <div className="min-w-0 flex-1">
                  {kindLabel && (
                    <span
                      className={`block text-[12px] font-semibold mb-0.5 ${
                        item.kind === 'success'
                          ? 'text-[var(--emerald)]'
                          : item.kind === 'error'
                            ? 'text-[var(--crimson)]'
                            : 'text-[var(--accent-text)]'
                      }`}
                    >
                      {kindLabel}
                    </span>
                  )}
                  <p className="text-[13.5px] font-semibold text-[var(--ink)] leading-snug">
                    {item.title}
                  </p>
                  {item.detail && (
                    <p className="text-[12.5px] text-[var(--ink-2)] mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  className="w-8 h-8 -mr-1 -mt-1 flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] rounded-[7px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer shrink-0"
                  aria-label="Dismiss notification"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {confirmReq && (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center p-5"
          role="alertdialog"
          aria-modal="true"
        >
          <div
            className="animate-fade-in absolute inset-0 bg-stone-950/45 dark:bg-black/68 backdrop-blur-[2px]"
            onClick={() => resolveConfirm(false)}
          />
          <div
            ref={confirmRef}
            className="animate-sheet-in relative w-full max-w-[360px] rounded-[14px] bg-[var(--surface)] border border-[var(--border-strong)] p-5 shadow-[var(--shadow-lg)] space-y-4"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 ${
                  confirmReq.danger
                    ? 'bg-[var(--crimson-tint)] text-[var(--crimson)]'
                    : 'bg-[var(--accent-tint)] text-[var(--accent-text)]'
                }`}
              >
                <AlertTriangle className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                  {confirmReq.title}
                </h3>
                <p className="text-[14px] text-[var(--ink-2)] leading-relaxed">
                  {confirmReq.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="h-10 px-4 rounded-[9px] bg-[var(--surface-subtle)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[14px] font-semibold text-[var(--ink)] transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {confirmReq.cancelText || 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => resolveConfirm(true)}
                className={`h-10 px-4 rounded-[9px] text-[14px] font-semibold text-white transition-[filter,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 ${
                  confirmReq.danger
                    ? 'bg-[var(--crimson)] hover:brightness-95 focus-visible:ring-[var(--crimson)]'
                    : 'bg-[var(--accent-fill)] hover:bg-[var(--accent-fill-hover)] focus-visible:ring-[var(--accent)]'
                }`}
              >
                {confirmReq.confirmText || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
