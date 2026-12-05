"use client";

import { useState } from "react";
import type { ActivityPoint } from "@/modules/dashboard/service";

/**
 * Incoming calls per day/week/month, stacked by result. Plain HTML columns:
 * one rounded column per period, a soft highlight band on hover, and a compact
 * navy tooltip above the plot. A table view is always available.
 */

const SERIES = [
  { key: "answered", label: "Answered", color: "#2d5de0" },
  { key: "missed", label: "Missed", color: "#f6a06f" },
  { key: "voicemail", label: "Voicemail", color: "#a3adc2" },
] as const;

const fmt = (n: number) => n.toLocaleString("en-GB");

function niceMax(v: number): number {
  if (v <= 0) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow * 2 >= v)! * pow;
  return step * 2;
}

function label(key: string, unit: "day" | "week" | "month", long = false): string {
  const d = new Date(`${key}T12:00:00Z`);
  if (unit === "month") return d.toLocaleDateString("en-GB", { month: long ? "long" : "short", year: long ? "numeric" : "2-digit", timeZone: "UTC" });
  const day = d.toLocaleDateString("en-GB", { ...(long ? { weekday: "short" } : {}), day: "numeric", month: "short", timeZone: "UTC" });
  return unit === "week" ? `w/c ${day}` : day;
}

export function ActivityChart({ data, unit }: { data: ActivityPoint[]; unit: "day" | "week" | "month" }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = data.map((d) => d.answered + d.missed + d.voicemail);
  const max = niceMax(Math.max(0, ...totals));
  const ticks = [0, max / 2, max];
  const labelEvery = data.length > 20 ? 5 : data.length > 10 ? 3 : data.length > 7 ? 2 : 1;
  const active = hover !== null ? data[hover] : null;
  const answerRate = (d: ActivityPoint) => {
    const t = d.answered + d.missed + d.voicemail;
    return t > 0 ? `${Math.round((d.answered / t) * 100)}% answered` : "No calls";
  };

  return (
    <div>
      {/* Legend: names + swatches, never colour alone. */}
      <ul className="mb-4 flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs text-slate-600">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>

      <div className="relative pt-2">
        <div className="relative flex h-56 gap-3">
          {/* Y axis */}
          <div className="relative w-8 shrink-0 text-right text-[11px] tabular-nums text-slate-400">
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 -translate-y-1/2 leading-none" style={{ bottom: `${(t / max) * 100}%` }}>
                {fmt(t)}
              </span>
            ))}
          </div>

          {/* Plot */}
          <div className="relative flex-1" onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <div
                key={t}
                className={t === 0 ? "absolute inset-x-0 border-t border-slate-300" : "absolute inset-x-0 border-t border-dashed border-slate-200"}
                style={{ bottom: `${(t / max) * 100}%` }}
                aria-hidden
              />
            ))}
            <div className="absolute inset-0 flex items-end">
              {data.map((d, i) => {
                const total = totals[i]!;
                const on = hover === i;
                return (
                  <div
                    key={d.key}
                    className={`flex h-full flex-1 cursor-default items-end justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 ${on ? "bg-slate-100" : ""}`}
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    tabIndex={0}
                    aria-label={`${label(d.key, unit, true)}: ${SERIES.map((s) => `${s.label} ${d[s.key]}`).join(", ")}`}
                  >
                    <div
                      className="flex w-[62%] max-w-7 flex-col-reverse overflow-hidden rounded-t-md transition-[height] duration-300"
                      style={{ height: `${(total / max) * 100}%`, minHeight: total > 0 ? 2 : 0 }}
                    >
                      {SERIES.map((s) => {
                        const v = d[s.key];
                        return v > 0 ? <div key={s.key} style={{ flexGrow: v, flexBasis: 0, background: s.color }} /> : null;
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Tooltip: sits above the plot so it never hides the bars. */}
        {active && hover !== null && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-1 w-52 rounded-xl bg-slate-900 px-3.5 dark:bg-[#262f45] dark:ring-1 dark:ring-slate-300 py-3 text-xs text-white shadow-xl shadow-slate-900/20"
            style={{ left: `clamp(2.75rem, calc(2.75rem + (100% - 2.75rem) * ${(hover + 0.5) / data.length} - 6.5rem), calc(100% - 13rem))` }}
            role="status"
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-semibold">{label(active.key, unit, true)}</p>
              <p className="text-[11px] text-slate-400">{answerRate(active)}</p>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2">
              {SERIES.map((s) => (
                <div key={s.key}>
                  <dt className="flex items-center gap-1 text-[11px] text-slate-400">
                    <span className="size-1.5 rounded-full" style={{ background: s.color }} aria-hidden />
                    {s.label}
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">{fmt(active[s.key])}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 border-t border-white/10 pt-2 text-[11px] text-slate-400">
              <span className="font-semibold text-white">{fmt(totals[hover]!)}</span> incoming · {fmt(active.outgoing)} outgoing
            </p>
          </div>
        )}

        {/* X axis */}
        <div className="ml-11 mt-2 flex text-[11px] text-slate-400">
          {data.map((d, i) => (
            <span key={d.key} className={`flex-1 whitespace-nowrap text-center ${hover === i ? "font-medium text-slate-700" : ""}`}>
              {hover === i || (hover === null && i % labelEvery === 0) ? label(d.key, unit) : ""}
            </span>
          ))}
        </div>
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-brand-700">Show as table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1 pr-4 font-medium">Period</th>
                {SERIES.map((s) => (
                  <th key={s.key} className="py-1 pr-4 text-right font-medium">
                    {s.label}
                  </th>
                ))}
                <th className="py-1 pr-4 text-right font-medium">Outgoing</th>
              </tr>
            </thead>
            <tbody className="tabular-nums text-slate-700">
              {data.map((d) => (
                <tr key={d.key} className="border-t border-slate-100">
                  <td className="py-1 pr-4">{label(d.key, unit, true)}</td>
                  {SERIES.map((s) => (
                    <td key={s.key} className="py-1 pr-4 text-right">
                      {fmt(d[s.key])}
                    </td>
                  ))}
                  <td className="py-1 pr-4 text-right">{fmt(d.outgoing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
