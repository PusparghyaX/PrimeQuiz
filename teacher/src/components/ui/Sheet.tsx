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
  /** Small centered popup box (all screen sizes) instead of bottom sheet. */
  popup?: boolean;
};

/**
 * Responsive GPU-accelerated modal sheet covering floating nav (z-[100] > z-40); supports `wide` mode for split-pane OCR workbench.
 */
export function Sheet({ title, subtitle, icon, onClose, children, footer, wide, popup }: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(true, onClose, panelRef);
  return (
    <div
      className={`fixed inset-0 z-[100] flex justify-center ${popup ? 'items-center p-4' : 'items-end sm:items-center p-0 sm:p-3'}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="animate-fade-in absolute inset-0 bg-stone-950/45 backdrop-blur-sm"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        ref={panelRef}
        className={`animate-sheet-in relative w-full ${
          popup ? 'max-w-[440px]' : wide ? 'sm:max-w-5xl' : 'sm:max-w-md md:max-w-lg'
        } flex flex-col bg-white/95 dark:bg-pq-dark-surface/95 backdrop-blur-md ${popup ? 'rounded-xl' : 'rounded-t-xl sm:rounded-xl'} shadow-xl border border-stone-200 dark:border-stone-800`}
        style={{
          maxHeight: popup ? 'min(88dvh, 88vh)' : 'min(95dvh, 95vh)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        onClick={(e) => e.stopPropagation()}
      >
        {popup ? null : <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0" aria-hidden="true"><span className="w-8 h-1 rounded-full bg-stone-300 dark:bg-stone-600" /></div>}
        <div className="flex items-center gap-3 border-b border-stone-200 dark:border-stone-800 px-5 py-4 rounded-t-xl shrink-0">
          {icon ? (
            <div className="w-8 h-8 rounded-lg bg-stone-50 dark:bg-pq-dark-control border border-stone-200 dark:border-stone-700 text-teal-700 dark:text-teal-500 flex items-center justify-center shrink-0">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100 leading-tight truncate">
              {title}
            </h2>
            {subtitle ? (
              <p className="text-[13px] text-stone-600 dark:text-stone-400 leading-snug truncate mt-0.5">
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
            className="w-9 h-9 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control flex items-center justify-center text-stone-500 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-stone-800 shrink-0 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 overscroll-contain min-h-0">
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-stone-200 dark:border-stone-800 px-5 py-4 bg-white dark:bg-pq-dark-surface rounded-b-none sm:rounded-b-xl">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
