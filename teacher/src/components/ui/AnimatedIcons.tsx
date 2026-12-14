import React from 'react';
import type { ThemeMode } from '../../lib/theme';

/**
 * Nav/utility icons — crisp SVGs with GPU-accelerated spring animations
 * when active or hovered inside the floating liquid-glass pill footer.
 */
interface IconProps {
  active?: boolean;
  className?: string;
}

function base(active: boolean, className: string) {
  return {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: active ? 2.25 : 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    'aria-hidden': true,
  };
}

export function AnimatedHomeIcon({ active = false, className = 'w-[22px] h-[22px]' }: IconProps) {
  return (
    <svg
      key={active ? 'home-on' : 'home-off'}
      {...base(
        active,
        `${className} transition-transform duration-200 will-change-transform group-hover:-translate-y-0.5 group-hover:scale-110 ${
          active ? 'animate-nav-pop' : ''
        }`
      )}
    >
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.5" />
      <path d="M9.5 21v-6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6" />
    </svg>
  );
}

export function AnimatedExamsIcon({ active = false, className = 'w-[22px] h-[22px]' }: IconProps) {
  return (
    <svg
      key={active ? 'exams-on' : 'exams-off'}
      {...base(
        active,
        `${className} transition-transform duration-200 will-change-transform group-hover:-translate-y-0.5 group-hover:-rotate-3 group-hover:scale-110 ${
          active ? 'animate-nav-tilt' : ''
        }`
      )}
    >
      <rect x="5" y="4" width="14" height="17" rx="2.2" />
      <path d="M9 4.5h6V3a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v1.5Z" />
      <path d="M9 10.5h6" />
      <path d="M9 14.5h4.5" />
    </svg>
  );
}

export function AnimatedTrophyIcon({ active = false, className = 'w-[22px] h-[22px]' }: IconProps) {
  return (
    <svg
      key={active ? 'trophy-on' : 'trophy-off'}
      {...base(
        active,
        `${className} transition-transform duration-200 will-change-transform group-hover:-translate-y-0.5 group-hover:rotate-3 group-hover:scale-110 ${
          active ? 'animate-nav-tilt' : ''
        }`
      )}
    >
      <path d="M8 21h8" />
      <path d="M12 17v4" />
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4.5a1.5 1.5 0 0 0-1.5 1.5v1A3.5 3.5 0 0 0 6.5 12H7" />
      <path d="M17 6h2.5A1.5 1.5 0 0 1 21 7.5v1a3.5 3.5 0 0 1-3.5 3.5H17" />
    </svg>
  );
}

export function AnimatedSettingsIcon({
  active = false,
  className = 'w-[22px] h-[22px]',
}: IconProps) {
  return (
    <svg
      key={active ? 'settings-on' : 'settings-off'}
      {...base(
        active,
        `${className} transition-transform duration-300 will-change-transform group-hover:rotate-45 group-hover:scale-110 ${
          active ? 'animate-nav-gear' : ''
        }`
      )}
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

export function AnimatedBellIcon({
  hasUnread = false,
  className = 'w-7 h-7',
}: {
  hasUnread?: boolean;
  className?: string;
}) {
  void hasUnread;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function AnimatedThemeIcon({
  mode,
  className = 'w-6 h-6',
}: {
  mode: ThemeMode;
  className?: string;
}) {
  return (
    <svg
      key={mode}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${className} animate-fade-in`}
      aria-hidden="true"
    >
      {mode === 'light' && (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </>
      )}
      {mode === 'dark' && <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />}
      {mode === 'system' && (
        <>
          <rect x="2" y="3" width="20" height="14" rx="2" />
          <path d="M8 21h8M12 17v4" />
        </>
      )}
    </svg>
  );
}

export function AnimatedScanIcon({
  scanning = false,
  className = 'w-7 h-7',
}: {
  scanning?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
      <line
        x1="6"
        y1="12"
        x2="18"
        y2="12"
        className={scanning ? 'animate-pulse stroke-[var(--accent)]' : ''}
      />
    </svg>
  );
}

export function AnimatedCheckIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function AnimatedBrandLogo({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" />
      <path d="M22 10v6" />
      <path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5" />
    </svg>
  );
}
