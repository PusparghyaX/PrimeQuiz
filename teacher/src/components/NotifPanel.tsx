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
      <div className="animate-notif-in absolute right-0 top-12 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-[20px] apple-glass-popover overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-[var(--separator)]">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#1d1d1f] dark:text-white">
            <Bell className="w-4 h-4 text-[#0062ce] dark:text-[#409cff]" />
            Recent submissions
          </div>
          {attempts.length > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0062ce] dark:text-[#409cff] hover:opacity-75 transition-opacity cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" /> Mark read
            </button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto">
          {attempts.length === 0 ? (
            <div className="px-4 py-9 text-center text-[13px] text-[var(--label-2)]">
              No student submissions yet.
            </div>
          ) : (
            attempts.slice(0, 8).map((a, idx) => {
              const unread = !seenIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenResults(a.exam_id)}
                  className={`relative w-full text-left px-4 py-3 apple-row flex items-start gap-3 cursor-pointer ${
                    unread ? 'bg-[#007aff]/[0.06] dark:bg-[#0a84ff]/[0.12]' : ''
                  }`}
                >
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-4 right-0 h-[0.5px] bg-[var(--separator)]"
                    />
                  )}
                  <div className="mt-0.5 w-8 h-8 rounded-[10px] bg-[#007aff]/10 dark:bg-[#0a84ff]/18 text-[#0062ce] dark:text-[#409cff] flex items-center justify-center shrink-0">
                    {a.student_type === 'telegram' ? (
                      <Send className="w-3.5 h-3.5" />
                    ) : (
                      <Globe className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white truncate">
                        {a.student_name}
                      </span>
                      <span className="text-[12px] font-semibold text-[#248a3d] dark:text-[#30d158] shrink-0 tabular-nums">
                        {a.score}/{a.max_score}
                      </span>
                    </div>
                    <p className="text-[12px] text-[var(--label-2)] truncate">
                      {a.exam_title}
                    </p>
                    <p className="text-[11px] text-[var(--label-3)] mt-0.5">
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
