"use client";

import { useState } from "react";
import type { TimelinePoint, TimelineUnit } from "@/modules/calls/analysis";

/**
 * Calls over time as lines: all calls, calls followed by a booking, missed calls.
 *
 * Colours: categorical slots blue, orange, aqua – validated as a set for every
 * pair (lines cross, so any two can meet). Orange and aqua sit below 3:1
 * contrast on white, so every line is also labelled at its end and the same
 * figures are available as a table.
 */

const SERIES = [
  { key: "calls", label: "All calls", color: "#2d5de0" },
  { key: "booked", label: "Booked", color: "#f47230" },
  { key: "missed", label: "Missed", color: "#00b894" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];

const W = 1000;
const H = 260;
const LABEL_GAP = 16; // px between de-collided end labels

const fmt = (n: number) => n.toLocaleString("en-GB");

/** Top of the y axis: four even steps, a little above the highest value. */
function niceMax(v: number): number {
  if (v <= 0) return 4;
  const raw = (v * 1.05) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * pow >= raw)! * pow;
  return Math.max(4, Math.ceil(step) * 4);
}

/** Keys are "YYYY-MM-DDTHH:MI" in the clinic's time zone. */
function bucketLabel(key: string, unit: TimelineUnit, long = false): string {
  const d = new Date(`${key}:00Z`);
  const o = { timeZone: "UTC" } as const;
  if (unit === "hour") return d.toLocaleTimeString("en-GB", { ...o, hour: "2-digit", minute: "2-digit" });
  if (unit === "month") return d.toLocaleDateString("en-GB", { ...o, month: long ? "long" : "short", year: long ? "numeric" : "2-digit" });
  return d.toLocaleDateString("en-GB", { ...o, ...(long ? { weekday: "short" } : {}), day: "numeric", month: "short" });
}

/** Spreads end labels apart so they never overlap, keeping them as close to their line as possible. */
function placeLabels(ys: { key: SeriesKey; y: number }[], height: number) {
  const sorted = [...ys].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i++) sorted[i]!.y = Math.max(sorted[i]!.y, sorted[i - 1]!.y + LABEL_GAP);
  const overflow = sorted.at(-1)!.y - height;
  if (overflow > 0) for (const s of sorted) s.y -= overflow;
  for (let i = sorted.length - 2; i >= 0; i--) sorted[i]!.y = Math.min(sorted[i]!.y, sorted[i + 1]!.y - LABEL_GAP);
  return new Map(sorted.map((s) => [s.key, s.y]));
}

export function CallsTimelineChart({ points, unit }: { points: TimelinePoint[]; unit: TimelineUnit }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  const max = niceMax(Math.max(0, ...points.flatMap((p) => SERIES.map((s) => p[s.key]))));
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => H - (v / max) * H;
  const xPct = (i: number) => (x(i) / W) * 100;

  const last = points.at(-1);
  const endLabels = last ? placeLabels(SERIES.map((s) => ({ key: s.key, y: y(last[s.key]) })), H) : new Map<SeriesKey, number>();
  const xTickEvery = Math.max(1, Math.ceil(n / 7));
  const active = hover !== null ? points[hover] : undefined;

  const pickIndex = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    setHover(n <= 1 ? 0 : Math.round(t * (n - 1)));
  };

  if (n === 0) {
    return <p className="py-10 text-center text-sm text-slate-500">No calls in this period.</p>;
  }

  return (
    <div>
      {/* Legend: names plus line swatches, so identity never relies on colour alone. */}
      <ul className="mb-5 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden>
              <line x1="1" y1="3" x2="17" y2="3" stroke={s.color} strokeWidth="2" strokeLinecap="round" />
            </svg>
            {s.label}
          </li>
        ))}
      </ul>

      <div className="flex gap-2">
        {/* Y axis */}
        <div className="relative w-10 shrink-0 text-right text-[11px] tabular-nums text-slate-500" style={{ height: H }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: y(t) }}>
              {fmt(t)}
            </span>
          ))}
        </div>

        {/* Plot */}
        <div
          className="relative min-w-0 flex-1 cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
          style={{ height: H }}
          tabIndex={0}
          role="img"
          aria-label={`Calls per ${unit}: line chart. Use the left and right arrow keys to read each ${unit}, or open "Show as table".`}
          onMouseMove={(e) => pickIndex(e.clientX, e.currentTarget)}
          onMouseLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
            else if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n) - 1));
            else if (e.key === "Escape") setHover(null);
            else return;
            e.preventDefault();
          }}
        >
          {/* Recessive grid */}
          {ticks.map((t) => (
            <div key={t} className={t === 0 ? "absolute inset-x-0 border-t border-slate-300" : "absolute inset-x-0 border-t border-slate-100"} style={{ top: y(t) }} aria-hidden />
          ))}

          <svg className="absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
            {SERIES.map((s) => (
              <polyline
                key={s.key}
                points={points.map((p, i) => `${x(i)},${y(p[s.key])}`).join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>

          {/* Single bucket: a line needs two points, so show the dots. */}
          {n === 1 &&
            SERIES.map((s) => (
              <span
                key={s.key}
                className="pointer-events-none absolute size-2 -translate-1/2 rounded-full ring-2 ring-white"
                style={{ left: `${xPct(0)}%`, top: y(points[0]![s.key]), background: s.color }}
                aria-hidden
              />
            ))}

          {/* Crosshair, markers and tooltip */}
          {active && hover !== null && (
            <>
              <div className="pointer-events-none absolute inset-y-0 border-l border-slate-300" style={{ left: `${xPct(hover)}%` }} aria-hidden />
              {SERIES.map((s) => (
                <span
                  key={s.key}
                  className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full ring-2 ring-white"
                  style={{ left: `${xPct(hover)}%`, top: y(active[s.key]), background: s.color }}
                  aria-hidden
                />
              ))}
              <div
                className="pointer-events-none absolute top-1 z-10 w-48 rounded-lg bg-white p-3 text-xs shadow-lg ring-1 ring-slate-200"
                style={
                  xPct(hover) > 60
                    ? { right: `calc(${100 - xPct(hover)}% + 12px)` }
                    : { left: `calc(${xPct(hover)}% + 12px)` }
                }
                role="status"
              >
                <p className="font-semibold text-slate-900">{bucketLabel(active.key, unit, true)}</p>
                <dl className="mt-1.5 space-y-1">
                  {SERIES.map((s) => (
                    <div key={s.key} className="flex items-center justify-between gap-3">
                      <dt className="flex items-center gap-1.5 text-slate-600">
                        <svg width="12" height="6" aria-hidden>
                          <line x1="1" y1="3" x2="11" y2="3" stroke={s.color} strokeWidth="2" />
                        </svg>
                        {s.label}
                      </dt>
                      <dd className="tabular-nums text-slate-900">{fmt(active[s.key])}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </>
          )}
        </div>

        {/* Direct labels at the end of each line (text in text colours, swatch carries identity). */}
        <div className="relative hidden w-24 shrink-0 sm:block" style={{ height: H }} aria-hidden>
          {last &&
            SERIES.map((s) => (
              <span
                key={s.key}
                className="absolute left-1 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap text-[11px] text-slate-600"
                style={{ top: endLabels.get(s.key) }}
              >
                <span className="h-0.5 w-2 rounded-full" style={{ background: s.color }} />
                {s.label} <span className="font-medium tabular-nums text-slate-900">{fmt(last[s.key])}</span>
              </span>
            ))}
        </div>
      </div>

      {/* X axis */}
      <div className="relative ml-12 mt-2 h-4 text-[11px] text-slate-500 sm:mr-26">
        {points.map((p, i) =>
          i % xTickEvery === 0 || (i === n - 1 && n > 1 && (n - 1) % xTickEvery >= xTickEvery / 2) ? (
            <span key={p.key} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${xPct(i)}%` }}>
              {bucketLabel(p.key, unit)}
            </span>
          ) : null,
        )}
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-brand-700">Show as table</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="min-w-full text-xs">
            <thead className="sticky top-0 bg-white text-left text-slate-500">
              <tr>
                <th className="py-1 pr-4 font-medium">{unit === "hour" ? "Hour" : unit === "month" ? "Month" : "Day"}</th>
                {SERIES.map((s) => (
                  <th key={s.key} className="py-1 pr-4 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums text-slate-700">
              {points.map((p) => (
                <tr key={p.key} className="border-t border-slate-100">
                  <td className="py-1 pr-4">{bucketLabel(p.key, unit, true)}</td>
                  {SERIES.map((s) => (
                    <td key={s.key} className="py-1 pr-4 text-right">
                      {fmt(p[s.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
