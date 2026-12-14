import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
  description?: string;
  dotClassName?: string;
  icon?: React.ReactNode;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  icon?: React.ReactNode;
  size?: 'sm' | 'md';
  align?: 'left' | 'right';
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
  disabled?: boolean;
}

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  icon,
  size = 'md',
  align = 'left',
  className = '',
  buttonClassName = '',
  menuClassName = '',
  disabled = false,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listId = useId();

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value]
  );
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);

    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 220 && rect.top > spaceBelow);
    }

    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((prev) => (prev + 1) % Math.max(1, options.length));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((prev) => (prev - 1 + options.length) % Math.max(1, options.length));
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (activeIndex >= 0 && options[activeIndex]) {
        onChange(options[activeIndex].value);
        setOpen(false);
      }
    } else if (e.key === 'Tab' && open) {
      setOpen(false);
    }
  };

  const triggerSizing =
    size === 'sm'
      ? 'h-9 px-3 text-[13px] font-medium rounded-[11px] gap-1.5'
      : 'w-full min-h-[42px] sm:min-h-[40px] px-3.5 py-2 text-[14px] rounded-[12px] gap-2';

  return (
    <div ref={rootRef} className={`relative ${size === 'md' ? 'w-full' : 'inline-block'} ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined
        }
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={handleKeyDown}
        className={`flex items-center justify-between transition-[background-color,box-shadow] duration-150 outline-none cursor-pointer disabled:opacity-50 disabled:pointer-events-none ${triggerSizing} ${
          open
            ? 'bg-[var(--bg-cell)] ring-2 ring-[var(--accent)] shadow-[var(--shadow-card)]'
            : size === 'sm'
              ? 'bg-[var(--fill-tertiary)] hover:bg-[var(--fill-secondary)]'
              : 'bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] ring-1 ring-inset ring-[var(--separator)] hover:ring-[rgba(0,0,0,0.18)] dark:hover:ring-[rgba(255,255,255,0.22)]'
        } text-[var(--label)] ${buttonClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1 text-left">
          {icon && <span className="text-[var(--label-2)] shrink-0">{icon}</span>}
          {selected?.dotClassName && (
            <span className={`w-2 h-2 rounded-full shrink-0 ${selected.dotClassName}`} />
          )}
          {selected?.icon && <span className="shrink-0">{selected.icon}</span>}
          <span className="truncate">
            {selected ? selected.label : <span className="text-[var(--label-2)]">{placeholder}</span>}
          </span>
        </span>
        <ChevronsUpDown
          className={`w-3.5 h-3.5 shrink-0 transition-colors duration-150 ${
            open ? 'text-[var(--accent-text)]' : 'text-[var(--label-2)]'
          }`}
        />
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className={`animate-pop-in apple-glass-popover absolute z-[90] min-w-full w-max max-w-[280px] rounded-[16px] p-1.5 max-h-64 overflow-y-auto ${
            openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          } ${align === 'right' ? 'right-0' : 'left-0'} ${menuClassName}`}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isFocused = idx === activeIndex;
            return (
              <li
                key={opt.value}
                id={`${listId}-option-${idx}`}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-[10px] text-left cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-[var(--accent-tint)] text-[var(--accent-text)]'
                    : isFocused
                      ? 'bg-[var(--fill-tertiary)] text-[var(--label)]'
                      : 'text-[var(--label)] hover:bg-[var(--fill-tertiary)]'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  {opt.dotClassName && (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 mt-1.5 ${opt.dotClassName}`}
                    />
                  )}
                  {opt.icon && <span className="shrink-0 mt-0.5">{opt.icon}</span>}
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium leading-snug truncate">
                      {opt.label}
                    </div>
                    {opt.description && (
                      <div className="text-[12px] text-[var(--label-2)] leading-tight mt-0.5">
                        {opt.description}
                      </div>
                    )}
                  </div>
                </div>
                {isSelected && (
                  <Check className="w-4 h-4 text-[var(--accent-text)] shrink-0" strokeWidth={2.5} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
