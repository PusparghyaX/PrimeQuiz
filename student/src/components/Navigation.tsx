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
  stiffness: 380,
  damping: 32,
  mass: 0.7,
};

export function BrandLogo() {
  return (
    <motion.div
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      className="flex items-center gap-2 shrink-0"
    >
      <div className="w-7 h-7 rounded-lg bg-teal-700 text-white flex items-center justify-center shadow-xs">
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" aria-hidden="true">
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
      <div className="leading-none">
        <div className="text-[14px] font-extrabold tracking-tight text-stone-900 whitespace-nowrap">
          Prime<span className="text-teal-700">Quiz</span>
        </div>
        <div className="text-[9.5px] font-semibold text-stone-400 whitespace-nowrap mt-0.5">
          Student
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
    : 'Guest';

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
      {/* Compact Floating Top Header */}
      <header className="sticky top-0 z-30 px-2.5 sm:px-5 pt-2 pb-1 pointer-events-none">
        <div className="pointer-events-auto max-w-4xl mx-auto rounded-full bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-[0_6px_18px_-10px_rgba(28,25,23,0.12)] px-2.5 sm:px-3 h-12 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            aria-label="PrimeQuiz Student — go to Home"
            aria-current={activeTab === 'home' ? 'page' : undefined}
            className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-lg pl-0.5 min-h-10 inline-flex items-center"
          >
            <BrandLogo />
          </button>

          {/* Compact Desktop Tab Switcher */}
          <nav
            ref={desktopNavRef}
            aria-label="Primary"
            className="hidden md:flex relative items-center gap-0.5 bg-stone-100/90 p-0.5 rounded-full border border-stone-200/80"
          >
            {desktopPill.ready && (
              <motion.div
                aria-hidden="true"
                initial={false}
                animate={{ x: desktopPill.x, width: desktopPill.width }}
                transition={PILL_SPRING}
                style={{ left: 0 }}
                className="absolute top-0.5 bottom-0.5 rounded-full bg-white shadow-xs ring-1 ring-stone-200/90 pointer-events-none will-change-transform"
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
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`group relative z-10 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 min-h-10 min-w-10 rounded-full text-xs font-semibold whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    isActive
                      ? 'text-teal-800'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'stroke-[2.2] text-teal-700' : 'stroke-[1.8]'
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact Utility Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <motion.button
              type="button"
              onClick={onToggleSound}
              whileTap={{ scale: 0.92 }}
              aria-label={soundMuted ? 'Unmute interface sounds' : 'Mute interface sounds'}
              aria-pressed={soundMuted}
              title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
              className="min-w-10 min-h-10 rounded-full border border-stone-200 bg-stone-50 text-stone-600 hover:text-stone-900 hover:bg-stone-100 flex items-center justify-center transition-colors"
            >
              {soundMuted ? (
                <VolumeX className="w-3.5 h-3.5" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-teal-700" />
              )}
            </motion.button>

            <motion.button
              type="button"
              onClick={() => onSelectTab('profile')}
              whileTap={{ scale: 0.96 }}
              aria-label={`Profile: ${profileLabel}`}
              aria-current={activeTab === 'profile' ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 min-h-10 min-w-10 rounded-full border transition-colors text-[11px] font-semibold whitespace-nowrap ${
                activeTab === 'profile'
                  ? 'border-teal-200 bg-teal-50 text-teal-800'
                  : 'border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700'
              }`}
            >
              {telegramUser?.photo_url ? (
                <img
                  src={`${telegramUser.photo_url}${telegramUser.photo_url.includes('?') ? '&' : '?'}pq=${Math.floor(Date.now() / 60000)}`}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover shrink-0 ring-1 ring-stone-200"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : (
                <User className="w-3 h-3 shrink-0 opacity-80" />
              )}
              <span className="max-w-[92px] truncate">{profileLabel}</span>
            </motion.button>
          </div>
        </div>
      </header>

      {/* Compact Mobile Bottom Dock */}
      <div className="md:hidden fixed bottom-2 inset-x-2.5 z-30 flex justify-center pointer-events-none safe-bottom-pad">
        <nav
          aria-label="Mobile Navigation"
          className="pointer-events-auto w-full max-w-sm rounded-full bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-[0_10px_24px_-8px_rgba(28,25,23,0.16)] p-1"
        >
          <div className="relative grid grid-cols-5">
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
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-10 min-w-10 rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    isActive ? 'text-white' : 'text-stone-500 hover:text-stone-900'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isActive ? 'stroke-[2.25]' : 'stroke-[1.8]'}`} />
                  <span className="text-[9.5px] font-semibold leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </>
  );
}
