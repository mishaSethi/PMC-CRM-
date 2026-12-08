import clsx from "clsx";
import Link from "next/link";
import type { TimelinePoint, TimelineUnit } from "@/modules/calls/analysis";

/**
 * Every day (or hour / month, following the chosen period) with how many calls
 * there were and what happened to them, newest first, with a total row.
 * Counts every call, incoming and outgoing.
 */

const fmt = (n: number) => n.toLocaleString("en-GB");

/** Keys are "YYYY-MM-DDTHH:MI" in the clinic's time zone. */
function label(key: string, unit: TimelineUnit): string {
  const d = new Date(`${key}:00Z`);
  const o = { timeZone: "UTC" } as const;
  if (unit === "hour") return d.toLocaleTimeString("en-GB", { ...o, hour: "2-digit", minute: "2-digit" });
  if (unit === "month") return d.toLocaleDateString("en-GB", { ...o, month: "long", year: "numeric" });
  return d.toLocaleDateString("en-GB", { ...o, weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

const COLUMNS: { key: keyof Omit<TimelinePoint, "key">; label: string; title: string; tone?: string }[] = [
  { key: "calls", label: "Calls", title: "All calls, incoming and outgoing" },
  { key: "incoming", label: "In", title: "Patients calling the clinic" },
  { key: "outgoing", label: "Out", title: "The clinic calling patients" },
  { key: "answered", label: "Answered", title: "Incoming calls the clinic answered, and outgoing calls the patient picked up" },
  { key: "missed", label: "Missed", title: "Incoming calls nobody answered", tone: "text-rose-700" },
  { key: "noPickup", label: "Patient didn't pick up", title: "Outgoing calls the patient did not answer", tone: "text-amber-700" },
  { key: "voicemail", label: "Voicemail", title: "Calls that went to voicemail" },
  { key: "noResult", label: "No result", title: "Calls Xelion recorded no result for" },
  { key: "booked", label: "Booked", title: "Incoming calls followed by a Semble booking for the caller within 7 days" },
];

export function CallsByDay({ points, unit }: { points: TimelinePoint[]; unit: TimelineUnit }) {
  const rows = [...points].reverse();
  const total = Object.fromEntries(COLUMNS.map((c) => [c.key, points.reduce((n, p) => n + p[c.key], 0)])) as Record<(typeof COLUMNS)[number]["key"], number>;
  const unitWord = unit === "hour" ? "Hour" : unit === "month" ? "Month" : "Day";

  if (total.calls === 0) return <p className="py-6 text-center text-sm text-slate-500">No calls in this period.</p>;

  return (
    <div className="-mx-5 -my-5 max-h-[32rem] overflow-auto">
      <table className="min-w-full text-sm">
        <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs text-slate-500">
          <tr>
            <th className="px-3 py-2.5 pl-5 font-medium">{unitWord}</th>
            {COLUMNS.map((c) => (
              <th key={c.key} className="whitespace-nowrap px-3 py-2.5 text-right font-medium last:pr-5" title={c.title}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-700">
          {rows.map((p) => {
            const day = p.key.slice(0, 10);
            const empty = p.calls === 0;
            return (
              <tr key={p.key} className={clsx("hover:bg-slate-50/60", empty && "text-slate-400")}>
                <td className="whitespace-nowrap py-2 pl-5 pr-3">
                  {unit === "day" && !empty ? (
                    <Link href={`/leads?from=${day}&to=${day}`} className="font-medium text-slate-900 hover:text-brand-700" title="Show this day's calls">
                      {label(p.key, unit)}
                    </Link>
                  ) : (
                    <span className={empty ? undefined : "font-medium text-slate-900"}>{label(p.key, unit)}</span>
                  )}
                </td>
                {COLUMNS.map((c) => (
                  <td
                    key={c.key}
                    className={clsx(
                      "px-3 py-2 text-right tabular-nums last:pr-5",
                      c.key === "calls" && !empty && "font-semibold text-slate-900",
                      !empty && p[c.key] > 0 && c.tone,
                    )}
                  >
                    {empty && c.key !== "calls" ? "" : fmt(p[c.key])}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot className="sticky bottom-0 bg-slate-50 font-semibold text-slate-900">
          <tr className="border-t border-slate-200">
            <td className="py-2.5 pl-5 pr-3">Total</td>
            {COLUMNS.map((c) => (
              <td key={c.key} className="px-3 py-2.5 text-right tabular-nums last:pr-5">
                {fmt(total[c.key])}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
