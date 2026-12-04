"use client";

import { useState } from "react";
import type { ActivityPoint } from "@/modules/dashboard/service";

/**
 * Incoming calls per day/week/month, stacked by result. Plain HTML columns:
 * ≤24px wide, 2px surface gap between segments, 4px rounded top, one baseline.
 * Colours are the validated reference categorical slots 1–3; because two of them
 * sit below 3:1 contrast on white, a table view is always available.
 */

const SERIES = [
  { key: "answered", label: "Answered", color: "#2d5de0" },
  { key: "missed", label: "Missed", color: "#f47230" },
  { key: "voicemail", label: "Voicemail", color: "#1d1c2d" },
] as const;

const fmt = (n: number) => n.toLocaleString("en-GB");

function niceMax(v: number): number {
  if (v <= 0) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((s) => (s * pow * 4) >= v)! * pow;
  return step * 4;
}

function label(key: string, unit: "day" | "week" | "month"): string {
  const d = new Date(`${key}T12:00:00Z`);
  if (unit === "month") return d.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
  if (unit === "week") return `w/c ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function ActivityChart({ data, unit }: { data: ActivityPoint[]; unit: "day" | "week" | "month" }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = data.map((d) => d.answered + d.missed + d.voicemail);
  const max = niceMax(Math.max(0, ...totals));
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const labelEvery = data.length > 14 ? 5 : data.length > 8 ? 2 : 1;
  const active = hover !== null ? data[hover] : null;

  return (
    <div>
      {/* Legend: identity never by colour alone (names + swatches). */}
      <ul className="mb-6 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>

      <div className="relative flex h-60 gap-2">
        {/* Y axis */}
        <div className="relative w-10 shrink-0 text-right text-[11px] tabular-nums text-slate-500">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ bottom: `${(t / max) * 100}%` }}>
              {fmt(t)}
            </span>
          ))}
        </div>
        {/* Plot */}
        <div className="relative flex-1" onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-slate-200" style={{ bottom: `${(t / max) * 100}%` }} aria-hidden />
          ))}
          <div className="absolute inset-0 flex items-end">
            {data.map((d, i) => {
              const total = totals[i]!;
              return (
                <div
                  key={d.key}
                  className="flex h-full flex-1 cursor-default items-end justify-center outline-none focus-visible:bg-slate-100"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  tabIndex={0}
                  aria-label={`${label(d.key, unit)}: ${SERIES.map((s) => `${s.label} ${d[s.key]}`).join(", ")}`}
                >
                  <div
                    className="flex w-full max-w-6 flex-col-reverse gap-[2px] px-[1px]"
                    style={{ height: `${(total / max) * 100}%`, opacity: hover === null || hover === i ? 1 : 0.55 }}
                  >
                    {SERIES.map((s, si) => {
                      const v = d[s.key];
                      if (v === 0) return null;
                      const isTop = SERIES.slice(si + 1).every((o) => d[o.key] === 0);
                      return (
                        <div
                          key={s.key}
                          style={{ flexGrow: v, flexBasis: 0, background: s.color, minHeight: 1 }}
                          className={isTop ? "rounded-t" : undefined}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {active && hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 w-44 rounded-lg bg-white p-3 text-xs shadow-lg ring-1 ring-slate-200"
              style={{ left: `clamp(0px, calc(${((hover + 0.5) / data.length) * 100}% - 5.5rem), calc(100% - 11rem))` }}
              role="status"
            >
              <p className="font-semibold text-slate-900">{label(active.key, unit)}</p>
              <dl className="mt-1.5 space-y-1">
                {SERIES.map((s) => (
                  <div key={s.key} className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-1.5 text-slate-600">
                      <span className="size-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                      {s.label}
                    </dt>
                    <dd className="tabular-nums text-slate-900">{fmt(active[s.key])}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-3 border-t border-slate-100 pt-1">
                  <dt className="text-slate-600">Incoming total</dt>
                  <dd className="tabular-nums font-semibold text-slate-900">{fmt(totals[hover]!)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-600">Outgoing</dt>
                  <dd className="tabular-nums text-slate-900">{fmt(active.outgoing)}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* X axis */}
      <div className="ml-12 mt-2 flex text-[11px] text-slate-500">
        {data.map((d, i) => (
          <span key={d.key} className="flex-1 text-center">
            {i % labelEvery === 0 ? label(d.key, unit) : ""}
          </span>
        ))}
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-brand-700">Show as table</summary>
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
                  <td className="py-1 pr-4">{label(d.key, unit)}</td>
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
