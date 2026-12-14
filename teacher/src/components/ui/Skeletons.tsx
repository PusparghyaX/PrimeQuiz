export function ListRowsSkeleton({ rows = 5, label }: { rows?: number; label?: string }) {
  return (
    <div
      className="grouped-list"
      role={label ? 'status' : undefined}
      aria-busy={label ? true : undefined}
      aria-label={label}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="apple-row px-4 sm:px-5 py-3.5 flex items-center gap-3.5">
          <div className="skeleton-bar w-9 h-9 rounded-[11px] shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton-bar h-3.5 w-44 max-w-[70%] rounded" />
            <div className="skeleton-bar h-3 w-60 max-w-[85%] rounded" />
          </div>
          <div className="skeleton-bar h-5 w-14 rounded-full shrink-0 hidden sm:block" />
        </div>
      ))}
    </div>
  );
}

export function DetailSkeleton({ label = 'Loading details' }: { label?: string }) {
  return (
    <div className="space-y-3" role="status" aria-busy="true" aria-label={label}>
      {[1, 2, 3].map((i) => (
        <div key={i} className="apple-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="skeleton-bar h-3.5 w-12 rounded" />
            <div className="skeleton-bar h-5 w-16 rounded-full" />
          </div>
          <div className="skeleton-bar h-3.5 w-full rounded" />
          <div className="skeleton-bar h-3.5 w-2/3 rounded" />
        </div>
      ))}
    </div>
  );
}
