import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  ClipboardList,
  Home,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { NavigationTab, TelegramUser } from '../types';

interface NavigationProps {
  activeTab: NavigationTab;
  onSelectTab: (tab: NavigationTab) => void;
  telegramUser: TelegramUser | null;
  soundMuted: boolean;
  onToggleSound: () => void;
}

const NAV_ITEMS: { id: NavigationTab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'exams', label: 'Exams', icon: BookOpen },
  { id: 'results', label: 'Results', icon: ClipboardList },
  { id: 'leaderboard', label: 'Ranks', icon: Award },
  { id: 'profile', label: 'Profile', icon: User },
];

const PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 350,
  damping: 32,
  mass: 0.75,
};

export function BrandLogo() {
  return (
    <motion.div
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      className="flex items-center gap-2.5 shrink-0"
    >
      <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shadow-xs">
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
          <path
            d="M7 5.5h5.2a4.3 4.3 0 0 1 0 8.6H7V5.5Z"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M7 14.1V19"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="m14.5 16.5 1.8 1.8 3.4-3.6"
            stroke="#99f6e4"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="leading-tight">
        <div className="text-[16px] font-extrabold tracking-tight text-stone-900 whitespace-nowrap">
          Prime<span className="text-teal-700">Quiz</span>
        </div>
        <div className="text-[10.5px] font-semibold text-stone-500 whitespace-nowrap">
          Student Portal
        </div>
      </div>
    </motion.div>
  );
}

export function Navigation({
  activeTab,
  onSelectTab,
  telegramUser,
  soundMuted,
  onToggleSound,
}: NavigationProps) {
  const profileLabel = telegramUser
    ? [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')
    : 'No profile';

  const activeIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeTab)
  );

  // Measure desktop pill position so a single persistent GPU-translated indicator glides smoothly
  const desktopNavRef = useRef<HTMLElement | null>(null);
  const desktopItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [desktopPill, setDesktopPill] = useState<{
    x: number;
    width: number;
    ready: boolean;
  }>({ x: 0, width: 0, ready: false });

  const measureDesktopPill = useCallback(() => {
    const activeBtn = desktopItemRefs.current[activeTab];
    if (!activeBtn) return;
    setDesktopPill({
      x: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [activeTab]);

  useLayoutEffect(() => {
    measureDesktopPill();
    const navEl = desktopNavRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureDesktopPill());
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [measureDesktopPill]);

  return (
    <>
      {/* Floating Pill Top Header */}
      <header className="sticky top-0 z-30 px-3 sm:px-6 pt-3 pb-1 pointer-events-none">
        <div className="pointer-events-auto max-w-5xl mx-auto rounded-full bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-[0_8px_24px_-12px_rgba(28,25,23,0.12)] px-3 sm:px-4 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-xl pl-0.5"
          >
            <BrandLogo />
          </button>

          {/* Desktop Floating Pill Switcher with persistent smooth sliding indicator */}
          <nav
            ref={desktopNavRef}
            aria-label="Primary"
            className="hidden md:flex relative items-center gap-0.5 bg-stone-100/90 p-1 rounded-full border border-stone-200/80"
          >
            {desktopPill.ready && (
              <motion.div
                aria-hidden="true"
                initial={false}
                animate={{ x: desktopPill.x, width: desktopPill.width }}
                transition={PILL_SPRING}
                style={{ left: 0 }}
                className="absolute top-1 bottom-1 rounded-full bg-white shadow-xs ring-1 ring-stone-200/90 pointer-events-none will-change-transform"
              />
            )}

            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    desktopItemRefs.current[item.id] = el;
                  }}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`group relative z-10 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-semibold whitespace-nowrap transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    isActive
                      ? 'text-teal-800'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <motion.span
                    className="inline-flex items-center justify-center"
                    animate={isActive ? { scale: 1.1, y: -0.5 } : { scale: 1, y: 0 }}
                    transition={PILL_SPRING}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5 ${
                        isActive ? 'stroke-[2.25] text-teal-700' : 'stroke-[1.85]'
                      }`}
                    />
                  </motion.span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Utility Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <motion.button
              type="button"
              onClick={onToggleSound}
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.92 }}
              aria-label={soundMuted ? 'Unmute interface sounds' : 'Mute interface sounds'}
              title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
              className="w-9 h-9 rounded-full border border-stone-200 bg-stone-50 text-stone-600 hover:text-stone-900 hover:bg-stone-100 flex items-center justify-center transition-colors"
            >
              <motion.span
                key={soundMuted ? 'muted' : 'active'}
                initial={{ scale: 0.75, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 500, damping: 25 }}
              >
                {soundMuted ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4 text-teal-700" />
                )}
              </motion.span>
            </motion.button>

            <motion.button
              type="button"
              onClick={() => onSelectTab('profile')}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.96 }}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border transition-colors text-xs font-semibold whitespace-nowrap ${
                activeTab === 'profile'
                  ? 'border-teal-200 bg-teal-50 text-teal-800'
                  : 'border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0 opacity-80" />
              <span className="max-w-[110px] truncate">{profileLabel}</span>
            </motion.button>
          </div>
        </div>
      </header>

      {/* Light Warm-White Floating Pill Mobile Dock with pure-transform sliding pill */}
      <div className="md:hidden fixed bottom-3 inset-x-3 z-30 flex justify-center pointer-events-none safe-bottom-pad">
        <nav
          aria-label="Mobile Navigation"
          className="pointer-events-auto w-full max-w-md rounded-full bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-[0_12px_32px_-8px_rgba(28,25,23,0.16)] p-1.5"
        >
          <div className="relative grid grid-cols-5">
            {/* Persistent GPU-accelerated sliding active pill */}
            <motion.div
              aria-hidden="true"
              initial={false}
              animate={{ x: `${activeIndex * 100}%` }}
              transition={PILL_SPRING}
              className="absolute inset-y-0 left-0 w-1/5 rounded-full bg-teal-700 shadow-xs pointer-events-none will-change-transform"
            />

            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative z-10 flex flex-col items-center justify-center gap-1 py-2 rounded-full transition-colors duration-200 focus:outline-none ${
                    isActive ? 'text-white' : 'text-stone-500 hover:text-stone-900'
                  }`}
                >
                  <motion.span
                    className="inline-flex"
                    animate={isActive ? { scale: 1.12, y: -0.5 } : { scale: 1, y: 0 }}
                    transition={PILL_SPRING}
                  >
                    <Icon className={`w-4.5 h-4.5 ${isActive ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                  </motion.span>
                  <span className="text-[10px] font-semibold leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </>
  );
}
