export default function Loading() {
  return (
    <div
      className="flex min-h-screen w-full bg-[#F4F7FA] text-[#172B4D]"
      role="status"
      aria-live="polite"
      aria-label="Loading page"
    >
      {/* Subtle top progress shimmer bar */}
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-[#16B8A6]/20">
        <div className="h-full w-1/3 animate-pulse bg-[#16B8A6]" />
      </div>

      {/* Desktop sidebar placeholder */}
      <div className="hidden w-[240px] shrink-0 bg-[#172B4D] md:block" aria-hidden="true" />

      {/* Main skeleton area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="h-[52px] border-b border-slate-200 bg-white px-4" aria-hidden="true" />
        <div className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <div className="h-7 w-48 animate-pulse rounded-md bg-slate-200/80" />
              <div className="h-4 w-72 max-w-full animate-pulse rounded bg-slate-200/60" />
            </div>
            <div className="h-10 w-32 animate-pulse rounded-md bg-slate-200/80" />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white"
              />
            ))}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-10 animate-pulse rounded-md bg-slate-100" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
