"use client";

import { useState } from "react";

/**
 * Incoming calls by result as a donut. Each call is in exactly one slice.
 * Colours: orange (Booked, as in the line chart), violet, aqua, yellow and a
 * neutral grey for "Other"; every neighbouring pair, including last→first, was
 * checked for colour-blind separation. Several slices sit below 3:1 contrast on
 * white, so the legend always shows each name with its count and share.
 */

export type DonutSlice = { key: string; label: string; value: number; color: string };

const SIZE = 200;
const STROKE = 34;
const GROW = 6; // extra stroke on the highlighted slice
const PAD = GROW / 2 + 1; // room so the highlighted slice is not clipped
const R = (SIZE - STROKE) / 2 - PAD;
const C = 2 * Math.PI * R;
const GAP = 2; // px of surface between slices

const fmt = (n: number) => n.toLocaleString("en-GB");
const pct = (v: number, total: number) => (total > 0 ? `${((v / total) * 100).toFixed(1)}%` : "0%");

export function CallsOutcomeDonut({ slices, totalLabel, caption }: { slices: DonutSlice[]; totalLabel: string; caption?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((a, s) => a + s.value, 0);
  const active = shown.find((s) => s.key === hover);

  if (total === 0) return <p className="py-10 text-center text-sm text-slate-500">No incoming calls in this period.</p>;

  const lengths = shown.map((s) => (s.value / total) * C);
  const arcs = shown.map((s, i) => ({
    ...s,
    dash: Math.max(0, lengths[i]! - (shown.length > 1 ? GAP : 0)),
    offset: lengths.slice(0, i).reduce((a, b) => a + b, 0),
  }));

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="-rotate-90" aria-hidden>
          {arcs.map((a) => (
            <circle
              key={a.key}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              fill="none"
              stroke={a.color}
              strokeWidth={hover === a.key ? STROKE + GROW : STROKE}
              strokeDasharray={`${a.dash} ${C - a.dash}`}
              strokeDashoffset={-a.offset}
              opacity={hover === null || hover === a.key ? 1 : 0.45}
              className="cursor-pointer transition-[opacity,stroke-width] duration-150"
              onMouseEnter={() => setHover(a.key)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center" role="status">
          <span className="text-2xl font-semibold tabular-nums text-slate-900">{fmt(active ? active.value : total)}</span>
          <span className="max-w-28 text-xs text-slate-500">{active ? `${active.label} · ${pct(active.value, total)}` : totalLabel}</span>
        </div>
      </div>

      {/* Legend: name, count and share – identity never by colour alone. */}
      <div className="w-full min-w-0">
      <ul className="space-y-1 text-sm">
        {slices.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none"
              onMouseEnter={() => setHover(s.value > 0 ? s.key : null)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(s.value > 0 ? s.key : null)}
              onBlur={() => setHover(null)}
            >
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: s.color }} aria-hidden />
              <span className="min-w-0 flex-1 text-slate-700">{s.label}</span>
              <span className="tabular-nums text-slate-900">{fmt(s.value)}</span>
              <span className="w-12 text-right text-xs tabular-nums text-slate-500">{pct(s.value, total)}</span>
            </button>
          </li>
        ))}
      </ul>
      {caption && <p className="mt-2 px-2 text-xs text-slate-500">{caption}</p>}
      </div>
    </div>
  );
}
