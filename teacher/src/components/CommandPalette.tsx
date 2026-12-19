import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  FileText,
  Home,
  Layers,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { confirmNavigationIfGuarded } from '../lib/navigationGuard';
import { useTheme } from '../lib/theme';
import { useEscapeLayer } from '../lib/useModalA11y';
import type { Batch, Exam } from '../types';

interface CommandItem {
  id: string;
  group: 'Actions' | 'Navigation' | 'Batches' | 'Exams';
  label: string;
  meta?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  batches: Batch[];
  exams: Exam[];
  activeBatchId: string;
  onSelectBatch: (batchId: string) => void;
}

export function CommandPalette({
  open,
  onClose,
  batches,
  exams,
  activeBatchId,
  onSelectBatch,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { resolved, setMode } = useTheme();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEscapeLayer(open, onClose);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: 'act-new-exam',
        group: 'Actions',
        label: 'Create new exam',
        meta: 'Exam Studio',
        icon: <Plus className="w-4 h-4 text-[var(--accent-text)]" />,
        run: () => navigate('/exams?new=1'),
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        meta: 'Appearance',
        icon:
          resolved === 'dark' ? (
            <Sun className="w-4 h-4 text-[var(--amber)]" />
          ) : (
            <Moon className="w-4 h-4 text-[var(--accent-text)]" />
          ),
        run: () => setMode(resolved === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'nav-home',
        group: 'Navigation',
        label: 'Overview',
        meta: 'Workspace home',
        icon: <Home className="w-4 h-4" />,
        run: () => navigate('/'),
      },
      {
        id: 'nav-exams',
        group: 'Navigation',
        label: 'Exams',
        meta: `${exams.length} total`,
        icon: <FileText className="w-4 h-4" />,
        run: () => navigate('/exams'),
      },
      {
        id: 'nav-results',
        group: 'Navigation',
        label: 'Results & Analytics',
        meta: 'Leaderboards',
        icon: <BarChart3 className="w-4 h-4" />,
        run: () => navigate('/results'),
      },
      {
        id: 'nav-settings',
        group: 'Navigation',
        label: 'Settings',
        meta: 'Profile & security',
        icon: <Settings className="w-4 h-4" />,
        run: () => navigate('/settings'),
      },
    ];

    if (activeBatchId) {
      list.push({
        id: 'batch-all',
        group: 'Batches',
        label: 'Show all batches',
        meta: 'Clear filter',
        icon: <Layers className="w-4 h-4" />,
        run: () => onSelectBatch(''),
      });
    }

    for (const b of batches) {
      list.push({
        id: `batch-${b.id}`,
        group: 'Batches',
        label: b.name,
        meta: b.id === activeBatchId ? 'Active filter' : `${b.exam_count ?? 0} exams`,
        icon: <Layers className="w-4 h-4" />,
        run: () => onSelectBatch(b.id),
      });
    }

    const q = query.trim().toLowerCase();
    const examItems: CommandItem[] = exams.map((ex) => ({
      id: `exam-${ex.id}`,
      group: 'Exams',
      label: ex.title,
      meta: `#${ex.public_code} · ${ex.question_count ?? 0} Qs`,
      icon: <FileText className="w-4 h-4" />,
      run: () => navigate(`/results?examId=${encodeURIComponent(ex.id)}`),
    }));

    if (!q) {
      return [...list, ...examItems.slice(0, 12)];
    }

    const filterFn = (item: CommandItem) =>
      item.label.toLowerCase().includes(q) ||
      (item.meta && item.meta.toLowerCase().includes(q)) ||
      item.group.toLowerCase().includes(q);

    return [...list.filter(filterFn), ...examItems.filter(filterFn).slice(0, 24)];
  }, [activeBatchId, batches, exams, navigate, onSelectBatch, query, resolved, setMode]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const execute = (item?: CommandItem) => {
    if (!item) return;
    onClose();
    if (item.group === 'Navigation' || item.group === 'Exams' || item.id === 'act-new-exam') {
      void confirmNavigationIfGuarded().then((ok) => {
        if (ok) item.run();
      });
      return;
    }
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(items[activeIdx]);
    }
  };

  const groups = Array.from(new Set(items.map((i) => i.group)));

  const content = (
    <div
      className="fixed inset-0 z-[180] flex items-start justify-center pt-[12vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick command palette"
      onKeyDown={handleKeyDown}
    >
      <div
        className="animate-fade-in fixed inset-0 bg-stone-950/45 dark:bg-black/68 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="animate-sheet-in relative w-full max-w-[520px] rounded-[12px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-[var(--shadow-lg)] overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 h-[46px] border-b border-[var(--border)]">
          <Search className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to exam, batch, or action…"
            className="w-full bg-transparent text-[14.5px] text-[var(--ink)] placeholder:text-[var(--ink-4)] outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[12.5px] font-mono text-[var(--ink-3)] bg-[var(--surface-subtle)] border border-[var(--border)] rounded">
            Esc
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="sm:hidden w-10 h-10 -mr-1.5 rounded-[7px] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-[14px] text-[var(--ink-3)]">
              No matching commands or records.
            </div>
          ) : (
            groups.map((group) => {
              const groupItems = items.filter((i) => i.group === group);
              return (
                <div key={group} className="mb-1.5 last:mb-0">
                  <div className="px-3 py-1 text-[12px] font-semibold text-[var(--ink-3)]">
                    {group}
                  </div>
                  {groupItems.map((item) => {
                    const globalIndex = items.indexOf(item);
                    const selected = globalIndex === activeIdx;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActiveIdx(globalIndex)}
                        onClick={() => execute(item)}
                        className={`w-full flex items-center justify-between gap-3 px-3 h-[42px] rounded-[8px] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-tint)] text-[var(--ink)]'
                            : 'text-[var(--ink-2)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[var(--ink-3)] shrink-0">{item.icon}</span>
                          <span className="text-[14px] font-medium truncate text-[var(--ink)]">
                            {item.label}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          {item.meta && (
                            <span className="text-[12.5px] text-[var(--ink-3)] font-mono tabular-nums">
                              {item.meta}
                            </span>
                          )}
                          {selected && <ArrowRight className="w-4 h-4 text-[var(--accent-text)]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
