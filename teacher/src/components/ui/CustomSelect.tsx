import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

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
      ? 'h-8 px-2.5 text-[11px] font-semibold rounded-xl gap-1.5'
      : 'w-full px-3 py-2 text-[13px] rounded-lg gap-2';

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
        className={`flex items-center justify-between border transition-[border-color,background-color,box-shadow] duration-150 outline-none cursor-pointer disabled:opacity-50 disabled:pointer-events-none ${triggerSizing} ${
          open
            ? 'border-teal-700 dark:border-teal-600 ring-2 ring-teal-600/15 bg-white dark:bg-[#101318]'
            : size === 'sm'
              ? 'border-stone-200/80 dark:border-stone-700/80 bg-white/80 dark:bg-[#1A1E26]/85 hover:bg-white dark:hover:bg-stone-800'
              : 'border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#101318] hover:border-stone-300 dark:hover:border-stone-600'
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
          className={`w-3.5 h-3.5 text-stone-400 dark:text-stone-500 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-teal-700 dark:text-teal-500' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.ul
            id={listId}
            role="listbox"
            initial={{ opacity: 0, y: openUp ? 4 : -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: openUp ? 4 : -4, scale: 0.98 }}
            transition={{ duration: 0.12, ease: [0.16, 1, 0.3, 1] }}
            className={`absolute z-[90] min-w-full w-max max-w-[260px] rounded-xl border border-stone-200/95 dark:border-stone-700/90 bg-white dark:bg-[#14171D] shadow-[0_12px_30px_-8px_rgba(28,25,23,0.22)] dark:shadow-[0_14px_34px_-8px_rgba(0,0,0,0.75)] p-1 max-h-60 overflow-y-auto ${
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
                  className={`flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left cursor-pointer transition-colors ${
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
                      <div className="text-xs font-semibold leading-snug truncate">
                        {opt.label}
                      </div>
                      {opt.description && (
                        <div className="text-[10px] text-stone-500 dark:text-stone-400 leading-tight mt-0.5">
                          {opt.description}
                        </div>
                      )}
                    </div>
                  </div>
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500 shrink-0" />
                  )}
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
