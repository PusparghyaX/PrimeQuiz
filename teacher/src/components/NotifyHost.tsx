import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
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

  return (
    <>
      {items.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-15 right-3 sm:right-4 z-[150] flex flex-col gap-2 w-[min(340px,calc(100vw-1.5rem))]"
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
                className="animate-notif-in flex items-start gap-2.5 bg-white dark:bg-[#14171D] border border-stone-200 dark:border-stone-800 rounded-xl px-3.5 py-2.5 shadow-lg"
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
            className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => resolveConfirm(false)}
          />
          <div ref={confirmRef} className="relative w-full max-w-xs rounded-xl bg-white dark:bg-[#14171D] border border-stone-200 dark:border-stone-800 p-4 shadow-2xl space-y-3">
            <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
              {confirmReq.title}
            </h3>
            <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              {confirmReq.message}
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="flex-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1A1E26] hover:bg-stone-50 dark:hover:bg-stone-800 py-2 text-xs font-semibold text-stone-700 dark:text-stone-200 cursor-pointer"
              >
                {confirmReq.cancelText || 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => resolveConfirm(true)}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold text-white cursor-pointer ${
                  confirmReq.danger
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-teal-700 hover:bg-teal-800'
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
};
