export function FormSkeleton({ fields }: { fields: number }) {
  return (
    <div className="space-y-5" aria-hidden>
      {Array.from({ length: fields }, (_, i) => (
        <div key={i}>
          <div className="h-4 w-28 animate-pulse rounded bg-slate-200" />
          <div className="mt-2 h-9 animate-pulse rounded-lg bg-slate-200" />
        </div>
      ))}
      <div className="h-9 animate-pulse rounded-lg bg-brand-100" />
    </div>
  );
}
