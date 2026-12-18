export function HomeSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-busy="true" aria-label="Loading workspace">
      {/* Compact Header Row Skeleton */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="skeleton-bar w-10 h-10 rounded-[10px]" />
          <div className="skeleton-bar h-6 w-32 rounded-[6px]" />
        </div>
        <div className="skeleton-bar h-[40px] w-28 rounded-[8px]" />
      </div>

      {/* 4-Col Metric Cards Skeleton */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="studio-panel p-5 flex items-center gap-3.5">
            <div className="skeleton-bar w-11 h-11 rounded-[10px] shrink-0" />
            <div className="space-y-2 flex-1">
              <div className="skeleton-bar h-3 w-16 rounded-[4px]" />
              <div className="skeleton-bar h-5 w-12 rounded-[4px]" />
            </div>
          </div>
        ))}
      </div>

      {/* Asymmetric 7/5 Bento Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 studio-panel p-5 space-y-4">
          <div className="skeleton-bar h-4 w-28 rounded-[4px]" />
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
            <div className="sm:col-span-5 flex justify-center">
              <div className="skeleton-bar w-[132px] h-[132px] rounded-full" />
            </div>
            <div className="sm:col-span-7 grid grid-cols-5 gap-2.5 items-end h-[108px]">
              {[38, 65, 90, 52, 74].map((h, idx) => (
                <div
                  key={idx}
                  className="skeleton-bar w-full rounded-[5px]"
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="lg:col-span-5 studio-panel divide-y divide-[var(--border)]">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="px-4 py-3.5 space-y-1.5">
              <div className="skeleton-bar h-4 w-36 rounded-[4px]" />
              <div className="skeleton-bar h-2.5 w-48 rounded-[4px]" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ListRowsSkeleton({ rows = 5, label }: { rows?: number; label?: string }) {
  return (
    <div
      className="studio-panel divide-y divide-[var(--border)] overflow-hidden"
      role={label ? 'status' : undefined}
      aria-busy={label ? true : undefined}
      aria-label={label}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center gap-3">
          <div className="skeleton-bar w-8 h-8 rounded-[7px] shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="skeleton-bar h-4 w-44 max-w-[70%] rounded-[4px]" />
            <div className="skeleton-bar h-2.5 w-60 max-w-[85%] rounded-[4px]" />
          </div>
          <div className="skeleton-bar h-4 w-14 rounded-[4px] shrink-0 hidden sm:block" />
        </div>
      ))}
    </div>
  );
}

export function DetailSkeleton({ label = 'Loading details' }: { label?: string }) {
  return (
    <div className="space-y-2.5" role="status" aria-busy="true" aria-label={label}>
      {[1, 2, 3].map((i) => (
        <div key={i} className="studio-panel p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="skeleton-bar h-3 w-11 rounded-[4px]" />
            <div className="skeleton-bar h-4 w-14 rounded-[4px]" />
          </div>
          <div className="skeleton-bar h-4 w-full rounded-[4px]" />
          <div className="skeleton-bar h-4 w-2/3 rounded-[4px]" />
        </div>
      ))}
    </div>
  );
}

export function ExamReviewSkeleton({ label = 'Loading questions' }: { label?: string }) {
  return (
    <div className="space-y-2.5" role="status" aria-busy="true" aria-label={label}>
      <div className="studio-panel p-3.5 sm:p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="skeleton-bar h-5 w-52 max-w-[75%] rounded-[6px]" />
          <div className="skeleton-bar h-3.5 w-72 max-w-[90%] rounded-[4px]" />
        </div>
        <div className="skeleton-bar h-[40px] w-32 rounded-[8px] shrink-0" />
      </div>
      {[1, 2, 3].map((i) => (
        <div key={i} className="studio-panel p-3 sm:p-3.5 space-y-2.5">
          <div className="skeleton-bar h-3 w-10 rounded-[4px]" />
          <div className="space-y-1.5">
            <div className="skeleton-bar h-4 w-full rounded-[4px]" />
            <div className="skeleton-bar h-4 w-4/5 rounded-[4px]" />
          </div>
          <div className="space-y-1.5 pt-0.5">
            {[1, 2, 3, 4].map((opt) => (
              <div
                key={opt}
                className="rounded-[9px] border border-[var(--border)] px-2.5 py-2 flex items-center gap-2"
              >
                <div className="skeleton-bar w-[26px] h-[26px] rounded-full shrink-0" />
                <div className="skeleton-bar h-3.5 w-2/3 rounded-[4px]" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function RosterSkeleton({ rows = 4 }: { rows?: number }) {
  const widths = [
    ['w-32', 'w-56'],
    ['w-24', 'w-44'],
    ['w-36', 'w-60'],
    ['w-28', 'w-48'],
    ['w-32', 'w-52'],
  ];
  return (
    <div
      className="grouped-list overflow-hidden"
      role="status"
      aria-busy="true"
      aria-label="Loading enrolled students"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="apple-row px-4 py-3.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className={`skeleton-bar h-4 ${widths[i % widths.length][0]} max-w-[70%] rounded-[4px]`} />
            <div className={`skeleton-bar h-3 ${widths[i % widths.length][1]} max-w-[85%] rounded-[4px]`} />
          </div>
          <div className="skeleton-bar w-10 h-10 sm:w-9 sm:h-9 rounded-full shrink-0" />
        </div>
      ))}
    </div>
  );
}

function FieldSkeleton({ labelWidth = 'w-20' }: { labelWidth?: string }) {
  return (
    <div className="space-y-1.5 min-w-0">
      <div className={`skeleton-bar h-3 ${labelWidth} max-w-full rounded-[4px]`} />
      <div className="skeleton-bar h-[42px] w-full rounded-[8px]" />
    </div>
  );
}

/** Skeleton of the Edit exam sheet, shown while the exam loads. */
export function ExamEditSkeleton() {
  return (
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-5"
      role="status"
      aria-busy="true"
      aria-label="Loading exam"
    >
      <div aria-hidden="true" className="animate-fade-in absolute inset-0 bg-slate-950/45 dark:bg-black/65 backdrop-blur-[4px]" />
      <div
        aria-hidden="true"
        className="animate-sheet-in relative w-full sm:max-w-[540px] flex flex-col bg-[var(--surface)] rounded-t-[16px] sm:rounded-[14px] border border-[var(--border-strong)] shadow-[var(--shadow-lg)] overflow-hidden"
        style={{ maxHeight: 'min(92dvh, 92vh)' }}
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-[var(--border-strong)] mx-auto shrink-0 mt-1.5" />
        {/* Sheet header */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border)] shrink-0">
          <div className="skeleton-bar w-8 h-8 rounded-[7px] shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="skeleton-bar h-4 w-24 rounded-[4px]" />
            <div className="skeleton-bar h-3 w-44 max-w-[80%] rounded-[4px]" />
          </div>
          <div className="skeleton-bar w-9 h-9 sm:w-8 sm:h-8 rounded-[7px] shrink-0" />
        </div>
        {/* Body: stepper, tabs, field grid */}
        <div className="p-3.5 sm:p-5 overflow-hidden">
          <div className="mb-2">
            <div className="flex items-start justify-between gap-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex-1 flex flex-col items-center min-w-0">
                  <div className="skeleton-bar w-5 h-5 rounded-full" />
                  <div className="skeleton-bar mt-1 h-3 w-14 max-w-full rounded-[4px]" />
                </div>
              ))}
            </div>
            <div className="skeleton-bar mt-1.5 h-0.5 rounded-full" />
          </div>
          <div className="space-y-2">
            <div className="skeleton-bar h-9 w-full rounded-[9px]" />
            <FieldSkeleton labelWidth="w-16" />
            <div className="grid grid-cols-2 gap-2">
              <FieldSkeleton labelWidth="w-20" />
              <FieldSkeleton labelWidth="w-12" />
            </div>
            <div className="space-y-1.5">
              <div className="skeleton-bar h-3 w-36 max-w-full rounded-[4px]" />
              <div className="grid grid-cols-2 gap-2">
                <div className="skeleton-bar h-[52px] rounded-[10px]" />
                <div className="skeleton-bar h-[52px] rounded-[10px]" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <FieldSkeleton labelWidth="w-16" />
              <FieldSkeleton labelWidth="w-12" />
              <FieldSkeleton labelWidth="w-14" />
            </div>
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border)] px-3 py-2.5">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="skeleton-bar h-3.5 w-40 max-w-[85%] rounded-[4px]" />
                  <div className="skeleton-bar h-3 w-56 max-w-full rounded-[4px]" />
                </div>
                <div className="skeleton-bar w-11 h-6 rounded-full shrink-0" />
              </div>
            ))}
          </div>
        </div>
        {/* Footer */}
        <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
          <div className="skeleton-bar h-10 w-full rounded-[8px]" />
        </div>
      </div>
    </div>
  );
}

function PageHeaderSkeleton({ titleWidth = 'w-28', actionWidth = 'w-28' }: { titleWidth?: string; actionWidth?: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <div className="skeleton-bar w-10 h-10 rounded-[10px] shrink-0" />
        <div className={`skeleton-bar h-7 ${titleWidth} rounded-[6px]`} />
      </div>
      <div className={`skeleton-bar h-[42px] ${actionWidth} rounded-[8px] shrink-0`} />
    </div>
  );
}

export function ExamsSkeleton() {
  return (
    <div className="space-y-4 pb-8" role="status" aria-busy="true" aria-label="Loading exams">
      <PageHeaderSkeleton titleWidth="w-24" actionWidth="w-32" />
      <div className="flex gap-2 overflow-hidden">
        {['w-16', 'w-20', 'w-24', 'w-20', 'w-24'].map((w, i) => (
          <div key={i} className={`skeleton-bar h-9 ${w} rounded-full shrink-0`} />
        ))}
      </div>
      <ListRowsSkeleton rows={6} />
    </div>
  );
}

export function ResultsSkeleton() {
  return (
    <div className="space-y-4 pb-8" role="status" aria-busy="true" aria-label="Loading results">
      <PageHeaderSkeleton titleWidth="w-28" actionWidth="w-60 max-w-full" />
      <ListRowsSkeleton rows={6} />
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div className="space-y-5 pb-8" role="status" aria-busy="true" aria-label="Loading settings">
      <PageHeaderSkeleton titleWidth="w-28" actionWidth="w-24" />
      <div className="studio-panel p-4 flex items-center gap-3.5">
        <div className="skeleton-bar w-14 h-14 rounded-full shrink-0" />
        <div className="flex-1 space-y-2">
          <div className="skeleton-bar h-5 w-44 max-w-[70%] rounded-[5px]" />
          <div className="skeleton-bar h-3.5 w-60 max-w-[85%] rounded-[4px]" />
        </div>
      </div>
      {[4, 3, 2].map((rows, group) => (
        <div key={group} className="space-y-1.5">
          <div className="skeleton-bar h-3.5 w-24 rounded-[4px] ml-1" />
          <div className="studio-panel divide-y divide-[var(--border)] overflow-hidden">
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="px-4 py-3.5 flex items-center gap-3">
                <div className="skeleton-bar w-8 h-8 rounded-[8px] shrink-0" />
                <div className="skeleton-bar h-4 w-48 max-w-[65%] rounded-[4px] flex-1" />
                <div className="skeleton-bar w-4 h-4 rounded-[4px] shrink-0" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Layout-matching skeleton for a teacher tab while its chunk loads. */
export function TeacherTabSkeleton({ pathname }: { pathname: string }) {
  if (pathname.startsWith('/exams')) return <ExamsSkeleton />;
  if (pathname.startsWith('/results')) return <ResultsSkeleton />;
  if (pathname.startsWith('/settings')) return <SettingsSkeleton />;
  return <HomeSkeleton />;
}
