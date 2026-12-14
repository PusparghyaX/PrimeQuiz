import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import { toastInfo } from '../../lib/notify';

/**
 * Apple-calibrated micro-interactions for the teacher portal.
 * Transform/opacity/stroke only, spring-damped, respecting prefers-reduced-motion.
 */

/* ------------------------------------------------------------------ */
/* AsyncButton: idle -> spinner -> check morph (or error)              */
/* ------------------------------------------------------------------ */

export type AsyncStatus = 'idle' | 'loading' | 'success' | 'error';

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
  children: React.ReactNode;
  loadingLabel?: React.ReactNode;
  successLabel?: React.ReactNode;
  errorLabel?: React.ReactNode;
  idleIcon?: React.ReactNode;
  type?: 'button' | 'submit';
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabledReason?: string | null;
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
      } ${explained ? 'opacity-50 cursor-not-allowed' : ''} ${busy ? 'cursor-wait' : ''}`}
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

export function useShake<T extends HTMLElement = HTMLFormElement>() {
  const ref = useRef<T | null>(null);
  const shake = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('pq-shake');
    void el.offsetWidth;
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
  holdMs?: number;
  autoFocus?: boolean;
}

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
        className="pq-hold-fill absolute inset-0 origin-left bg-black/25"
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
      className={`${className} ${explained ? 'opacity-50 cursor-not-allowed' : ''}`}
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
          className="w-3.5 h-3.5 shrink-0 pq-pop text-[#1d8338] dark:text-[#30d158]"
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
/* Bouncy switch (Authentic iOS toggle)                                */
/* ------------------------------------------------------------------ */

export interface BouncySwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
  disabled?: boolean;
}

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
      className={`flex items-center justify-between gap-4 cursor-pointer ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      } ${className}`}
    >
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-[var(--label)]">
          {label}
        </span>
        {description && (
          <span className="block text-[12px] text-[var(--label-2)] mt-0.5 leading-snug">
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
/* Plus menu (Apple Prominent CTA + Liquid Glass popover)              */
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
        className="inline-flex items-center justify-center gap-1.5 rounded-full font-medium text-[14px] min-h-[40px] md:min-h-[38px] whitespace-nowrap bg-[var(--accent-fill)] text-white hover:brightness-[1.06] px-4 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-[transform,filter] duration-150 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-grouped)]"
      >
        <Plus
          className="w-4 h-4 pq-plus-icon"
          strokeWidth={2.25}
          style={{ transform: open ? 'rotate(45deg)' : 'rotate(0deg)' }}
        />
        {label}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="animate-pop-in apple-glass-popover absolute right-0 top-full mt-2 z-30 w-48 rounded-[16px] p-1.5"
        >
          {items.map((item, i) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              style={{ animationDelay: `${i * 40}ms` }}
              className="pq-plus-item w-full flex items-center gap-2.5 rounded-[11px] px-3 py-2.5 min-h-10 text-left text-[13.5px] font-medium text-[var(--label)] hover:bg-[var(--accent-tint)] hover:text-[var(--accent-text)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              <span className="text-[var(--accent-text)]">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
