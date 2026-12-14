import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { useModalA11y } from '../../lib/useModalA11y';

type Props = {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
};

/**
 * Responsive GPU-accelerated modal sheet covering floating nav (z-[100] > z-40); supports `wide` mode for split-pane OCR workbench.
 */
export function Sheet({ title, subtitle, icon, onClose, children, footer, wide }: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(true, onClose, panelRef);
  return (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="animate-fade-in absolute inset-0 bg-stone-950/60"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        ref={panelRef}
        className={`animate-sheet-in relative w-full ${
          wide ? 'sm:max-w-5xl' : 'sm:max-w-md md:max-w-lg'
        } flex flex-col bg-white dark:bg-pq-dark-surface rounded-t-[20px] sm:rounded-[20px] shadow-2xl border border-stone-200 dark:border-stone-800`}
        style={{
          maxHeight: 'min(95dvh, 95vh)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0" aria-hidden="true"><span className="w-9 h-[5px] rounded-full bg-stone-300 dark:bg-stone-600" /></div>
        <div className="flex items-center gap-2.5 border-b border-stone-200/80 dark:border-stone-800 px-4 py-3 rounded-t-[20px] shrink-0">
          {icon ? (
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900/60 text-teal-700 dark:text-teal-500 flex items-center justify-center shrink-0">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold tracking-tight text-stone-900 dark:text-stone-100 leading-tight truncate">
              {title}
            </h2>
            {subtitle ? (
              <p className="text-[13px] text-stone-500 dark:text-stone-400 leading-tight truncate mt-0.5">
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }}
            className="w-11 h-11 rounded-full border border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-control flex items-center justify-center text-stone-500 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-stone-800 shrink-0 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3.5 overflow-y-auto flex-1 overscroll-contain min-h-0">
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-stone-200/80 dark:border-stone-800 px-4 py-3 bg-white dark:bg-pq-dark-surface rounded-b-none sm:rounded-b-[20px]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
