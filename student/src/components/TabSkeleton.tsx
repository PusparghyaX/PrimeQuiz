export function TabSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-3.5" aria-hidden="true">
      <div className="space-y-2">
        <div className="skeleton-bar h-6 w-44 rounded-md" />
        <div className="skeleton-bar h-3.5 w-64 max-w-full rounded-md" />
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        <div className="skeleton-bar h-20 rounded-xl" />
        <div className="skeleton-bar h-20 rounded-xl" />
        <div className="skeleton-bar h-20 rounded-xl" />
      </div>
      <div className="skeleton-bar h-28 rounded-xl" />
      <div className="skeleton-bar h-28 rounded-xl" />
      <div className="skeleton-bar h-20 rounded-xl" />
    </div>
  );
}
