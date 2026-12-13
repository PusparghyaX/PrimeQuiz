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

function Bone({ className }: { className: string }) {
  return <div aria-hidden="true" className={`skeleton-bar ${className}`} />;
}

/** Matches HomeScreen.tsx 1:1 */
function HomeSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      {/* Compact Hero & Direct Code Card */}
      <section className="exam-surface rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-lg">
            <Bone className="h-3 w-28 rounded" />
            <Bone className="h-6 w-48 rounded-md" />
          </div>

          <div className="w-full lg:w-72 shrink-0 space-y-1.5">
            <Bone className="h-3 w-36 rounded" />
            <div className="flex items-center gap-1.5">
              <Bone className="h-8 flex-1 rounded-lg" />
              <Bone className="h-8 w-14 rounded-lg shrink-0" />
            </div>
          </div>
        </div>

        {/* Compact Summary Strip (3 stats) */}
        <div className="grid grid-cols-3 gap-2 mt-4 pt-3.5 border-t border-stone-100">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <Bone className="w-7 h-7 rounded-lg hidden sm:block shrink-0" />
              <div className="space-y-1.5">
                <Bone className="h-2.5 w-16 rounded" />
                <Bone className="h-4 w-8 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Active & Upcoming Exams (2-col vertical cards) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <Bone className="h-4 w-36 rounded" />
          <Bone className="h-3.5 w-16 rounded" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div
              key={idx}
              className="exam-surface rounded-xl p-3.5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Bone className="h-3 w-20 rounded" />
                  <Bone className="h-3 w-16 rounded" />
                </div>
                <Bone className="h-4 w-3/4 rounded" />
                <Bone className="h-3 w-11/12 rounded" />
                <Bone className="h-3 w-44 rounded" />
              </div>
              <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
                <Bone className="h-3.5 w-20 rounded" />
                <Bone className="h-7 w-24 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Enrolled Batches */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <Bone className="h-4 w-28 rounded" />
          <Bone className="h-3.5 w-20 rounded" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div key={idx} className="exam-surface rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1.5 flex-1 min-w-0">
                  <Bone className="h-4 w-36 rounded" />
                  <Bone className="h-3 w-28 rounded" />
                </div>
                <Bone className="h-5 w-16 rounded-md shrink-0" />
              </div>
              <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
                <Bone className="h-3 w-36 rounded" />
                <Bone className="h-3.5 w-12 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Recent Submissions */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <Bone className="h-4 w-36 rounded" />
          <Bone className="h-3.5 w-20 rounded" />
        </div>
        <div className="exam-surface rounded-xl divide-y divide-stone-100">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Bone className="h-3.5 w-48 max-w-[70%] rounded" />
                <Bone className="h-3 w-36 max-w-[55%] rounded" />
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <div className="space-y-1 text-right">
                  <Bone className="h-3.5 w-12 ml-auto rounded" />
                  <Bone className="h-2.5 w-8 ml-auto rounded" />
                </div>
                <Bone className="h-4 w-4 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Matches ExamsScreen.tsx 1:1 */
function ExamsSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="space-y-1.5">
          <Bone className="h-5 w-24 rounded-md" />
          <Bone className="h-3 w-64 max-w-[75vw] rounded" />
        </div>
        <Bone className="h-8 w-24 rounded-lg shrink-0" />
      </div>

      {/* Horizontal Batch Chips */}
      <div className="flex items-center gap-1.5 overflow-hidden">
        <Bone className="h-7 w-24 rounded-lg shrink-0" />
        <Bone className="h-7 w-28 rounded-lg shrink-0" />
        <Bone className="h-7 w-28 rounded-lg shrink-0" />
      </div>

      {/* Search & Status Tabs */}
      <div className="flex flex-col sm:flex-row gap-2">
        <Bone className="h-9 flex-1 rounded-lg" />
        <div className="flex items-center gap-1 bg-stone-100 p-0.5 rounded-lg border border-stone-200 shrink-0">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Bone key={idx} className="h-7 w-16 rounded-md" />
          ))}
        </div>
      </div>

      {/* Exam Cards (4-line left metadata + 2 right buttons: Copy + Open) */}
      <div className="space-y-2.5">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="exam-surface rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <Bone className="h-3 w-44 rounded" />
              <Bone className="h-4 w-3/5 rounded" />
              <Bone className="h-3 w-3/4 rounded" />
              <Bone className="h-3 w-52 rounded" />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Bone className="h-8 w-16 rounded-lg" />
              <Bone className="h-8 w-24 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches ResultsScreen.tsx 1:1 */
function ResultsSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div className="space-y-1.5">
          <Bone className="h-5 w-28 rounded-md" />
          <Bone className="h-3 w-64 max-w-[75vw] rounded" />
        </div>
        <Bone className="h-8 w-full sm:w-52 rounded-lg" />
      </div>

      {/* Primary Scorecard */}
      <section className="exam-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1.5 flex-1 min-w-0">
            <Bone className="h-3 w-40 rounded" />
            <Bone className="h-5 w-60 max-w-full rounded-md" />
            <Bone className="h-3 w-48 rounded" />
          </div>
          <Bone className="h-8 w-24 rounded-lg shrink-0" />
        </div>

        {/* 4-column stat strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-stone-100 bg-stone-50/80 p-3 space-y-2"
            >
              <Bone className="h-2.5 w-16 rounded" />
              <Bone className="h-5 w-14 rounded-md" />
              <Bone className="h-2.5 w-20 rounded" />
            </div>
          ))}
        </div>

        {/* Accuracy bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Bone className="h-3 w-28 rounded" />
            <Bone className="h-3 w-12 rounded" />
          </div>
          <Bone className="h-2 w-full rounded-full" />
        </div>

        {/* 3 Bottom Action Buttons */}
        <div className="pt-2 border-t border-stone-100 flex flex-wrap items-center gap-2">
          <Bone className="h-8 w-36 rounded-lg" />
          <Bone className="h-8 w-28 rounded-lg" />
          <Bone className="h-8 w-24 rounded-lg" />
        </div>
      </section>

      {/* All Completed Attempts */}
      <section className="space-y-2">
        <Bone className="h-3.5 w-40 rounded" />
        <div className="exam-surface rounded-xl divide-y divide-stone-100">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Bone className="h-3.5 w-48 max-w-[65%] rounded" />
                <Bone className="h-3 w-36 max-w-[50%] rounded" />
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <div className="space-y-1 text-right">
                  <Bone className="h-3.5 w-12 ml-auto rounded" />
                  <Bone className="h-2.5 w-14 ml-auto rounded" />
                </div>
                <Bone className="h-4 w-4 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Matches LeaderboardScreen.tsx body (3 podium cards + 5-column standings table) */
export function LeaderboardBodySkeleton() {
  return (
    <>
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div key={idx} className="exam-surface rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <Bone className="h-4 w-16 rounded" />
              <Bone className="h-3.5 w-12 rounded" />
            </div>
            <Bone className="h-4 w-3/4 rounded" />
            <div className="flex items-end justify-between pt-0.5">
              <Bone className="h-5 w-14 rounded-md" />
              <div className="space-y-1 text-right">
                <Bone className="h-3 w-10 ml-auto rounded" />
                <Bone className="h-2.5 w-12 ml-auto rounded" />
              </div>
            </div>
          </div>
        ))}
      </section>

      <section className="exam-surface rounded-xl overflow-hidden">
        <div className="px-3.5 py-2.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Bone className="h-3 w-10 rounded" />
            <Bone className="h-3 w-20 rounded" />
          </div>
          <div className="flex items-center gap-5">
            <Bone className="h-3 w-12 rounded" />
            <Bone className="h-3 w-14 rounded hidden sm:block" />
            <Bone className="h-3 w-10 rounded" />
          </div>
        </div>
        <div className="divide-y divide-stone-100">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Bone className="h-4 w-7 rounded shrink-0" />
                <div className="space-y-1 min-w-0 flex-1">
                  <Bone className="h-3.5 w-36 max-w-[70%] rounded" />
                  <Bone className="h-2.5 w-20 rounded" />
                </div>
              </div>
              <div className="flex items-center gap-5 shrink-0">
                <Bone className="h-3.5 w-12 rounded" />
                <Bone className="h-3.5 w-10 rounded hidden sm:block" />
                <Bone className="h-3.5 w-11 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

/** Matches LeaderboardScreen.tsx full page (dual controls + body) */
function LeaderboardSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
        <div className="space-y-1.5">
          <Bone className="h-5 w-36 rounded-md" />
          <Bone className="h-3 w-56 rounded" />
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <Bone className="h-8 w-full sm:w-52 rounded-lg" />
          <div className="flex items-center gap-1.5">
            <Bone className="h-8 flex-1 sm:w-36 rounded-lg" />
            <Bone className="h-8 w-14 rounded-lg shrink-0" />
          </div>
        </div>
      </div>
      <LeaderboardBodySkeleton />
    </div>
  );
}

/** Matches ProfileScreen.tsx 1:1 */
function ProfileSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      <div className="space-y-1.5">
        <Bone className="h-5 w-24 rounded-md" />
        <Bone className="h-3 w-56 rounded" />
      </div>

      {/* Identity Card */}
      <section className="exam-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Bone className="w-11 h-11 rounded-full shrink-0" />
            <div className="space-y-1.5">
              <Bone className="h-4 w-36 rounded" />
              <Bone className="h-3 w-28 rounded" />
            </div>
          </div>
          <Bone className="h-7 w-20 rounded-lg shrink-0" />
        </div>

        <div className="grid grid-cols-3 gap-2.5 pt-1">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-stone-100 bg-stone-50/80 p-3 space-y-1.5"
            >
              <Bone className="h-2.5 w-14 rounded" />
              <Bone className="h-5 w-10 rounded-md" />
            </div>
          ))}
        </div>
      </section>

      {/* About / Storage Card */}
      <section className="exam-surface rounded-xl p-4 space-y-3">
        <Bone className="h-4 w-36 rounded" />
        <Bone className="h-3 w-full rounded" />
        <Bone className="h-3 w-4/5 rounded" />
        <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
          <Bone className="h-3 w-40 rounded" />
          <Bone className="h-8 w-32 rounded-lg" />
        </div>
      </section>
    </div>
  );
}

/** Matches ExamDetailsScreen.tsx 1:1 */
function ExamDetailsSkeleton() {
  return (
    <div className="min-h-dvh bg-[#FAF9F6]">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Bone className="h-7 w-16 rounded-lg" />
            <Bone className="h-5 w-24 rounded-md hidden sm:block" />
          </div>
          <Bone className="h-7 w-22 rounded-lg" />
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 py-4 sm:py-5 space-y-4">
        {/* Exam Overview Card */}
        <section className="exam-surface rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Bone className="h-3.5 w-36 rounded" />
            <Bone className="h-3.5 w-24 rounded" />
          </div>
          <div className="space-y-2">
            <Bone className="h-6 w-3/4 rounded-md" />
            <Bone className="h-3.5 w-full rounded" />
            <Bone className="h-3.5 w-5/6 rounded" />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-stone-100 bg-stone-50/80 p-3 space-y-1.5"
              >
                <Bone className="h-2.5 w-14 rounded" />
                <Bone className="h-5 w-12 rounded-md" />
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 space-y-1.5">
            <Bone className="h-3.5 w-48 rounded" />
            <Bone className="h-3 w-3/4 rounded" />
          </div>
        </section>

        {/* Candidate Entry Form Card */}
        <section className="exam-surface rounded-2xl p-4 sm:p-5 space-y-3.5">
          <Bone className="h-4 w-40 rounded" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Bone className="h-3 w-20 rounded" />
              <Bone className="h-9 w-full rounded-lg" />
            </div>
            <div className="space-y-1.5">
              <Bone className="h-3 w-24 rounded" />
              <Bone className="h-9 w-full rounded-lg" />
            </div>
          </div>
          <Bone className="h-10 w-full rounded-xl" />
        </section>
      </main>
    </div>
  );
}

/** Matches LiveExamScreen.tsx 1:1 */
function LiveExamSkeleton() {
  return (
    <div className="min-h-dvh flex flex-col bg-[#FAF9F6]">
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <Bone className="h-3.5 w-44 max-w-[40vw] rounded" />
            <Bone className="h-2.5 w-24 rounded" />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Bone className="h-7 w-20 rounded-lg" />
            <Bone className="h-7 w-20 rounded-lg hidden md:block" />
            <Bone className="h-7 w-22 rounded-lg hidden md:block" />
            <Bone className="h-7 w-18 rounded-lg" />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-5 py-3.5">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_250px] gap-4 items-start">
          {/* Question Stage */}
          <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-stone-100">
              <Bone className="h-3.5 w-36 rounded" />
              <Bone className="h-3.5 w-14 rounded" />
            </div>
            <div className="space-y-2">
              <Bone className="h-4 w-full rounded" />
              <Bone className="h-4 w-11/12 rounded" />
              <Bone className="h-4 w-2/3 rounded" />
            </div>
            <div className="space-y-2 pt-0.5">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-stone-200 bg-white p-2.5 sm:p-3 flex items-center gap-2.5"
                >
                  <Bone className="w-6 h-6 rounded-md shrink-0" />
                  <Bone className="h-3.5 flex-1 max-w-[78%] rounded" />
                </div>
              ))}
            </div>
            <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Bone className="h-7 w-18 rounded-lg" />
                <Bone className="h-7 w-16 rounded-lg" />
              </div>
              <div className="hidden lg:flex items-center gap-1.5">
                <Bone className="h-8 w-24 rounded-lg" />
                <Bone className="h-8 w-20 rounded-lg" />
              </div>
            </div>
          </section>

          {/* Desktop Palette Sidebar */}
          <aside className="hidden lg:block exam-surface rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <Bone className="h-3.5 w-28 rounded" />
              <Bone className="h-3 w-12 rounded" />
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {Array.from({ length: 15 }).map((_, idx) => (
                <Bone key={idx} className="h-8 rounded-md" />
              ))}
            </div>
            <Bone className="h-8 w-full rounded-lg" />
          </aside>
        </div>
      </main>
    </div>
  );
}

/** Matches ExamReviewScreen.tsx 1:1 */
function ExamReviewSkeleton() {
  return (
    <div className="min-h-dvh bg-[#FAF9F6]">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-2">
          <Bone className="h-7 w-32 rounded-lg" />
          <Bone className="h-7 w-20 rounded-lg" />
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 py-4 sm:py-5">
        <section className="exam-surface rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="space-y-1.5">
            <Bone className="h-3 w-28 rounded" />
            <Bone className="h-5 w-48 rounded-md" />
            <Bone className="h-3 w-56 rounded" />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-stone-100 bg-stone-50/80 p-3 space-y-1.5"
              >
                <Bone className="h-2.5 w-16 rounded" />
                <Bone className="h-5 w-10 rounded-md" />
              </div>
            ))}
          </div>

          <Bone className="h-3 w-full rounded" />

          <div className="rounded-xl border border-stone-200 divide-y divide-stone-100">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="px-3 py-2.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Bone className="w-7 h-7 rounded-md shrink-0" />
                  <Bone className="h-3.5 flex-1 max-w-[70%] rounded" />
                </div>
                <Bone className="h-5 w-20 rounded-md shrink-0" />
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Bone className="h-10 flex-1 rounded-xl" />
            <Bone className="h-10 flex-1 rounded-xl" />
          </div>
        </section>
      </main>
    </div>
  );
}

/** Matches AnswersScreen.tsx 1:1 */
function AnswersSkeleton() {
  return (
    <div className="min-h-dvh bg-[#FAF9F6]">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-2">
          <Bone className="h-7 w-28 rounded-lg" />
          <div className="space-y-1 text-right">
            <Bone className="h-3.5 w-32 ml-auto rounded" />
            <Bone className="h-2.5 w-20 ml-auto rounded" />
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 py-4 sm:py-5 space-y-4">
        {/* Quick Jump Palette & Filter Card */}
        <section className="exam-surface rounded-xl p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Bone className="h-4 w-32 rounded" />
            <Bone className="h-3 w-20 rounded" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Bone key={idx} className="h-7 w-18 rounded-lg" />
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: 12 }).map((_, idx) => (
              <Bone key={idx} className="w-7 h-7 rounded-md" />
            ))}
          </div>
        </section>

        {/* Solution Question Cards */}
        {Array.from({ length: 2 }).map((_, idx) => (
          <section key={idx} className="exam-surface rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100">
              <Bone className="h-3.5 w-32 rounded" />
              <Bone className="h-4 w-16 rounded" />
            </div>
            <div className="space-y-1.5">
              <Bone className="h-4 w-full rounded" />
              <Bone className="h-4 w-4/5 rounded" />
            </div>
            <div className="space-y-1.5">
              {Array.from({ length: 4 }).map((__, optIdx) => (
                <div
                  key={optIdx}
                  className="rounded-lg border border-stone-200 px-3 py-2 flex items-center gap-2.5"
                >
                  <Bone className="w-5 h-5 rounded shrink-0" />
                  <Bone className="h-3.5 flex-1 max-w-[75%] rounded" />
                </div>
              ))}
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}

export function TabSkeleton({ variant }: { variant: SkeletonVariant }) {
  switch (variant) {
    case 'home':
      return <HomeSkeleton />;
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
      return <ExamReviewSkeleton />;
    case 'answers':
      return <AnswersSkeleton />;
  }
}
