import React from 'react';

function Bone({ className }: { className: string }) {
  return <div aria-hidden="true" className={`skeleton-bar ${className}`} />;
}

/** Matches Home.tsx 1:1 */
export function HomePageSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading overview" className="space-y-5">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="space-y-1.5">
          <Bone className="h-5 w-28 rounded-md" />
          <Bone className="h-3 w-56 max-w-[65vw] rounded" />
        </div>
        <Bone className="h-8 w-24 rounded-lg shrink-0" />
      </div>

      {/* 4-column metric strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="exam-surface rounded-xl p-3.5 space-y-2">
            <Bone className="h-3 w-16 rounded" />
            <Bone className="h-6 w-12 rounded-md" />
          </div>
        ))}
      </div>

      {/* Performance & Channel Insights Card */}
      <section className="exam-surface rounded-xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <Bone className="h-3.5 w-44 rounded" />
          <Bone className="h-3 w-20 rounded" />
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-4">
          <Bone className="w-[86px] h-[86px] rounded-full shrink-0" />
          <div className="flex-1 w-full space-y-2">
            <div className="flex items-center justify-between">
              <Bone className="h-3 w-28 rounded" />
              <Bone className="h-2.5 w-12 rounded" />
            </div>
            <div className="grid grid-cols-5 gap-1.5 items-end h-[66px]">
              <Bone className="h-6 w-full rounded-md" />
              <Bone className="h-10 w-full rounded-md" />
              <Bone className="h-14 w-full rounded-md" />
              <Bone className="h-12 w-full rounded-md" />
              <Bone className="h-8 w-full rounded-md" />
            </div>
          </div>
        </div>
        <div className="pt-3 border-t border-stone-100 dark:border-stone-800 space-y-1.5">
          <div className="flex items-center justify-between">
            <Bone className="h-3 w-24 rounded" />
            <Bone className="h-3 w-24 rounded" />
          </div>
          <Bone className="h-2 w-full rounded-full" />
        </div>
      </section>

      {/* Batches Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Bone className="h-4 w-24 rounded" />
          <Bone className="h-7 w-24 rounded-lg" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="exam-surface rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1.5 flex-1 min-w-0">
                  <Bone className="h-4 w-36 rounded" />
                  <Bone className="h-3 w-28 rounded" />
                </div>
                <Bone className="h-5 w-16 rounded-md shrink-0" />
              </div>
              <div className="pt-2 border-t border-stone-100 dark:border-stone-800 flex items-center justify-between gap-2">
                <Bone className="h-3 w-24 rounded" />
                <div className="flex items-center gap-1.5">
                  <Bone className="h-7 w-18 rounded-lg" />
                  <Bone className="h-7 w-7 rounded-lg" />
                  <Bone className="h-7 w-7 rounded-lg" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Students by Performance Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Bone className="h-4 w-44 rounded" />
          <Bone className="h-3 w-16 rounded" />
        </div>
        <div className="exam-surface rounded-xl divide-y divide-stone-100 dark:divide-stone-800">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Bone className="h-4 w-6 rounded shrink-0" />
                <div className="space-y-1.5 min-w-0 flex-1">
                  <Bone className="h-3.5 w-36 max-w-[65%] rounded" />
                  <Bone className="h-2.5 w-28 max-w-[50%] rounded" />
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Bone className="h-4 w-10 rounded" />
                <Bone className="h-4 w-4 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Matches Exams.tsx 1:1 */
export function ExamsPageSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading exams" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="space-y-1.5">
          <Bone className="h-5 w-24 rounded-md" />
          <Bone className="h-3 w-60 max-w-[70vw] rounded" />
        </div>
        <Bone className="h-8 w-24 rounded-lg shrink-0" />
      </div>

      {/* Search + Status Filter Tabs */}
      <div className="flex flex-col sm:flex-row gap-2">
        <Bone className="h-9 flex-1 rounded-lg" />
        <div className="flex items-center gap-1 bg-stone-100 dark:bg-[#101318] p-0.5 rounded-lg border border-stone-200 dark:border-stone-800 shrink-0">
          {Array.from({ length: 4 }).map((_, i) => (
            <Bone key={i} className="h-7 w-16 rounded-md" />
          ))}
        </div>
      </div>

      {/* Exam Cards */}
      <div className="space-y-2.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="exam-surface rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <Bone className="h-3 w-44 rounded" />
              <Bone className="h-4 w-3/5 rounded" />
              <Bone className="h-3 w-52 rounded" />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Bone className="h-8 w-16 rounded-lg" />
              <Bone className="h-8 w-14 rounded-lg" />
              <Bone className="h-8 w-16 rounded-lg" />
              <Bone className="h-8 w-8 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches Results.tsx View 1 (Exam selector list) 1:1 */
export function ResultsListSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading exam results list" className="space-y-4">
      <div className="space-y-1.5">
        <Bone className="h-5 w-24 rounded-md" />
        <Bone className="h-3 w-64 max-w-[75vw] rounded" />
      </div>

      <Bone className="h-9 w-full rounded-lg" />

      <div className="exam-surface rounded-xl divide-y divide-stone-100 dark:divide-stone-800">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Bone className="h-4 w-52 max-w-[70%] rounded" />
              <Bone className="h-3 w-44 max-w-[60%] rounded" />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Bone className="h-5 w-16 rounded-md" />
              <Bone className="h-4 w-4 rounded" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches Results.tsx View 2 (Exam analytics + ranked attempt rows) 1:1 */
export function ResultsDetailSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading exam results" className="space-y-4">
      {/* Analytics Summary Card */}
      <section className="exam-surface rounded-xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <Bone className="h-3.5 w-36 rounded" />
          <Bone className="h-3 w-20 rounded" />
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-4">
          <Bone className="w-[86px] h-[86px] rounded-full shrink-0" />
          <div className="flex-1 w-full space-y-2">
            <div className="grid grid-cols-5 gap-1.5 items-end h-[66px]">
              <Bone className="h-6 w-full rounded-md" />
              <Bone className="h-9 w-full rounded-md" />
              <Bone className="h-14 w-full rounded-md" />
              <Bone className="h-11 w-full rounded-md" />
              <Bone className="h-8 w-full rounded-md" />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-1 gap-2 w-full sm:w-28 shrink-0">
            <div className="rounded-lg border border-stone-100 dark:border-stone-800 p-2 space-y-1">
              <Bone className="h-2.5 w-12 rounded" />
              <Bone className="h-4 w-10 rounded" />
            </div>
            <div className="rounded-lg border border-stone-100 dark:border-stone-800 p-2 space-y-1">
              <Bone className="h-2.5 w-12 rounded" />
              <Bone className="h-4 w-10 rounded" />
            </div>
          </div>
        </div>
      </section>

      {/* Channel Filter + Search + Export */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex items-center gap-1 bg-stone-100 dark:bg-[#101318] p-0.5 rounded-lg border border-stone-200 dark:border-stone-800 shrink-0">
          {Array.from({ length: 3 }).map((_, i) => (
            <Bone key={i} className="h-7 w-16 rounded-md" />
          ))}
        </div>
        <Bone className="h-8 flex-1 rounded-lg" />
        <Bone className="h-8 w-24 rounded-lg shrink-0" />
      </div>

      {/* Ranked Submissions Table */}
      <div className="exam-surface rounded-xl divide-y divide-stone-100 dark:divide-stone-800">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <Bone className="h-4 w-7 rounded shrink-0" />
              <div className="space-y-1.5 min-w-0 flex-1">
                <Bone className="h-3.5 w-40 max-w-[65%] rounded" />
                <Bone className="h-2.5 w-32 max-w-[50%] rounded" />
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="space-y-1 text-right">
                <Bone className="h-3.5 w-12 ml-auto rounded" />
                <Bone className="h-2.5 w-10 ml-auto rounded" />
              </div>
              <Bone className="h-4 w-4 rounded" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches Attempt Detail Sheet breakdown inside Results.tsx 1:1 */
export function AttemptBreakdownSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading answer breakdown" className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="rounded-lg border border-stone-200 dark:border-stone-800 p-2.5 space-y-1.5"
          >
            <Bone className="h-2.5 w-12 rounded" />
            <Bone className="h-4 w-10 rounded" />
          </div>
        ))}
      </div>

      {Array.from({ length: 3 }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-stone-200 dark:border-stone-800 p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <Bone className="h-3 w-20 rounded" />
            <Bone className="h-3.5 w-14 rounded" />
          </div>
          <div className="space-y-1.5">
            <Bone className="h-3.5 w-full rounded" />
            <Bone className="h-3.5 w-4/5 rounded" />
          </div>
          <div className="space-y-1.5 pt-0.5">
            {Array.from({ length: 4 }).map((__, j) => (
              <div
                key={j}
                className="rounded-lg border border-stone-100 dark:border-stone-800 px-2.5 py-1.5 flex items-center gap-2"
              >
                <Bone className="w-5 h-5 rounded shrink-0" />
                <Bone className="h-3 flex-1 max-w-[75%] rounded" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Matches Exam Editor Sheet while loading existing exam questions */
export function ExamEditorSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading exam editor" className="space-y-3.5">
      <div className="grid grid-cols-3 gap-1 bg-stone-100 dark:bg-[#101318] p-1 rounded-xl">
        {Array.from({ length: 3 }).map((_, i) => (
          <Bone key={i} className="h-7 rounded-lg" />
        ))}
      </div>
      <div className="space-y-1.5">
        <Bone className="h-3 w-20 rounded" />
        <Bone className="h-9 w-full rounded-lg" />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1.5">
          <Bone className="h-3 w-20 rounded" />
          <Bone className="h-9 w-full rounded-lg" />
        </div>
        <div className="space-y-1.5">
          <Bone className="h-3 w-16 rounded" />
          <Bone className="h-9 w-full rounded-lg" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Bone className="h-16 rounded-lg" />
        <Bone className="h-16 rounded-lg" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Bone className="h-14 rounded-lg" />
        <Bone className="h-14 rounded-lg" />
        <Bone className="h-14 rounded-lg" />
      </div>
      <Bone className="h-10 w-full rounded-lg" />
    </div>
  );
}

/** Matches BatchManageModal enrolled students list 1:1 */
export function BatchRosterSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading enrolled students"
      className="divide-y divide-stone-100 dark:divide-stone-800"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="py-2.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Bone className="w-7 h-7 rounded-full shrink-0" />
            <div className="space-y-1.5 min-w-0 flex-1">
              <Bone className="h-3.5 w-32 max-w-[70%] rounded" />
              <Bone className="h-2.5 w-24 rounded" />
            </div>
          </div>
          <Bone className="h-7 w-7 rounded-lg shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** Matches Settings.tsx 1:1 */
export function SettingsPageSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading settings" className="space-y-4">
      <div className="space-y-1.5">
        <Bone className="h-5 w-28 rounded-md" />
        <Bone className="h-3 w-64 max-w-[75vw] rounded" />
      </div>

      {/* Account Card */}
      <section className="exam-surface rounded-xl p-4 space-y-3.5">
        <div className="flex items-center gap-3">
          <Bone className="w-10 h-10 rounded-full shrink-0" />
          <div className="space-y-1.5">
            <Bone className="h-4 w-36 rounded" />
            <Bone className="h-3 w-44 rounded" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Bone className="h-9 w-full rounded-lg" />
          <Bone className="h-9 w-full rounded-lg" />
        </div>
        <Bone className="h-8 w-28 rounded-lg" />
      </section>

      {/* Appearance Card */}
      <section className="exam-surface rounded-xl p-4 space-y-3">
        <Bone className="h-4 w-28 rounded" />
        <div className="grid grid-cols-3 gap-2">
          <Bone className="h-9 rounded-lg" />
          <Bone className="h-9 rounded-lg" />
          <Bone className="h-9 rounded-lg" />
        </div>
      </section>

      {/* Delivery Channels Card */}
      <section className="exam-surface rounded-xl p-4 space-y-3">
        <Bone className="h-4 w-36 rounded" />
        <Bone className="h-3 w-4/5 rounded" />
        <Bone className="h-10 w-full rounded-lg" />
      </section>
    </div>
  );
}

/** Matches standalone routes (/auth-recovery, /privacy, /terms, /contact, /telegram/review) */
export function StandalonePageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading page"
      className="min-h-dvh bg-[#FAF9F6] dark:bg-[#0B0D10] flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full exam-surface rounded-2xl p-6 space-y-4">
        <Bone className="h-4 w-28 rounded" />
        <div className="space-y-2">
          <Bone className="h-5 w-48 rounded-md" />
          <Bone className="h-3 w-full rounded" />
          <Bone className="h-3 w-4/5 rounded" />
        </div>
        <div className="space-y-2.5 pt-1">
          <Bone className="h-10 w-full rounded-lg" />
          <Bone className="h-10 w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}

/** Route-aware skeleton rendered inside DashboardLayout (Suspense fallback & initial page load) */
export function RoutePageSkeleton({ pathname }: { pathname: string }) {
  if (pathname.startsWith('/exams')) return <ExamsPageSkeleton />;
  if (pathname.startsWith('/results')) return <ResultsListSkeleton />;
  if (pathname.startsWith('/settings')) return <SettingsPageSkeleton />;
  return <HomePageSkeleton />;
}

/** Full-shell boot skeleton — matches DashboardLayout floating pill header + active route page 1:1 */
export function AppBootSkeleton({ pathname }: { pathname: string }) {
  if (
    pathname.startsWith('/auth-recovery') ||
    pathname.startsWith('/privacy') ||
    pathname.startsWith('/terms') ||
    pathname.startsWith('/contact') ||
    pathname.startsWith('/telegram/review')
  ) {
    return <StandalonePageSkeleton />;
  }

  return (
    <div className="min-h-dvh bg-[#FAF9F6] dark:bg-[#0B0D10] flex flex-col">
      {/* Floating Pill Header Skeleton */}
      <header className="sticky top-0 z-30 px-2.5 sm:px-5 pt-2 pb-1">
        <div className="max-w-4xl mx-auto rounded-full bg-white/95 dark:bg-[#14171D]/95 border border-stone-200/90 dark:border-stone-800 shadow-[0_6px_18px_-10px_rgba(28,25,23,0.12)] px-2.5 sm:px-3 h-12 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bone className="w-7 h-7 rounded-lg" />
            <div className="space-y-1">
              <Bone className="h-3.5 w-18 rounded" />
              <Bone className="h-2 w-11 rounded" />
            </div>
          </div>

          <div className="hidden md:flex items-center gap-1 bg-stone-100/90 dark:bg-[#0D1015] p-1 rounded-full border border-stone-200/80 dark:border-stone-800">
            <Bone className="h-7 w-18 rounded-full" />
            <Bone className="h-7 w-18 rounded-full" />
            <Bone className="h-7 w-18 rounded-full" />
            <Bone className="h-7 w-20 rounded-full" />
          </div>

          <div className="flex items-center gap-1.5">
            <Bone className="w-8 h-8 rounded-full" />
            <Bone className="w-8 h-8 rounded-full" />
            <Bone className="hidden sm:block h-8 w-24 rounded-full" />
            <Bone className="w-8 h-8 rounded-full" />
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 pb-22 md:pb-8">
        <RoutePageSkeleton pathname={pathname} />
      </main>

      {/* Mobile Bottom Dock Skeleton */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-30 px-3 pb-[calc(env(safe-area-inset-bottom)+0.55rem)] pt-1 pointer-events-none">
        <div className="max-w-sm mx-auto rounded-full bg-white/95 dark:bg-[#14171D]/95 border border-stone-200/90 dark:border-stone-800 p-1.5 grid grid-cols-4 gap-1.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <Bone key={i} className="h-9 rounded-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
