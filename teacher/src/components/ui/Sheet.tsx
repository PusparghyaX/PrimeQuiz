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
  /** Small centered popup box (all screen sizes) instead of bottom sheet. */
  popup?: boolean;
};

/**
 * Apple HIG Modal Sheet:
 * - Mobile: iOS bottom sheet with grabber pill and concentric 24px top radius.
 * - Desktop: Centered macOS sheet with spring presentation and crisp opaque interior.
 */
export function Sheet({ title, subtitle, icon, onClose, children, footer, wide, popup }: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(true, onClose, panelRef);
  const content = (
    <div
      className={`fixed inset-0 z-[120] flex justify-center ${
        popup ? 'items-center p-4' : 'items-end sm:items-center p-0 sm:p-4'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="animate-fade-in absolute inset-0 bg-black/38 dark:bg-black/62 backdrop-blur-[6px]"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        ref={panelRef}
        className={`animate-sheet-in relative w-full ${
          popup ? 'max-w-[308px]' : wide ? 'sm:max-w-5xl' : 'sm:max-w-md md:max-w-lg'
        } flex flex-col bg-white dark:bg-[#1c1c1e] ${
          popup ? 'rounded-[18px]' : 'rounded-t-[24px] sm:rounded-[18px]'
        } border border-black/[0.08] dark:border-white/[0.12] shadow-[var(--shadow-sheet)] overflow-hidden`}
        style={{
          maxHeight: popup ? 'min(88dvh, 88vh)' : 'min(92dvh, 92vh)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {popup ? null : (
          <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0" aria-hidden="true">
            <span className="w-9 h-[22px] rounded-full bg-black/15 dark:bg-white/20" />
          </div>
        )}
        <div className="flex items-center gap-3 border-b border-[var(--separator)] px-5 py-4 shrink-0">
          {icon ? (
            <div className="w-9 h-9 rounded-[9px] bg-[#007aff]/10 dark:bg-[#0a84ff]/18 text-[#0062ce] dark:text-[#409cff] flex items-center justify-center shrink-0">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="text-[11px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-white leading-tight truncate">
              {title}
            </h2>
            {subtitle ? (
              <p className="text-[12.5px] text-[var(--label-2)] leading-snug truncate mt-0.5">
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
            className="w-8 h-8 rounded-full bg-[#787880]/12 dark:bg-[#787880]/28 hover:bg-[#787880]/20 dark:hover:bg-[#787880]/40 flex items-center justify-center text-[var(--label-2)] hover:text-[var(--label)] shrink-0 cursor-pointer transition-[background-color,transform] duration-150 active:scale-[0.92] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]"
            aria-label="Close"
          >
            <X className="w-7 h-7 stroke-[2.25]" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 overscroll-contain min-h-0">
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-[var(--separator)] px-5 py-4 bg-white dark:bg-[#1c1c1e]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
