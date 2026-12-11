export function LoadingSkeleton({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-4" aria-busy="true">
      <div className="exam-surface rounded-2xl p-6 space-y-4 animate-pulse">
        <div className="h-3.5 w-28 bg-stone-200 rounded" />
        <div className="h-7 w-2/3 bg-stone-200 rounded" />
        <div className="h-4 w-full bg-stone-100 rounded" />
        <div className="h-4 w-4/5 bg-stone-100 rounded" />
      </div>
      <div className="exam-surface rounded-2xl p-6 space-y-3 animate-pulse">
        <div className="h-12 w-full bg-stone-100 rounded-xl" />
        <div className="h-12 w-full bg-stone-100 rounded-xl" />
        <div className="h-12 w-full bg-stone-100 rounded-xl" />
      </div>
      <p className="text-center text-xs font-medium text-stone-500">{label}</p>
    </div>
  );
}
