import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronsUpDown, Layers, Plus } from 'lucide-react';
import { confirmNavigationIfGuarded } from '../../lib/navigationGuard';
import {
  loadExamsPage,
  loadHomePage,
  loadResultsPage,
  loadSettingsPage,
} from '../../lib/preload';
import { useEscapeLayer } from '../../lib/useModalA11y';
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

  useEscapeLayer(batchOpen, () => setBatchOpen(false));

  useEffect(() => {
    if (!batchOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (batchRef.current && !batchRef.current.contains(e.target as Node)) {
        setBatchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
    };
  }, [batchOpen]);

  const guardedNavigate = (to: string) => {
    void confirmNavigationIfGuarded().then((ok) => {
      if (ok) navigate(to);
    });
  };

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
      {/* Spacious Top Studio Header (64px-68px) */}
      <header className="sticky top-0 z-40 py-2.5 sm:py-0 sm:h-[68px] studio-topbar">
        <div className="h-full max-w-[1200px] mx-auto px-3.5 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Brand Lockup + Batch Switcher */}
          <div className="flex items-center gap-1.5 sm:gap-4 min-w-0 flex-1">
            <Link
              to="/"
              onClick={(e) => {
                e.preventDefault();
                guardedNavigate('/');
              }}
              className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 shrink-0 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-lg"
            >
              <img
                src="/icon.svg"
                alt=""
                className="w-8 h-8 sm:w-10 sm:h-10 rounded-[8px] sm:rounded-[9px] shrink-0 ring-1 ring-black/8 dark:ring-white/12 transition-transform duration-200 group-hover:scale-105"
              />
              <div className="block min-w-0 leading-tight">
                <span className="block font-[family-name:var(--font-display)] text-[16px] sm:text-[20px] font-bold tracking-[-0.03em] text-[var(--ink)] whitespace-nowrap">
                  PrimeQuiz
                </span>
                {teacher.institute_name && (
                  <span className="hidden sm:block text-[12px] font-medium text-[var(--ink-3)] truncate max-w-[160px]">
                    {teacher.institute_name}
                  </span>
                )}
              </div>
            </Link>

            {batches.length > 0 && (
              <div ref={batchRef} className="relative min-w-0">
                <button
                  type="button"
                  onClick={() => setBatchOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={batchOpen}
                  aria-label={`Batch filter: ${activeBatch ? activeBatch.name : 'All batches'}`}
                  className="pq-btn inline-flex items-center gap-1 sm:gap-1.5 h-10 px-2.5 sm:px-3.5 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:shadow-[var(--shadow-xs)] text-[13px] sm:text-[13.5px] font-medium text-[var(--ink)] w-auto max-w-[156px] sm:max-w-[220px] transition-[background-color,border-color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer active:scale-[0.97] touch-manipulation"
                >
                  <Layers className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                  <span className="truncate min-w-0">{activeBatch ? activeBatch.name : 'All batches'}</span>
                  <ChevronsUpDown className="w-4 h-4 shrink-0 text-[var(--ink-3)] ml-0.5" />
                </button>
                {batchOpen && (
                  <div
                    role="listbox"
                    className="animate-pop-in absolute left-0 mt-1.5 w-[230px] max-w-[calc(100vw-1.5rem)] rounded-[11px] studio-popover p-1.5 z-50"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={activeBatchId === ''}
                      onClick={() => {
                        onSelectBatch('');
                        setBatchOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 h-9 rounded-[7px] text-[13.5px] transition-colors cursor-pointer ${
                        activeBatchId === ''
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-text)] font-semibold'
                          : 'text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <span className="truncate">All batches</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {totalExamsCount > 0 && (
                          <span className="text-[12px] font-mono opacity-65 tabular-nums">
                            {totalExamsCount}
                          </span>
                        )}
                        {activeBatchId === '' && <Check className="w-4 h-4" />}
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
                          className={`w-full flex items-center justify-between gap-2 px-3 h-9 rounded-[7px] text-[13.5px] transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[var(--accent-tint)] text-[var(--accent-text)] font-semibold'
                              : 'text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          <span className="truncate">{b.name}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {typeof b.exam_count === 'number' && (
                              <span className="text-[12px] font-mono opacity-65 tabular-nums">
                                {b.exam_count}
                              </span>
                            )}
                            {selected && <Check className="w-4 h-4" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Notifications + Profile + New Exam (command palette: Ctrl/Cmd+K only) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <NotifPanel teacherId={teacher.id} attempts={recentAttempts} />
            <ProfileMenu teacher={teacher} onLogout={onLogout} />

            <button
              type="button"
              onClick={() => guardedNavigate('/exams?new=1')}
              className="hidden sm:inline-flex items-center gap-1.5 h-10 px-4 rounded-[9px] bg-[var(--accent-fill)] hover:bg-[var(--accent-fill-hover)] text-white text-[14px] font-semibold shadow-[0_2px_6px_rgba(15,118,110,0.28)] transition-[background-color,transform] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--canvas)] whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.4]" />
              New exam
            </button>
          </div>
        </div>
      </header>

      {/* Main Viewport (bottom padding ensures clear space above floating pill dock) */}
      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 pt-5 pb-36 sm:pb-32">
        <div key={pathname} className="animate-page-in">
          {children}
        </div>
      </main>

      {/* Floating liquid-glass pill dock. Portaled to body, outside every
          animated or transformed ancestor, so fixed positioning always
          pins to the viewport bottom instead of the page bottom. */}
      {createPortal(
        <div
          className="fixed inset-x-0 z-50 flex justify-center pointer-events-none px-3"
          style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          <nav
            aria-label="Primary navigation"
            className="pointer-events-auto rounded-full p-1.5 liquid-glass-pill w-[min(392px,100%)]"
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
                onClick={(e) => {
                  if (pathname === item.to) return;
                  e.preventDefault();
                  guardedNavigate(item.to);
                }}
                onMouseEnter={() => void item.prefetch()}
                onTouchStart={() => void item.prefetch()}
                className={`group relative z-10 flex flex-col items-center justify-center gap-0.5 h-[52px] rounded-full transition-colors duration-150 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] ${
                  active
                    ? 'text-[var(--accent-text)]'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <Icon active={active} className="w-[19px] h-[19px]" />
                <span
                  className={`text-[13px] leading-none tracking-[-0.01em] transition-all duration-200 ${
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
        </div>,
        document.body
      )}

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
