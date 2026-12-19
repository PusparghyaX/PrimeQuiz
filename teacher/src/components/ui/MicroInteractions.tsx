import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Plus } from 'lucide-react';
import { btnP } from '../../styles/ui';

export type AsyncStatus = 'idle' | 'loading' | 'success' | 'error';

export function useAsyncStatus(initial: AsyncStatus = 'idle') {
  const [status, setStatus] = useState<AsyncStatus>(initial);
  const timerRef = useRef<number | null>(null);

  const setTransient = useCallback((next: AsyncStatus, ms = 1800) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setStatus(next);
    timerRef.current = window.setTimeout(() => {
      setStatus('idle');
      timerRef.current = null;
    }, ms);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return { status, setStatus, setTransient };
}

export function useShake<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);
  const shake = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('animate-shake');
    void el.offsetWidth;
    el.classList.add('animate-shake');
  }, []);
  return { ref, shake, trigger: shake };
}

export function AsyncButton({
  status = 'idle',
  busy,
  busyText,
  loadingLabel,
  successLabel,
  errorLabel,
  idleIcon,
  disabledReason,
  onDisabledTap,
  keepSolidWhenSoftDisabled = false,
  onClick,
  children,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  status?: AsyncStatus;
  busy?: boolean;
  busyText?: string;
  loadingLabel?: string;
  successLabel?: string;
  errorLabel?: string;
  idleIcon?: React.ReactNode;
  disabledReason?: string | null;
  onDisabledTap?: (reason: string) => void;
  keepSolidWhenSoftDisabled?: boolean;
}) {
  const isLoading = busy || status === 'loading';
  const isSuccess = status === 'success';
  const isError = status === 'error';
  const isSoftDisabled = Boolean(disabledReason) && !isLoading;
  const hardDisabled = Boolean(disabled) || isLoading;

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (isSoftDisabled && disabledReason) {
      e.preventDefault();
      onDisabledTap?.(disabledReason);
      return;
    }
    onClick?.(e);
  };

  return (
    <button
      {...rest}
      type={type}
      disabled={hardDisabled || (isSoftDisabled && !onDisabledTap)}
      aria-disabled={hardDisabled || isSoftDisabled || undefined}
      aria-busy={isLoading || undefined}
      title={disabledReason || rest.title}
      onClick={handleClick}
      className={`${className} ${isSoftDisabled && !keepSolidWhenSoftDisabled ? 'opacity-55' : ''}`}
    >
      {isLoading ? (
        <>
          <span
            aria-hidden="true"
            className="w-4 h-4 rounded-full border-2 border-current/25 border-t-current animate-spin shrink-0"
          />
          <span>{loadingLabel || busyText || 'Working…'}</span>
        </>
      ) : isSuccess && successLabel ? (
        <>
          <Check className="w-4 h-4 shrink-0" />
          <span>{successLabel}</span>
        </>
      ) : isError && errorLabel ? (
        <span>{errorLabel}</span>
      ) : (
        <>
          {idleIcon}
          {children}
        </>
      )}
    </button>
  );
}

export function CopyButton({
  copied = false,
  text,
  label = 'Copy',
  copiedLabel = 'Copied',
  disabledReason,
  onClick,
  onCopied,
  className = '',
}: {
  copied?: boolean;
  text?: string;
  label?: string;
  copiedLabel?: string;
  disabledReason?: string | null;
  onClick?: () => void;
  onCopied?: () => void;
  className?: string;
}) {
  const [localCopied, setLocalCopied] = useState(false);
  const isCopied = copied || localCopied;

  const handleClick = async () => {
    if (disabledReason) return;
    if (onClick) {
      onClick();
      return;
    }
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
        setLocalCopied(true);
        onCopied?.();
        window.setTimeout(() => setLocalCopied(false), 1800);
      } catch {
        // Ignore
      }
    }
  };

  return (
    <button
      type="button"
      disabled={Boolean(disabledReason)}
      title={disabledReason || undefined}
      onClick={() => void handleClick()}
      className={`pq-btn inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-[8px] text-[13.5px] font-medium border transition-[background-color,border-color,color,box-shadow,transform] duration-150 cursor-pointer active:scale-[0.96] whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] touch-manipulation ${
        isCopied
          ? 'bg-[var(--emerald-tint)] border-[var(--emerald)]/30 text-[var(--emerald)]'
          : 'bg-[var(--surface)] border-[var(--border-strong)] text-[var(--ink)] hover:bg-[var(--surface-hover)] hover:shadow-[var(--shadow-xs)]'
      } ${className}`}
    >
      {isCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      <span>{isCopied ? copiedLabel : label}</span>
    </button>
  );
}

export function BouncySwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
  label,
  description,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  label?: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
}) {
  const switchBtn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || (typeof label === 'string' ? label : undefined)}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="pq-switch shrink-0"
    >
      <span className="pq-switch-thumb" />
    </button>
  );

  if (label !== undefined) {
    return (
      <div
        className={`flex items-center justify-between gap-3 ${className ?? ''}`}
      >
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-[var(--ink)] leading-snug">
            {label}
          </div>
          {description && (
            <div className="text-[12.5px] text-[var(--ink-3)] mt-0.5 leading-snug">
              {description}
            </div>
          )}
        </div>
        {switchBtn}
      </div>
    );
  }

  return switchBtn;
}

export function HoldToConfirmButton({
  label = 'Delete',
  onConfirm,
  durationMs = 750,
  className = '',
}: {
  label?: string;
  onConfirm: () => void;
  durationMs?: number;
  className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);

  const cancel = () => {
    setHolding(false);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const start = () => {
    cancel();
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      setHolding(false);
      timerRef.current = null;
      onConfirm();
    }, durationMs);
  };

  useEffect(() => cancel, []);

  return (
    <button
      type="button"
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !holding) start();
      }}
      onKeyUp={cancel}
      className={`relative overflow-hidden select-none ${className}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 bg-black/20 origin-left"
        style={{
          transform: holding ? 'scaleX(1)' : 'scaleX(0)',
          transition: holding ? `transform ${durationMs}ms linear` : 'transform 120ms ease-out',
        }}
      />
      <span className="relative z-10">{holding ? 'Hold…' : label}</span>
    </button>
  );
}

export function PlusMenu({
  label = 'New',
  items,
}: {
  label?: string;
  items: Array<{ label: string; icon?: React.ReactNode; onClick: () => void }>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={btnP}
      >
        <Plus className="w-4 h-4 stroke-[2.3]" />
        <span>{label}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="animate-pop-in absolute right-0 mt-1.5 w-44 rounded-[10px] studio-popover p-1 z-40"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className="w-full flex items-center gap-2 h-10 px-3 rounded-[7px] text-[13.5px] font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] active:scale-[0.97] transition-[background-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer touch-manipulation"
            >
              {item.icon && <span className="text-[var(--ink-3)]">{item.icon}</span>}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
