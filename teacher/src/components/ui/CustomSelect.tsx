import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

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

    // Flip upward if there is less than 220px below the trigger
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
      ? 'h-9 px-3 text-[13px] font-medium rounded-lg gap-1.5'
      : 'w-full min-h-10 sm:min-h-9 px-3 py-2 text-sm rounded-lg gap-2';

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
        className={`flex items-center justify-between border transition-[border-color,background-color,box-shadow] duration-150 outline-none cursor-pointer disabled:opacity-100 disabled:bg-stone-100 disabled:text-stone-400 dark:disabled:bg-stone-800 disabled:pointer-events-none ${triggerSizing} ${
          open
            ? 'border-stone-300 dark:border-stone-700 ring-2 ring-teal-600 bg-white dark:bg-pq-dark-input'
            : size === 'sm'
              ? 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-pq-dark-control hover:bg-stone-100 dark:hover:bg-stone-800'
              : 'border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-input hover:border-stone-400 dark:hover:border-stone-600'
        } text-stone-900 dark:text-stone-100 ${buttonClassName}`}
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1 text-left">
          {icon && <span className="text-stone-500 dark:text-stone-400 shrink-0">{icon}</span>}
          {selected?.dotClassName && (
            <span className={`w-2 h-2 rounded-full shrink-0 ${selected.dotClassName}`} />
          )}
          {selected?.icon && <span className="shrink-0">{selected.icon}</span>}
          <span className="truncate">
            {selected ? selected.label : <span className="text-stone-400">{placeholder}</span>}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-teal-700 dark:text-teal-500' : ''
          }`}
        />
      </button>

      {open && (
          <ul
            id={listId}
            role="listbox"
            className={`animate-pop-in absolute z-[90] min-w-full w-max max-w-[260px] rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-pq-dark-surface shadow-lg p-1.5 max-h-60 overflow-y-auto ${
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
                    // Prevent blur before click resolves inside modals
                    e.preventDefault();
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-md text-left cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-teal-50/90 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                      : isFocused
                        ? 'bg-stone-100 dark:bg-stone-800/80 text-stone-900 dark:text-stone-100'
                        : 'text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800/60'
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
                      <div className="text-sm font-medium leading-snug truncate">
                        {opt.label}
                      </div>
                      {opt.description && (
                        <div className="text-xs text-stone-500 dark:text-stone-400 leading-tight mt-0.5">
                          {opt.description}
                        </div>
                      )}
                    </div>
                  </div>
                  {isSelected && (
                    <Check className="w-4 h-4 text-teal-700 dark:text-teal-500 shrink-0" />
                  )}
                </li>
              );
            })}
          </ul>
      )}
    </div>
  );
}
