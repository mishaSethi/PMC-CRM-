import clsx from "clsx";
import type { ReactNode } from "react";

/**
 * A table that fills its settings card edge to edge. Rows are <tr> elements.
 * `toolbar` (e.g. a search box) sits above the column headings.
 */
export function SettingsTable({
  head,
  children,
  empty,
  toolbar,
}: {
  head: string[];
  children: ReactNode;
  empty?: ReactNode;
  toolbar?: ReactNode;
}) {
  return (
    <div className="-mx-6 -my-5 overflow-x-auto">
      {toolbar && <div className="border-b border-slate-200 px-6 py-4">{toolbar}</div>}
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            {head.map((h, i) => (
              <th key={`${h}-${i}`} scope="col" className={clsx("whitespace-nowrap py-3", i === 0 ? "px-6" : "px-4")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
      {empty && <div className="px-6 py-8 text-center text-sm text-slate-500">{empty}</div>}
    </div>
  );
}

export const cellClass = "px-4 py-3 text-slate-700";
export const firstCellClass = "px-6 py-3";

type Tone = "green" | "slate" | "amber" | "rose" | "brand";

const TONES: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  slate: "bg-slate-50 text-slate-600 ring-slate-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
};

/** Small rounded status label, e.g. Active / Deactivated / Built-in. */
export function Pill({ tone = "slate", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={clsx("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", TONES[tone])}>
      {children}
    </span>
  );
}
