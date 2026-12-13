import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { motion } from 'motion/react';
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
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.16 }}
        className="absolute inset-0 bg-black/50"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <motion.div
        ref={panelRef}
        initial={{ opacity: 0, y: 18, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className={`relative w-full ${
          wide ? 'sm:max-w-5xl' : 'sm:max-w-md md:max-w-lg'
        } flex flex-col bg-white dark:bg-[#14171D] rounded-t-2xl sm:rounded-2xl shadow-2xl border border-stone-200/90 dark:border-stone-800`}
        style={{
          maxHeight: 'min(95dvh, 95vh)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          willChange: 'transform, opacity',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-stone-200/80 dark:border-stone-800 px-4 py-3 rounded-t-2xl shrink-0">
          {icon ? (
            <div className="w-8 h-8 rounded-xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-200 flex items-center justify-center shrink-0">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-stone-900 dark:text-stone-100 leading-tight truncate">
              {title}
            </h2>
            {subtitle ? (
              <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-tight truncate mt-0.5">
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
            className="w-8 h-8 rounded-xl border border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#1A1E26] flex items-center justify-center text-stone-500 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-stone-800 shrink-0 cursor-pointer transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3.5 overflow-y-auto flex-1 overscroll-contain min-h-0">
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-stone-200/80 dark:border-stone-800 px-4 py-3 bg-white dark:bg-[#14171D] rounded-b-none sm:rounded-b-2xl">
            {footer}
          </div>
        ) : null}
      </motion.div>
    </div>
  );
}
