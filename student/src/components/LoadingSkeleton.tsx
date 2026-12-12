import { TabSkeleton } from './TabSkeleton';

export function BootLoadingScreen({
  status = 'Preparing your assessments...',
}: {
  status?: string;
}) {
  return (
    <div
      className="min-h-dvh bg-[#FAF9F6] select-none"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={status}
    >
      <div className="max-w-4xl mx-auto px-3 sm:px-5 pt-3">
        <div className="rounded-full bg-white/95 border border-stone-200/90 h-12 px-3 flex items-center justify-between" aria-hidden="true">
          <div className="flex items-center gap-2">
            <div className="skeleton-bar h-8 w-8 rounded-lg" />
            <div className="space-y-1.5">
              <div className="skeleton-bar h-3 w-20 rounded" />
              <div className="skeleton-bar h-2.5 w-12 rounded" />
            </div>
          </div>
          <div className="skeleton-bar h-8 w-24 rounded-full" />
        </div>
      </div>
      <TabSkeleton />
      <p className="text-center text-xs text-stone-500 -mt-1">{status}</p>
    </div>
  );
}
