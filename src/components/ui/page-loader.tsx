/** Brand-coloured spinning ring. */
export function Spinner({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={`animate-spin ${className}`} aria-hidden>
      <circle cx="20" cy="20" r="16" fill="none" strokeWidth="4" className="stroke-slate-200" />
      <path d="M20 4 a16 16 0 0 1 16 16" fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-brand-600" />
    </svg>
  );
}

/** Loading state for a page's content: a spinner centred in the content area. */
export function PageLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-slate-500">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}
