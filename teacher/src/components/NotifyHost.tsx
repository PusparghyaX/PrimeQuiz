import React, { useEffect, useRef, useState } from 'react';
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
import { HoldToConfirmButton } from './ui/MicroInteractions';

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

  return (
    <>
      {items.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-15 right-3 sm:right-4 z-[150] flex flex-col gap-2 w-[min(340px,calc(100%-1.5rem))]"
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
                ? 'text-emerald-600 dark:text-emerald-400'
                : item.kind === 'error'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-teal-700 dark:text-teal-500';

            return (
              <div
                key={item.id}
                onMouseEnter={() => pauseToast(item.id)}
                onMouseLeave={() => resumeToast(item.id)}
                onFocus={() => pauseToast(item.id)}
                onBlur={() => resumeToast(item.id)}
                className="animate-notif-in flex items-start gap-2.5 bg-white dark:bg-pq-dark-surface border border-stone-200 dark:border-stone-800 rounded-xl px-3.5 py-2.5 shadow-[0_14px_34px_-12px_rgba(28,25,23,0.18)] dark:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.8)]"
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                    {item.title}
                  </p>
                  {item.detail && (
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 p-0.5 cursor-pointer"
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
            className="animate-fade-in absolute inset-0 bg-stone-950/50 backdrop-blur-sm"
            onClick={() => resolveConfirm(false)}
          />
          <div ref={confirmRef} className="animate-sheet-in relative w-full max-w-sm rounded-2xl bg-white dark:bg-pq-dark-surface border border-stone-200 dark:border-stone-800 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                  confirmReq.danger
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400'
                    : 'bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-900/60 text-teal-700 dark:text-teal-500'
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                  {confirmReq.title}
                </h3>
                <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                  {confirmReq.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="min-h-10 px-4 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-50 dark:hover:bg-stone-800 text-xs sm:text-sm font-semibold text-stone-700 dark:text-stone-200 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                {confirmReq.cancelText || 'Cancel'}
              </button>
              {confirmReq.danger ? (
                <HoldToConfirmButton
                  key={`${confirmReq.title}-${confirmReq.message}`}
                  label={confirmReq.confirmText || 'Confirm'}
                  onConfirm={() => resolveConfirm(true)}
                  className="min-h-10 px-4 rounded-xl text-xs sm:text-sm font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => resolveConfirm(true)}
                  className="min-h-10 px-4 rounded-xl text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 bg-teal-700 hover:bg-teal-800 dark:hover:bg-teal-600"
                >
                  {confirmReq.confirmText || 'Confirm'}
                </button>
              )}
            </div>
            {confirmReq.danger && (
              <p className="text-[11px] text-stone-500 dark:text-stone-400 text-right">
                Press and hold {confirmReq.confirmText || 'Confirm'} to confirm.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
};
