import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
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
  popup?: boolean;
  /** Denser header/body/footer (exam wizard). */
  compact?: boolean;
};

/**
 * Compact Precision Studio Modal / Drawer Sheet (portaled to document.body)
 */
export function Sheet({ title, subtitle, icon, onClose, children, footer, wide, popup, compact }: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(true, onClose, panelRef);

  const content = (
    <div
      className={`fixed inset-0 z-[120] flex justify-center ${
        popup ? 'items-center p-5' : 'items-end sm:items-center p-0 sm:p-5'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="animate-fade-in absolute inset-0 bg-stone-950/45 dark:bg-black/68 backdrop-blur-[2px]"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        ref={panelRef}
        className={`animate-sheet-in relative w-full ${
          popup ? 'max-w-[420px]' : wide ? 'sm:max-w-5xl' : 'sm:max-w-[540px]'
        } flex flex-col bg-[var(--surface)] ${
          popup ? 'rounded-[14px]' : 'rounded-t-[16px] sm:rounded-[14px]'
        } border border-[var(--border-strong)] shadow-[var(--shadow-lg)] overflow-hidden focus:outline-none`}
        style={{
          maxHeight: popup ? 'min(88dvh, 88vh)' : 'min(92dvh, 92vh)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {!popup && (
          <div
            aria-hidden="true"
            className={`sm:hidden w-10 h-1 rounded-full bg-[var(--border-strong)] mx-auto shrink-0 ${compact ? 'mt-1.5' : 'mt-2'}`}
          />
        )}
        <div className={`flex items-center border-b border-[var(--border)] shrink-0 ${compact ? 'gap-2 px-4 py-2.5' : 'gap-2.5 px-4 py-3.5'}`}>
          {icon ? (
            <div className={`${compact ? 'w-8 h-8 rounded-[7px]' : 'w-9 h-9 rounded-[8px]'} bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0`}>
              {icon}
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className={`${compact ? 'text-[15px]' : 'text-[16px]'} font-semibold tracking-[-0.02em] text-[var(--ink)] leading-tight truncate`}>
              {title}
            </h2>
            {subtitle ? (
              <p className={`${compact ? 'text-[12px]' : 'text-[13px] mt-0.5'} text-[var(--ink-3)] leading-snug truncate`}>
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
            className={`${compact ? 'w-10 h-10 sm:w-9 sm:h-9' : 'w-10 h-10 sm:w-9 sm:h-9'} rounded-[8px] hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] active:scale-[0.94] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] shrink-0 cursor-pointer transition-[background-color,color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] touch-manipulation`}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`${compact ? 'p-3.5 sm:p-5' : 'p-5 sm:p-5'} overflow-y-auto flex-1 overscroll-contain min-h-0`}>
          {children}
        </div>

        {footer ? (
          <div className={`shrink-0 border-t border-[var(--border)] bg-[var(--surface)] ${compact ? 'px-4 py-2.5' : 'px-4 py-3.5'}`}>
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
