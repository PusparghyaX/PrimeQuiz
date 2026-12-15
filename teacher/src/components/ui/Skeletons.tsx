export function HomeSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-busy="true" aria-label="Loading workspace">
      {/* Compact Header Row Skeleton */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="skeleton-bar w-9 h-9 rounded-[10px]" />
          <div className="skeleton-bar h-6 w-32 rounded-[6px]" />
        </div>
        <div className="skeleton-bar h-[34px] w-28 rounded-[8px]" />
      </div>

      {/* 4-Col Metric Cards Skeleton */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="studio-panel p-4 flex items-center gap-3.5">
            <div className="skeleton-bar w-10 h-10 rounded-[10px] shrink-0" />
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
            <div key={i} className="px-4 py-3 space-y-1.5">
              <div className="skeleton-bar h-3.5 w-36 rounded-[4px]" />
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
        <div key={i} className="px-4 py-3 flex items-center gap-3">
          <div className="skeleton-bar w-7 h-7 rounded-[7px] shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="skeleton-bar h-3.5 w-44 max-w-[70%] rounded-[4px]" />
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
        <div key={i} className="studio-panel p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="skeleton-bar h-3 w-10 rounded-[4px]" />
            <div className="skeleton-bar h-3.5 w-14 rounded-[4px]" />
          </div>
          <div className="skeleton-bar h-3.5 w-full rounded-[4px]" />
          <div className="skeleton-bar h-3.5 w-2/3 rounded-[4px]" />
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
        <div key={i} className="apple-row px-4 py-3 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className={`skeleton-bar h-3.5 ${widths[i % widths.length][0]} max-w-[70%] rounded-[4px]`} />
            <div className={`skeleton-bar h-3 ${widths[i % widths.length][1]} max-w-[85%] rounded-[4px]`} />
          </div>
          <div className="skeleton-bar w-9 h-9 sm:w-8 sm:h-8 rounded-full shrink-0" />
        </div>
      ))}
    </div>
  );
}
