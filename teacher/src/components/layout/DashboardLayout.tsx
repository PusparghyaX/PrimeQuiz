import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Check,
  ChevronsUpDown,
  Command,
  Layers,
  Moon,
  Plus,
  Search,
  Sun,
} from 'lucide-react';
import {
  loadExamsPage,
  loadHomePage,
  loadResultsPage,
  loadSettingsPage,
} from '../../lib/preload';
import { useTheme } from '../../lib/theme';
import type { AttemptSummary, Batch, Exam, TeacherProfile } from '../../types';
import { CommandPalette } from '../CommandPalette';
import { NotifPanel } from '../NotifPanel';
import { ProfileMenu } from '../ProfileMenu';
import {
  AnimatedExamsIcon,
  AnimatedHomeIcon,
  AnimatedSettingsIcon,
  AnimatedTrophyIcon,
} from '../ui/AnimatedIcons';

interface DashboardLayoutProps {
  teacher: TeacherProfile;
  batches: Batch[];
  exams?: Exam[];
  activeBatchId: string;
  onSelectBatch: (batchId: string) => void;
  recentAttempts: AttemptSummary[];
  onLogout: () => void;
  children: React.ReactNode;
}

const NAV = [
  { to: '/', label: 'Overview', icon: AnimatedHomeIcon, prefetch: loadHomePage },
  { to: '/exams', label: 'Exams', icon: AnimatedExamsIcon, prefetch: loadExamsPage },
  { to: '/results', label: 'Results', icon: AnimatedTrophyIcon, prefetch: loadResultsPage },
  { to: '/settings', label: 'Settings', icon: AnimatedSettingsIcon, prefetch: loadSettingsPage },
];

export function DashboardLayout({
  teacher,
  batches,
  exams = [],
  activeBatchId,
  onSelectBatch,
  recentAttempts,
  onLogout,
  children,
}: DashboardLayoutProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { resolved, setMode } = useTheme();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const batchRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!batchOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (batchRef.current && !batchRef.current.contains(e.target as Node)) {
        setBatchOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBatchOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    };
  }, [batchOpen]);

  const activeIdx = useMemo(() => {
    const idx = NAV.findIndex((item) =>
      item.to === '/' ? pathname === '/' : pathname.startsWith(item.to)
    );
    return idx >= 0 ? idx : 0;
  }, [pathname]);

  const activeBatch = batches.find((b) => b.id === activeBatchId) || null;
  const totalExamsCount = batches.reduce((sum, b) => sum + (b.exam_count ?? 0), 0);

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--ink)] flex flex-col">
      {/* Spacious Top Studio Header (64px–68px) */}
      <header className="sticky top-0 z-40 h-[64px] sm:h-[68px] studio-topbar">
        <div className="h-full max-w-[1200px] mx-auto px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-4">
          {/* Left: Brand Lockup + Batch Switcher */}
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2.5 min-w-0 shrink-0 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-lg"
            >
              <img
                src="/icon.svg"
                alt=""
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-[9px] shrink-0 ring-1 ring-black/8 dark:ring-white/12 transition-transform duration-200 group-hover:scale-105"
              />
              <div className="min-w-0 leading-tight">
                <span className="block font-[family-name:var(--font-display)] text-[17px] sm:text-[18.5px] font-bold tracking-[-0.03em] text-[var(--ink)] whitespace-nowrap">
                  PrimeQuiz
                </span>
                <span className="hidden sm:block text-[11px] font-medium text-[var(--ink-3)] truncate max-w-[160px]">
                  {teacher.institute_name || 'Teacher Portal'}
                </span>
              </div>
            </Link>

            {batches.length > 0 && (
              <div ref={batchRef} className="relative">
                <button
                  type="button"
                  onClick={() => setBatchOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={batchOpen}
                  className="inline-flex items-center gap-1.5 h-10 sm:h-9 px-3 rounded-[9px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] text-[12.5px] font-medium text-[var(--ink)] max-w-[128px] sm:max-w-[210px] transition-colors cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                  <span className="truncate">{activeBatch ? activeBatch.name : 'All batches'}</span>
                  <ChevronsUpDown className="w-3.5 h-3.5 shrink-0 text-[var(--ink-3)]" />
                </button>
                {batchOpen && (
                  <div
                    role="listbox"
                    className="animate-pop-in absolute left-0 mt-1.5 w-[230px] rounded-[11px] studio-popover p-1.5 z-50"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={activeBatchId === ''}
                      onClick={() => {
                        onSelectBatch('');
                        setBatchOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 h-8 rounded-[7px] text-[12.5px] transition-colors cursor-pointer ${
                        activeBatchId === ''
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-text)] font-semibold'
                          : 'text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <span className="truncate">All batches</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {totalExamsCount > 0 && (
                          <span className="text-[11px] font-mono opacity-65 tabular-nums">
                            {totalExamsCount}
                          </span>
                        )}
                        {activeBatchId === '' && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                    {batches.map((b) => {
                      const selected = activeBatchId === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            onSelectBatch(b.id);
                            setBatchOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 h-8 rounded-[7px] text-[12.5px] transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[var(--accent-tint)] text-[var(--accent-text)] font-semibold'
                              : 'text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          <span className="truncate">{b.name}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {typeof b.exam_count === 'number' && (
                              <span className="text-[11px] font-mono opacity-65 tabular-nums">
                                {b.exam_count}
                              </span>
                            )}
                            {selected && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Search + Theme + Notifications + Profile + New Exam */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Quick search"
              className="inline-flex items-center gap-2 h-10 sm:h-9 px-2.5 sm:px-3 rounded-[9px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] text-[var(--ink-2)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 shrink-0" />
              <span className="hidden md:inline text-[12.5px]">Search</span>
              <kbd className="hidden md:inline-flex items-center gap-0.5 text-[11.5px] font-mono text-[var(--ink-3)] bg-[var(--surface-subtle)] border border-[var(--border)] rounded px-1 py-0.5 leading-none">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setMode(resolved === 'dark' ? 'light' : 'dark')}
              aria-label={resolved === 'dark' ? 'Switch to Light mode' : 'Switch to Dark mode'}
              title={resolved === 'dark' ? 'Light mode' : 'Dark mode'}
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-[9px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] transition-all duration-150 active:scale-95 cursor-pointer"
            >
              {resolved === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <NotifPanel teacherId={teacher.id} attempts={recentAttempts} />
            <ProfileMenu teacher={teacher} onLogout={onLogout} />

            <button
              type="button"
              onClick={() => navigate('/exams?new=1')}
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[9px] bg-[var(--accent-fill)] hover:bg-[var(--accent-fill-hover)] text-white text-[13px] font-semibold shadow-[0_2px_6px_rgba(37,99,235,0.28)] transition-[background-color,transform] duration-150 active:scale-[0.97] whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.4]" />
              New exam
            </button>
          </div>
        </div>
      </header>

      {/* Main Viewport (bottom padding ensures clear space above floating pill dock) */}
      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 pt-5 pb-28 sm:pb-32">
        <div key={pathname} className="animate-page-in">
          {children}
        </div>
      </main>

      {/* Floating GPU-Accelerated Liquid-Glass Pill Footer Navigation */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-4 left-1/2 z-30 rounded-full p-1.5 liquid-glass-pill w-[min(368px,calc(100%-1.5rem))]"
      >
        <div className="relative grid grid-cols-4 items-center">
          {/* Smooth GPU-composited sliding active capsule */}
          <span
            aria-hidden="true"
            className="liquid-glass-indicator absolute inset-y-0 left-0 w-1/4 rounded-full pointer-events-none"
            style={{
              transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
            }}
          />

          {NAV.map((item, idx) => {
            const Icon = item.icon;
            const active = idx === activeIdx;
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                onMouseEnter={() => void item.prefetch()}
                onTouchStart={() => void item.prefetch()}
                className={`group relative z-10 flex flex-col items-center justify-center gap-0.5 h-[48px] rounded-full transition-colors duration-200 active:scale-95 ${
                  active
                    ? 'text-[var(--accent-text)]'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <Icon active={active} className="w-[19px] h-[19px]" />
                <span
                  className={`text-[12px] leading-none tracking-[-0.01em] transition-all duration-200 ${
                    active ? 'font-semibold' : 'font-medium opacity-80 group-hover:opacity-100'
                  }`}
                >
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        batches={batches}
        exams={exams}
        activeBatchId={activeBatchId}
        onSelectBatch={onSelectBatch}
      />
    </div>
  );
}
