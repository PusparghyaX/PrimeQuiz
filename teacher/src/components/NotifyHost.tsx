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

  const content = (
    <>
      {items.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-16 right-4 z-[150] flex flex-col gap-2 w-[min(350px,calc(100%-2rem))]"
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
                ? 'text-[#248a3d] dark:text-[#30d158]'
                : item.kind === 'error'
                  ? 'text-[#d70015] dark:text-[#ff6961]'
                  : 'text-[#0062ce] dark:text-[#409cff]';

            return (
              <div
                key={item.id}
                onMouseEnter={() => pauseToast(item.id)}
                onMouseLeave={() => resumeToast(item.id)}
                onFocus={() => pauseToast(item.id)}
                onBlur={() => resumeToast(item.id)}
                className="animate-notif-in flex items-start gap-2.5 apple-glass-popover rounded-[13px] px-4 py-3"
              >
                <Icon className={`w-7 h-7 mt-0.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white leading-snug">
                    {item.title}
                  </p>
                  {item.detail && (
                    <p className="text-[12px] text-[var(--label-2)] mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  className="text-[var(--label-3)] hover:text-[var(--label)] p-0.5 rounded-full transition-colors cursor-pointer"
                  aria-label="Dismiss notification"
                >
                  <X className="w-6 h-6" />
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
            className="animate-fade-in absolute inset-0 bg-black/40 dark:bg-black/65 backdrop-blur-[6px]"
            onClick={() => resolveConfirm(false)}
          />
          <div
            ref={confirmRef}
            className="animate-sheet-in relative w-full max-w-[252px] rounded-[18px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.12] p-5 shadow-[var(--shadow-sheet)] space-y-4"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 ${
                  confirmReq.danger
                    ? 'bg-[#ff3b30]/10 dark:bg-[#ff453a]/18 text-[#d70015] dark:text-[#ff6961]'
                    : 'bg-[#007aff]/10 dark:bg-[#0a84ff]/18 text-[#0062ce] dark:text-[#409cff]'
                }`}
              >
                <AlertTriangle className="w-8 h-8" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-[12.5px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-white">
                  {confirmReq.title}
                </h3>
                <p className="text-[12.5px] text-[var(--label-2)] leading-relaxed">
                  {confirmReq.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="min-h-10 px-4 rounded-[10px] bg-[#787880]/12 dark:bg-[#787880]/24 hover:bg-[#787880]/18 dark:hover:bg-[#787880]/34 text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]"
              >
                {confirmReq.cancelText || 'Cancel'}
              </button>
              {confirmReq.danger ? (
                <HoldToConfirmButton
                  key={`${confirmReq.title}-${confirmReq.message}`}
                  label={confirmReq.confirmText || 'Confirm'}
                  onConfirm={() => resolveConfirm(true)}
                  className="min-h-10 px-4 rounded-[10px] text-[12.5px] font-semibold text-white bg-[#d70015] hover:bg-[#b80012] dark:bg-[#ff453a] dark:hover:bg-[#ff5e54] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff3b30]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => resolveConfirm(true)}
                  className="min-h-10 px-4 rounded-[10px] text-[12.5px] font-semibold text-white bg-[#0071ec] hover:bg-[#0060cc] dark:bg-[#0974df] dark:hover:bg-[#1e88f5] transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]"
                >
                  {confirmReq.confirmText || 'Confirm'}
                </button>
              )}
            </div>
            {confirmReq.danger && (
              <p className="text-[11px] text-[var(--label-2)] text-right">
                Press and hold {confirmReq.confirmText || 'Confirm'} to confirm.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
