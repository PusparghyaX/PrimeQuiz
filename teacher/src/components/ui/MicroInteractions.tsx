import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import { toastInfo } from '../../lib/notify';

/**
 * Premium micro-interactions for the teacher portal.
 *
 * Performance rules kept throughout: transform/opacity/stroke only, no
 * backdrop-filter blur, no layout animation. Every animation is short and
 * collapses under prefers-reduced-motion via the global rule in index.css
 * (the hold-to-confirm fill is the one exception — it is progress feedback,
 * not decoration, so it keeps its real duration).
 */

/* ------------------------------------------------------------------ */
/* AsyncButton: idle -> spinner -> check morph (or error)              */
/* ------------------------------------------------------------------ */

export type AsyncStatus = 'idle' | 'loading' | 'success' | 'error';

/**
 * Status state for an AsyncButton. `setTransient` shows success/error for a
 * moment then returns to idle; plain `setStatus` is for flows that unmount
 * or stay busy after succeeding (e.g. login profile sync).
 */
export function useAsyncStatus(resetMs = 1600) {
  const [status, setStatus] = useState<AsyncStatus>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const setTransient = useCallback(
    (next: AsyncStatus) => {
      clearTimer();
      setStatus(next);
      if (next === 'success' || next === 'error') {
        timerRef.current = setTimeout(() => setStatus('idle'), resetMs);
      }
    },
    [clearTimer, resetMs]
  );

  const setPersistent = useCallback(
    (next: AsyncStatus) => {
      clearTimer();
      setStatus(next);
    },
    [clearTimer]
  );

  useEffect(() => clearTimer, [clearTimer]);

  return { status, setStatus: setPersistent, setTransient };
}

function StatusIcon({ status, idleIcon }: { status: AsyncStatus; idleIcon?: React.ReactNode }) {
  if (status === 'loading') {
    return (
      <span
        aria-hidden="true"
        className="w-3.5 h-3.5 shrink-0 rounded-full border-2 border-current/30 border-t-current animate-spin"
      />
    );
  }
  if (status === 'success') {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-4 h-4 shrink-0 pq-pop"
      >
        <path d="M20 6 9 17l-5-5" className="pq-check-path" />
      </svg>
    );
  }
  if (status === 'error') {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        className="w-4 h-4 shrink-0 pq-pop"
      >
        <path d="M18 6 6 18M6 6l12 12" className="pq-check-path" />
      </svg>
    );
  }
  return idleIcon ? <>{idleIcon}</> : null;
}

export interface AsyncButtonProps {
  status: AsyncStatus;
  /** Idle label. */
  children: React.ReactNode;
  loadingLabel?: React.ReactNode;
  successLabel?: React.ReactNode;
  errorLabel?: React.ReactNode;
  idleIcon?: React.ReactNode;
  type?: 'button' | 'submit';
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /**
   * When set (and not busy), the button looks disabled but stays tappable:
   * tapping explains why instead of doing nothing (aria-disabled pattern).
   * The click is always swallowed, so a submit button never submits.
   */
  disabledReason?: string | null;
  /** Custom explanation (toast + shake etc). Defaults to an info toast. */
  onDisabledTap?: (reason: string) => void;
  ariaLabel?: string;
}

export function AsyncButton({
  status,
  children,
  loadingLabel,
  successLabel,
  errorLabel,
  idleIcon,
  type = 'button',
  className = '',
  onClick,
  disabledReason,
  onDisabledTap,
  ariaLabel,
}: AsyncButtonProps) {
  const busy = status === 'loading';
  const explained = Boolean(disabledReason) && !busy && status === 'idle';
  const label =
    status === 'loading'
      ? (loadingLabel ?? children)
      : status === 'success'
        ? (successLabel ?? children)
        : status === 'error'
          ? (errorLabel ?? children)
          : children;

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (busy || status === 'success') {
      e.preventDefault();
      return;
    }
    if (explained && disabledReason) {
      e.preventDefault();
      if (onDisabledTap) onDisabledTap(disabledReason);
      else toastInfo(disabledReason);
      return;
    }
    onClick?.(e);
  };

  return (
    <button
      type={type}
      onClick={handleClick}
      aria-disabled={busy || explained || undefined}
      aria-busy={busy || undefined}
      aria-label={ariaLabel}
      title={explained ? disabledReason ?? undefined : undefined}
      className={`${className} ${
        status === 'success' ? 'pq-btn-success' : status === 'error' ? 'pq-btn-error pq-shake-sm' : ''
      } ${explained ? 'opacity-55 cursor-not-allowed' : ''} ${busy ? 'cursor-wait' : ''}`}
    >
      <StatusIcon status={status} idleIcon={idleIcon} />
      <span key={status} className="pq-label-in">
        {label}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Shake on error                                                      */
/* ------------------------------------------------------------------ */

/**
 * Attach `ref` to a form/card and call `shake()` on a validation or submit
 * error. Re-triggers cleanly via class removal + reflow; no remount, so
 * input focus and values are untouched.
 */
export function useShake<T extends HTMLElement = HTMLFormElement>() {
  const ref = useRef<T | null>(null);
  const shake = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('pq-shake');
    void el.offsetWidth; // restart the animation
    el.classList.add('pq-shake');
    el.addEventListener('animationend', () => el.classList.remove('pq-shake'), { once: true });
  }, []);
  return { ref, shake };
}

/* ------------------------------------------------------------------ */
/* Hold-to-fill destructive confirm                                    */
/* ------------------------------------------------------------------ */

export interface HoldToConfirmButtonProps {
  label: string;
  onConfirm: () => void;
  className?: string;
  /** Fill duration. Default 900ms. */
  holdMs?: number;
  autoFocus?: boolean;
}

/**
 * Press-and-hold to confirm a destructive action. The fill tracks the hold;
 * releasing early drains it and nothing happens. Keyboard: hold Enter/Space
 * the same way, or tap once to arm ("Press again to confirm") and press
 * again — a press-and-confirm fallback for users who cannot hold a key.
 */
export function HoldToConfirmButton({
  label,
  onConfirm,
  className = '',
  holdMs = 900,
  autoFocus,
}: HoldToConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmedRef = useRef(false);

  const clearTimers = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (armTimerRef.current) clearTimeout(armTimerRef.current);
    timerRef.current = null;
    armTimerRef.current = null;
  };

  useEffect(() => clearTimers, []);

  const confirm = useCallback(() => {
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    clearTimers();
    setHolding(false);
    onConfirm();
  }, [onConfirm]);

  const startHold = () => {
    if (confirmedRef.current || timerRef.current) return;
    setHolding(true);
    timerRef.current = setTimeout(confirm, holdMs);
  };

  const cancelHold = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setHolding(false);
  };

  const armFallback = () => {
    setArmed(true);
    if (armTimerRef.current) clearTimeout(armTimerRef.current);
    armTimerRef.current = setTimeout(() => setArmed(false), 4000);
  };

  return (
    <button
      type="button"
      autoFocus={autoFocus}
      aria-label={
        armed
          ? `${label} — press Enter or Space again to confirm`
          : `${label} — press and hold to confirm`
      }
      className={`relative overflow-hidden select-none touch-none ${className}`}
      onPointerDown={(e) => {
        if (e.button !== undefined && e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (e.repeat) return;
        if (armed) {
          confirm();
          return;
        }
        startHold();
      }}
      onKeyUp={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (confirmedRef.current) return;
        // Short keyboard press: arm the press-again fallback instead of
        // silently doing nothing.
        const wasHolding = Boolean(timerRef.current);
        cancelHold();
        if (wasHolding && !armed) armFallback();
      }}
      onBlur={() => {
        cancelHold();
        setArmed(false);
      }}
    >
      <span
        aria-hidden="true"
        className="pq-hold-fill absolute inset-0 origin-left bg-stone-950/30"
        style={{
          transform: holding ? 'scaleX(1)' : 'scaleX(0)',
          transitionDuration: holding ? `${holdMs}ms` : '180ms',
          ['--pq-hold-ms' as string]: holding ? `${holdMs}ms` : '180ms',
        }}
      />
      <span className="relative z-10">
        {armed ? 'Press again to confirm' : holding ? 'Keep holding…' : label}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Copied feedback                                                     */
/* ------------------------------------------------------------------ */

export interface CopyButtonProps {
  copied: boolean;
  label: string;
  copiedLabel?: string;
  className?: string;
  onClick: () => void;
  /** Explain-why pattern, same as AsyncButton. */
  disabledReason?: string | null;
}

export function CopyButton({
  copied,
  label,
  copiedLabel = 'Copied',
  className = '',
  onClick,
  disabledReason,
}: CopyButtonProps) {
  const explained = Boolean(disabledReason);
  return (
    <button
      type="button"
      aria-disabled={explained || undefined}
      aria-live="polite"
      title={explained ? disabledReason ?? undefined : undefined}
      className={`${className} ${explained ? 'opacity-55 cursor-not-allowed' : ''}`}
      onClick={() => {
        if (explained && disabledReason) {
          toastInfo(disabledReason);
          return;
        }
        onClick();
      }}
    >
      {copied ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-3.5 h-3.5 shrink-0 pq-pop text-emerald-600 dark:text-emerald-400"
        >
          <path d="M20 6 9 17l-5-5" className="pq-check-path" />
        </svg>
      ) : (
        <Copy className="w-3.5 h-3.5 shrink-0" />
      )}
      <span key={copied ? 'copied' : 'idle'} className="pq-label-in">
        {copied ? copiedLabel : label}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Bouncy switch                                                       */
/* ------------------------------------------------------------------ */

export interface BouncySwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  /** Wrapper (the bordered row) classes. */
  className?: string;
  disabled?: boolean;
}

/**
 * Native checkbox underneath (same semantics/keyboard as before) with a
 * spring-overshoot thumb. Overshoot is CSS-only and collapses under
 * prefers-reduced-motion.
 */
export function BouncySwitch({
  checked,
  onChange,
  label,
  description,
  className = '',
  disabled,
}: BouncySwitchProps) {
  return (
    <label
      className={`flex items-center justify-between gap-3 cursor-pointer ${
        disabled ? 'opacity-55 cursor-not-allowed' : ''
      } ${className}`}
    >
      <span className="min-w-0">
        <span className="block text-xs font-medium text-stone-700 dark:text-stone-200">
          {label}
        </span>
        {description && (
          <span className="block text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 leading-snug">
            {description}
          </span>
        )}
      </span>
      <span className="pq-switch shrink-0">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span aria-hidden="true" className="pq-switch-track">
          <span className="pq-switch-thumb" />
        </span>
      </span>
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Plus menu (expanding create actions)                                */
/* ------------------------------------------------------------------ */

export interface PlusMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

export function PlusMenu({
  items,
  label = 'Create',
  className = '',
}: {
  items: PlusMenuItem[];
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center justify-center gap-1.5 rounded-[10px] font-semibold text-[13px] min-h-11 md:min-h-9 whitespace-nowrap bg-teal-700 text-white hover:bg-teal-800 dark:hover:bg-teal-600 px-3 py-2 transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
      >
        <Plus
          className="w-3.5 h-3.5 pq-plus-icon"
          style={{ transform: open ? 'rotate(45deg)' : 'rotate(0deg)' }}
        />
        {label}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full mt-1.5 z-20 w-44 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-pq-dark-surface p-1.5 shadow-[0_14px_34px_-12px_rgba(28,25,23,0.18)] dark:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.8)] pq-glass"
        >
          {items.map((item, i) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              style={{ animationDelay: `${i * 45}ms` }}
              className="pq-plus-item w-full flex items-center gap-2 rounded-xl px-2.5 py-2 min-h-10 text-left text-[13px] font-semibold text-stone-700 dark:text-stone-200 hover:bg-teal-50 dark:hover:bg-teal-950/40 hover:text-teal-800 dark:hover:text-teal-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
