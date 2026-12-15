import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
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
                  : Info;
            const iconColor =
              item.kind === 'success'
                ? 'text-[var(--emerald)]'
                : item.kind === 'error'
                  ? 'text-[var(--crimson)]'
                  : 'text-[var(--accent-text)]';

            return (
              <div
                key={item.id}
                onMouseEnter={() => pauseToast(item.id)}
                onMouseLeave={() => resumeToast(item.id)}
                onFocus={() => pauseToast(item.id)}
                onBlur={() => resumeToast(item.id)}
                className="animate-notif-in flex items-start gap-2.5 studio-popover rounded-[12px] px-3.5 py-3"
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-[var(--ink)] leading-snug">
                    {item.title}
                  </p>
                  {item.detail && (
                    <p className="text-[12px] text-[var(--ink-2)] mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  className="text-[var(--ink-3)] hover:text-[var(--ink)] p-0.5 rounded-md transition-colors cursor-pointer"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {confirmReq && (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div
            className="animate-fade-in absolute inset-0 bg-slate-950/45 dark:bg-black/65 backdrop-blur-[4px]"
            onClick={() => resolveConfirm(false)}
          />
          <div
            ref={confirmRef}
            className="animate-sheet-in relative w-full max-w-[360px] rounded-[14px] bg-[var(--surface)] border border-[var(--border-strong)] p-5 shadow-[var(--shadow-lg)] space-y-4"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${
                  confirmReq.danger
                    ? 'bg-[var(--crimson-tint)] text-[var(--crimson)]'
                    : 'bg-[var(--accent-tint)] text-[var(--accent-text)]'
                }`}
              >
                <AlertTriangle className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                  {confirmReq.title}
                </h3>
                <p className="text-[13px] text-[var(--ink-2)] leading-relaxed">
                  {confirmReq.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="h-9 px-3.5 rounded-[9px] bg-[var(--surface-subtle)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[13px] font-semibold text-[var(--ink)] transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                {confirmReq.cancelText || 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => resolveConfirm(true)}
                className={`h-9 px-4 rounded-[9px] text-[13px] font-semibold text-white transition-[filter,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 ${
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
