import React from 'react';
import { Bell, CheckCheck, Globe, Send } from 'lucide-react';
import { formatRelativeTime } from '../lib/time';
import type { AttemptSummary } from '../types';

interface NotifPanelProps {
  attempts: AttemptSummary[];
  seenIds: string[];
  onMarkAllRead: () => void;
  onClose: () => void;
  onOpenResults: (examId?: string) => void;
}

export function NotifPanel({
  attempts,
  seenIds,
  onMarkAllRead,
  onClose,
  onOpenResults,
}: NotifPanelProps) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="animate-notif-in absolute right-0 top-10 z-50 w-72 sm:w-80 rounded-2xl liquid-glass overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-zinc-200/70 dark:border-zinc-800/90">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <Bell className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
            Recent submissions
          </div>
          {attempts.length > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <CheckCheck className="w-3 h-3" /> Mark read
            </button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
          {attempts.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
              No student submissions yet.
            </div>
          ) : (
            attempts.slice(0, 8).map((a) => {
              const unread = !seenIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenResults(a.exam_id)}
                  className={`w-full text-left px-3.5 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors flex items-start gap-2.5 cursor-pointer ${
                    unread ? 'bg-blue-50/40 dark:bg-blue-950/25' : ''
                  }`}
                >
                  <div className="mt-0.5 w-6 h-6 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0">
                    {a.student_type === 'telegram' ? (
                      <Send className="w-3 h-3" />
                    ) : (
                      <Globe className="w-3 h-3" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {a.student_name}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                        {a.score}/{a.max_score}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {a.exam_title}
                    </p>
                    <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-0.5">
                      {formatRelativeTime(a.submitted_at || a.started_at)}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
