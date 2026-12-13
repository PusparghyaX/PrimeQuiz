const cardCls =
  'rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#14171D]';

export function PageSkeleton({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label={label}>
      <div className="space-y-2">
        <div className="skeleton-bar h-6 w-48 max-w-full rounded-md" />
        <div className="skeleton-bar h-3.5 w-72 max-w-full rounded-md" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className={cardCls + ' p-3.5'}>
            <div className="skeleton-bar h-2.5 w-14 rounded mb-2.5" />
            <div className="skeleton-bar h-6 w-12 rounded" />
          </div>
        ))}
      </div>
      <ListRowsSkeleton rows={4} />
    </div>
  );
}

export function ListRowsSkeleton({ rows = 5, label }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-2" role={label ? 'status' : undefined} aria-busy={label ? true : undefined} aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cardCls + ' p-3 flex items-center gap-3'}>
          <div className="skeleton-bar w-9 h-9 rounded-lg shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="skeleton-bar h-3.5 w-40 max-w-[70%] rounded" />
            <div className="skeleton-bar h-3 w-56 max-w-[85%] rounded" />
          </div>
          <div className="skeleton-bar h-6 w-14 rounded-full shrink-0 hidden sm:block" />
        </div>
      ))}
    </div>
  );
}

export function DetailSkeleton({ label = 'Loading details' }: { label?: string }) {
  return (
    <div className="space-y-2.5" role="status" aria-busy="true" aria-label={label}>
      {[1, 2, 3].map((i) => (
        <div key={i} className={cardCls + ' p-3 space-y-2'}>
          <div className="flex items-center justify-between gap-2">
            <div className="skeleton-bar h-3.5 w-10 rounded" />
            <div className="skeleton-bar h-5 w-16 rounded-full" />
          </div>
          <div className="skeleton-bar h-3.5 w-full rounded" />
          <div className="skeleton-bar h-3.5 w-2/3 rounded" />
        </div>
      ))}
    </div>
  );
}
