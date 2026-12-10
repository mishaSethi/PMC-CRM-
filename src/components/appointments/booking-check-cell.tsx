import clsx from "clsx";
import Link from "next/link";
import { HoverCard } from "@/components/ui/hover-card";
import type { AppointmentComparison, FieldRow } from "@/modules/appointments/compare";
import type { CallComparison } from "@/modules/appointments/service";
import { OverallBadge } from "./booking-comparison";

/**
 * All Calls list: the "Call vs Semble" cell. A badge per appointment discussed
 * (matches / different / please check / not found) with the date and time said
 * on the call next to the one in Semble. Hover for the detail-by-detail
 * comparison; click to open the call at its full booking check.
 */

const SHOWN = 2;

function when(c: AppointmentComparison, side: "said" | "semble"): string | null {
  const pick = (key: FieldRow["key"]) => c.fields.find((f) => f.key === key)?.[side] ?? null;
  const parts = [pick("date"), pick("time")].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function Line({ label, value, bad }: { label: string; value: string | null; bad?: boolean }) {
  return (
    <span className="block whitespace-nowrap text-xs">
      <span className="text-slate-500">{label}: </span>
      {value ? <span className={clsx("tabular-nums", bad ? "font-semibold text-rose-700" : "text-slate-800")}>{value}</span> : <span className="text-slate-400">—</span>}
    </span>
  );
}

function Hover({ c }: { c: AppointmentComparison }) {
  const rows = c.fields.filter((f) => f.said || f.semble);
  return (
    <span className="block space-y-2">
      <OverallBadge overall={c.overall} differences={c.differences} />
      <span className="grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-1">
        <span className="font-semibold text-slate-500" />
        <span className="font-semibold text-slate-500">On the call</span>
        <span className="font-semibold text-slate-500">In Semble</span>
        {rows.map((f) => (
          <span key={f.key} className={clsx("contents", f.verdict === "differs" && "text-rose-700", f.verdict === "check" && "text-amber-800")}>
            <span className="text-slate-500">{f.label}</span>
            <span className={clsx(f.verdict === "differs" && "font-semibold")}>{f.said ?? "—"}</span>
            <span className={clsx(f.verdict === "differs" && "font-semibold")}>{f.semble ?? "—"}</span>
          </span>
        ))}
      </span>
      {c.said.quote && <span className="block italic text-slate-500">“{c.said.quote}”</span>}
      <span className="block text-slate-400">Click to open the full comparison.</span>
    </span>
  );
}

export function BookingCheckCell({ result, href }: { result: CallComparison | undefined; href: string }) {
  if (!result) return <span className="text-slate-400">—</span>;
  if (result.checkStatus === "failed")
    return (
      <Link href={`${href}#booking-check`} scroll={false} className="text-xs text-amber-700 hover:underline" title={result.lastError ?? undefined}>
        Check failed – open call
      </Link>
    );
  if (!result.comparisons.length) return <span className="text-xs text-slate-400">No appointment discussed</span>;
  const extra = result.comparisons.length - SHOWN;
  return (
    <div className="space-y-2">
      {result.comparisons.slice(0, SHOWN).map((c, i) => {
        const dateOrTimeDiffers = c.fields.some((f) => (f.key === "date" || f.key === "time") && f.verdict === "differs");
        return (
          <HoverCard key={i} content={<Hover c={c} />}>
            <Link href={`${href}#booking-check`} scroll={false} className="block space-y-1 rounded-lg hover:opacity-80">
              <OverallBadge overall={c.overall} differences={c.differences} />
              <Line label="Call" value={when(c, "said")} />
              <Line label="Semble" value={c.booking ? when(c, "semble") : null} bad={dateOrTimeDiffers} />
            </Link>
          </HoverCard>
        );
      })}
      {extra > 0 && (
        <Link href={`${href}#booking-check`} scroll={false} className="block text-xs font-medium text-brand-700 hover:underline">
          +{extra} more
        </Link>
      )}
    </div>
  );
}
