/**
 * Loading skeletons that mirror the real screen layouts (same containers,
 * cards, rows and spacing), shown only while that screen is actually loading.
 */

export type SkeletonVariant =
  | 'home'
  | 'exams'
  | 'results'
  | 'leaderboard'
  | 'profile'
  | 'exam-details'
  | 'live-exam'
  | 'exam-review'
  | 'answers';

function Bar({ className = '' }: { className?: string }) {
  return <div className={`skeleton-bar rounded-md ${className}`} />;
}

function SectionHeader({ button = false }: { button?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <Bar className="h-3.5 w-3.5 rounded" />
        <Bar className="h-4 w-40" />
      </div>
      {button && <Bar className="h-6 w-24 rounded-lg" />}
    </div>
  );
}

function ExamCard() {
  return (
    <div className="exam-surface rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="space-y-2 min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <Bar className="h-4 w-16 rounded" />
          <Bar className="h-4 w-12 rounded" />
        </div>
        <Bar className="h-4 w-3/5" />
        <Bar className="h-3 w-2/5" />
      </div>
      <Bar className="h-8 w-28 rounded-lg shrink-0" />
    </div>
  );
}

function DividedRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="exam-surface rounded-xl divide-y divide-stone-100 overflow-hidden">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-3.5 py-3 flex items-center justify-between gap-3">
          <div className="space-y-1.5 flex-1">
            <Bar className="h-3.5 w-1/2" />
            <Bar className="h-3 w-1/3" />
          </div>
          <Bar className="h-4 w-14 shrink-0" />
        </div>
      ))}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      <section className="exam-surface rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <Bar className="h-6 w-52" />
          <div className="w-full lg:w-72 shrink-0 space-y-1.5">
            <Bar className="h-3 w-36" />
            <div className="flex items-center gap-1.5">
              <Bar className="h-8 flex-1 rounded-lg" />
              <Bar className="h-8 w-16 rounded-lg shrink-0" />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 mt-4 pt-3.5 border-t border-stone-100">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-2">
              <Bar className="w-7 h-7 rounded-lg hidden sm:block shrink-0" />
              <div className="space-y-1.5">
                <Bar className="h-3 w-16" />
                <Bar className="h-5 w-10" />
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-2.5">
        <SectionHeader button />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {[0, 1].map((i) => (
            <div key={i} className="exam-surface rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <Bar className="h-4 w-1/2" />
                <Bar className="h-5 w-16 rounded-full shrink-0" />
              </div>
              <Bar className="h-3 w-2/3" />
              <div className="flex items-center gap-1.5 pt-1">
                <Bar className="h-6 w-20 rounded-lg" />
                <Bar className="h-6 w-20 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-2.5">
        <SectionHeader />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <ExamCard />
          <ExamCard />
        </div>
      </section>
      <section className="space-y-2.5">
        <SectionHeader />
        <DividedRows rows={2} />
      </section>
    </div>
  );
}

function ExamsSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-3.5">
      <div className="flex items-end justify-between gap-3">
        <Bar className="h-6 w-28" />
        <Bar className="h-8 w-28 rounded-lg shrink-0" />
      </div>
      <div className="flex items-center gap-1.5 overflow-hidden">
        <Bar className="h-7 w-32 rounded-lg shrink-0" />
        <Bar className="h-7 w-28 rounded-lg shrink-0" />
        <Bar className="h-7 w-24 rounded-lg shrink-0" />
      </div>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <Bar className="h-8 w-72 max-w-full rounded-lg" />
        <Bar className="h-8 w-full max-w-xs rounded-lg" />
      </div>
      <div className="space-y-2.5">
        <ExamCard />
        <ExamCard />
        <ExamCard />
      </div>
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3.5 border-b border-stone-100">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Bar className="h-3.5 w-20" />
              <Bar className="h-5 w-16 rounded" />
            </div>
            <Bar className="h-6 w-64 max-w-full" />
            <Bar className="h-3 w-44" />
          </div>
          <div className="rounded-lg bg-stone-50 border border-stone-200 px-3.5 py-2 shrink-0 space-y-1.5">
            <Bar className="h-3 w-16" />
            <Bar className="h-7 w-24" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5 space-y-1.5">
              <Bar className="h-3 w-16" />
              <Bar className="h-5 w-12" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <Bar key={i} className="h-9 rounded-lg" />
          ))}
        </div>
      </section>
      <section className="space-y-2.5">
        <SectionHeader />
        <DividedRows rows={3} />
      </section>
    </div>
  );
}

export function LeaderboardBodySkeleton() {
  return (
    <>
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="exam-surface rounded-xl p-3.5 space-y-2">
            <Bar className="h-3.5 w-20" />
            <Bar className="h-4 w-3/4" />
            <Bar className="h-3 w-1/2" />
            <div className="flex items-end justify-between pt-2 border-t border-stone-200/70">
              <div className="space-y-1.5">
                <Bar className="h-3 w-10" />
                <Bar className="h-5 w-16" />
              </div>
              <Bar className="h-3.5 w-12" />
            </div>
          </div>
        ))}
      </section>
      <section className="exam-surface rounded-xl overflow-hidden">
        <div className="border-b border-stone-200 bg-stone-50 px-3 py-2 flex items-center gap-3">
          <Bar className="h-3 w-10" />
          <Bar className="h-3 w-16" />
          <Bar className="h-3 w-12 ml-auto" />
          <Bar className="h-3 w-12 hidden sm:block" />
        </div>
        <div className="divide-y divide-stone-100">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="px-3 py-2.5 flex items-center gap-3">
              <Bar className="h-6 w-6 rounded-full shrink-0" />
              <div className="flex-1 space-y-1.5">
                <Bar className="h-3.5 w-2/5" />
                <Bar className="h-3 w-1/4" />
              </div>
              <Bar className="h-4 w-12 shrink-0" />
              <Bar className="h-3.5 w-12 shrink-0 hidden sm:block" />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function LeaderboardSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <Bar className="h-6 w-48" />
        <Bar className="h-8 w-full sm:w-56 rounded-lg shrink-0" />
      </div>
      <LeaderboardBodySkeleton />
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-3">
      <Bar className="h-6 w-40" />
      <section className="exam-surface rounded-xl p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <Bar className="w-12 h-12 rounded-full shrink-0" />
          <div className="space-y-2">
            <Bar className="h-3.5 w-32" />
            <Bar className="h-4 w-44" />
            <Bar className="h-3 w-24" />
          </div>
        </div>
      </section>
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="exam-surface rounded-xl p-3.5 space-y-2">
            <Bar className="h-3.5 w-20" />
            <Bar className="h-6 w-12" />
          </div>
        ))}
      </section>
      <section className="exam-surface rounded-xl overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Bar className="h-3.5 w-44" />
            <Bar className="h-3 w-56 max-w-full" />
          </div>
          <Bar className="h-8 w-28 rounded-lg shrink-0" />
        </div>
      </section>
      <section className="space-y-2">
        <Bar className="h-3.5 w-40 ml-0.5" />
        <div className="exam-surface rounded-xl p-4 space-y-3">
          <Bar className="h-24 rounded-xl" />
          <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bar className="w-7 h-7 rounded-md shrink-0" />
              <div className="space-y-1.5">
                <Bar className="h-3 w-12" />
                <Bar className="h-3.5 w-44" />
              </div>
            </div>
            <Bar className="w-7 h-7 rounded-md shrink-0" />
          </div>
          <Bar className="h-3.5 w-52" />
        </div>
      </section>
    </div>
  );
}

function TopBarSkeleton({ wide = false }: { wide?: boolean }) {
  return (
    <div className={`${wide ? 'max-w-5xl' : 'max-w-3xl'} mx-auto px-3 sm:px-5 h-11 flex items-center justify-between gap-2`}>
      <Bar className="h-8 w-24 rounded-lg" />
      <Bar className="h-8 w-32 rounded-full" />
    </div>
  );
}

function ExamDetailsSkeleton() {
  return (
    <div aria-hidden="true">
      <TopBarSkeleton />
      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 sm:pt-5 space-y-3.5">
        <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-1.5">
            <Bar className="h-5 w-20 rounded" />
            <Bar className="h-5 w-16 rounded" />
          </div>
          <Bar className="h-7 w-3/4" />
          <div className="space-y-1.5">
            <Bar className="h-3.5 w-full" />
            <Bar className="h-3.5 w-2/3" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5 space-y-1.5">
                <Bar className="h-3 w-14" />
                <Bar className="h-4 w-10" />
              </div>
            ))}
          </div>
        </section>
        <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-3">
          <Bar className="h-4 w-40" />
          <Bar className="h-9 rounded-lg" />
          <Bar className="h-9 rounded-lg" />
          <Bar className="h-10 rounded-lg" />
        </section>
      </main>
    </div>
  );
}

function LiveExamSkeleton() {
  return (
    <div aria-hidden="true">
      <TopBarSkeleton wide />
      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-5 py-3.5">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px] gap-3.5 items-start">
          <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <Bar className="h-4 w-28" />
              <Bar className="h-4 w-16" />
            </div>
            <div className="space-y-2">
              <Bar className="h-4 w-full" />
              <Bar className="h-4 w-5/6" />
              <Bar className="h-4 w-2/3" />
            </div>
            <div className="space-y-2.5 pt-1">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="rounded-xl border border-stone-200 p-3.5 flex items-center gap-3">
                  <Bar className="w-7 h-7 rounded-full shrink-0" />
                  <Bar className="h-4 w-1/2" />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Bar className="h-9 w-28 rounded-lg" />
              <Bar className="h-9 w-28 rounded-lg" />
            </div>
          </section>
          <aside className="hidden lg:block exam-surface rounded-xl p-3.5 space-y-3">
            <Bar className="h-4 w-24" />
            <div className="grid grid-cols-5 gap-1.5">
              {Array.from({ length: 20 }).map((_, i) => (
                <Bar key={i} className="h-8 rounded-lg" />
              ))}
            </div>
            <Bar className="h-9 rounded-lg" />
          </aside>
        </div>
      </main>
    </div>
  );
}

function ReviewSkeleton() {
  return (
    <div aria-hidden="true">
      <TopBarSkeleton />
      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 space-y-3.5">
        <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-3.5">
          <Bar className="h-6 w-2/3" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2.5 space-y-1.5">
                <Bar className="h-3 w-14" />
                <Bar className="h-5 w-12" />
              </div>
            ))}
          </div>
        </section>
        {[0, 1].map((i) => (
          <section key={i} className="exam-surface rounded-xl p-4 space-y-3">
            <Bar className="h-4 w-32" />
            <div className="space-y-2">
              <Bar className="h-4 w-full" />
              <Bar className="h-4 w-3/4" />
            </div>
            <div className="space-y-2">
              {[0, 1, 2, 3].map((j) => (
                <div key={j} className="rounded-lg border border-stone-200 px-3 py-2.5 flex items-center gap-2.5">
                  <Bar className="w-6 h-6 rounded-full shrink-0" />
                  <Bar className="h-3.5 w-2/5" />
                </div>
              ))}
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}

export function TabSkeleton({ variant = 'home' }: { variant?: SkeletonVariant }) {
  switch (variant) {
    case 'exams':
      return <ExamsSkeleton />;
    case 'results':
      return <ResultsSkeleton />;
    case 'leaderboard':
      return <LeaderboardSkeleton />;
    case 'profile':
      return <ProfileSkeleton />;
    case 'exam-details':
      return <ExamDetailsSkeleton />;
    case 'live-exam':
      return <LiveExamSkeleton />;
    case 'exam-review':
    case 'answers':
      return <ReviewSkeleton />;
    case 'home':
    default:
      return <HomeSkeleton />;
  }
}
