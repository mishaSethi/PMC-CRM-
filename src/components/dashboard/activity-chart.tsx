"use client";

import { useState } from "react";
import type { ActivityPoint } from "@/modules/dashboard/service";

/**
 * Incoming calls per day/week/month as simple single-colour bars, with a faint
 * dashed line at the average. The current (unfinished) period is a lighter bar.
 * Hovering a bar shows the answered / missed / voicemail breakdown; a table
 * view is always available.
 *
 * The bar colour comes from --chart-incoming (globals.css), which has its own
 * validated value in dark mode.
 */

const fmt = (n: number) => n.toLocaleString("en-GB");
const H = 240; // plot height in px

/** Top of the y axis: two round steps that just clear the highest value. */
function niceMax(v: number): number {
  if (v <= 2) return 2;
  const pow = 10 ** Math.floor(Math.log10(v / 2));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * pow * 2 >= v)! * pow;
  return step * 2;
}

function label(key: string, unit: "day" | "week" | "month", long = false): string {
  const d = new Date(`${key}T12:00:00Z`);
  if (unit === "month") return d.toLocaleDateString("en-GB", { month: long ? "long" : "short", year: long ? "numeric" : "2-digit", timeZone: "UTC" });
  const day = d.toLocaleDateString("en-GB", { ...(long ? { weekday: "short" } : {}), day: "numeric", month: "short", timeZone: "UTC" });
  return unit === "week" ? `w/c ${day}` : day;
}

const CURRENT = { day: "Today", week: "This week", month: "This month" } as const;

export function ActivityChart({ data, unit, endsNow = true }: { data: ActivityPoint[]; unit: "day" | "week" | "month"; /** False when the period ended in the past (no bar is still filling up). */ endsNow?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const rows = data.map((d) => ({ ...d, incoming: d.answered + d.missed + d.voicemail }));
  const n = rows.length;
  /** The last bar is the current, unfinished period. */
  const live = endsNow && n > 1;
  const max = niceMax(Math.max(0, ...rows.map((r) => r.incoming)));
  const ticks = [0, max / 2, max];
  const pct = (v: number) => (v / max) * 100;

  // Headline figures use complete periods only (the current one is still filling up).
  const complete = live ? rows.slice(0, -1) : rows;
  const avg = complete.length ? Math.round(complete.reduce((s, r) => s + r.incoming, 0) / complete.length) : 0;
  const busiest = complete.reduce<(typeof rows)[number] | null>((b, r) => (!b || r.incoming > b.incoming ? r : b), null);

  const labelEvery = Math.ceil(n / 7);
  const active = hover !== null ? rows[hover] : null;
  const rate = (r: { answered: number; incoming: number }) => (r.incoming > 0 ? `${Math.round((r.answered / r.incoming) * 100)}% answered` : "No calls");

  return (
    <div>
      {/* Headline figures */}
      <dl className="mb-6 flex flex-wrap gap-x-10 gap-y-2">
        <Stat label={`Average per ${unit}`} value={fmt(avg)} />
        {busiest && <Stat label={`Busiest ${unit}`} value={fmt(busiest.incoming)} note={label(busiest.key, unit, true)} />}
      </dl>

      <div className="flex gap-3">
        {/* Y axis */}
        <div className="relative w-8 shrink-0 text-right text-[11px] tabular-nums text-slate-400" style={{ height: H }} aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${pct(t)}%` }}>
              {fmt(t)}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          {/* Plot */}
          <div className="relative" style={{ height: H }} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <div
                key={t}
                className={`absolute inset-x-0 border-t ${t === 0 ? "border-slate-200" : "border-slate-100"}`}
                style={{ bottom: `${pct(t)}%` }}
                aria-hidden
              />
            ))}

            {/* Average line */}
            {avg > 0 && (
              <div className="pointer-events-none absolute inset-x-0 z-[1] border-t border-dashed border-slate-400/70" style={{ bottom: `${pct(avg)}%` }} aria-hidden>
                <span className="absolute -top-2.5 right-0 rounded bg-white px-1.5 text-[10px] font-medium leading-5 text-slate-500 ring-1 ring-slate-200">
                  Avg {fmt(avg)}
                </span>
              </div>
            )}

            {/* Bars */}
            <div className="absolute inset-0 flex items-end gap-[3px]">
              {rows.map((r, i) => {
                const current = live && i === n - 1;
                return (
                  <div
                    key={r.key}
                    className="flex h-full flex-1 items-end outline-none"
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    tabIndex={0}
                    aria-label={`${label(r.key, unit, true)}${current ? " (so far)" : ""}: ${r.incoming} incoming, ${r.answered} answered, ${r.missed} missed, ${r.voicemail} voicemail`}
                  >
                    <div
                      className="w-full rounded-t-[4px] transition-[opacity,height] duration-200"
                      style={{
                        height: `${pct(r.incoming)}%`,
                        minHeight: r.incoming > 0 ? 2 : 0,
                        background: "var(--chart-incoming)",
                        opacity: hover === null ? (current ? 0.4 : 0.9) : hover === i ? 1 : current ? 0.25 : 0.45,
                      }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Tooltip, on the side away from the cursor */}
            {active && hover !== null && (
              <div
                className="pointer-events-none absolute top-0 z-10 w-48 rounded-xl bg-white px-3.5 py-3 text-xs shadow-lg ring-1 ring-slate-200"
                style={
                  hover >= n / 2
                    ? { right: `calc(${((n - hover) / n) * 100}% + 8px)` }
                    : { left: `calc(${((hover + 1) / n) * 100}% + 8px)` }
                }
                role="status"
              >
                <p className="font-semibold text-slate-900">
                  {label(active.key, unit, true)}
                  {live && hover === n - 1 && <span className="ml-1 font-normal text-slate-500">(so far)</span>}
                </p>
                <p className="text-[11px] text-slate-500">{rate(active)}</p>
                <dl className="mt-2 space-y-1">
                  <Row label="Incoming" value={active.incoming} strong />
                  <Row label="Answered" value={active.answered} />
                  <Row label="Missed" value={active.missed} />
                  <Row label="Voicemail" value={active.voicemail} />
                  <div className="mt-1.5 border-t border-slate-100 pt-1.5">
                    <Row label="Outgoing" value={active.outgoing} />
                  </div>
                </dl>
              </div>
            )}
          </div>

          {/* X axis */}
          <div className="mt-2.5 flex gap-[3px] text-[11px] text-slate-400">
            {rows.map((r, i) => {
              const show = i % labelEvery === 0 || i === n - 1;
              return (
                // Labels are wider than a column on small screens: centred over their column, except the first
                // and last, which line up with the chart's edges so they never stick out of the card.
                <span key={r.key} className={`relative h-4 min-w-0 flex-1 ${hover === i ? "font-medium text-slate-700" : ""}`}>
                  {show && (
                    <span
                      className={`absolute top-0 whitespace-nowrap ${
                        live && i === n - 1 ? "right-0" : i === 0 ? "left-0" : "left-1/2 -translate-x-1/2"
                      } ${
                        // Phones: every other date only, so neighbouring labels do not run into each other.
                        i !== n - 1 && (i / labelEvery) % 2 === 1 ? "max-sm:hidden" : ""
                      }`}
                    >
                      {live && i === n - 1 ? CURRENT[unit] : label(r.key, unit)}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      <details className="mt-5 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-brand-700">Show as table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1 pr-4 font-medium">Period</th>
                <th className="py-1 pr-4 text-right font-medium">Incoming</th>
                <th className="py-1 pr-4 text-right font-medium">Answered</th>
                <th className="py-1 pr-4 text-right font-medium">Missed</th>
                <th className="py-1 pr-4 text-right font-medium">Voicemail</th>
                <th className="py-1 pr-4 text-right font-medium">Outgoing</th>
              </tr>
            </thead>
            <tbody className="tabular-nums text-slate-700">
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-slate-100">
                  <td className="py-1 pr-4">{label(r.key, unit, true)}</td>
                  <td className="py-1 pr-4 text-right font-medium">{fmt(r.incoming)}</td>
                  <td className="py-1 pr-4 text-right">{fmt(r.answered)}</td>
                  <td className="py-1 pr-4 text-right">{fmt(r.missed)}</td>
                  <td className="py-1 pr-4 text-right">{fmt(r.voicemail)}</td>
                  <td className="py-1 pr-4 text-right">{fmt(r.outgoing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</span>
        {note && <span className="text-xs text-slate-500">{note}</span>}
      </dd>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`tabular-nums ${strong ? "font-semibold text-slate-900" : "text-slate-700"}`}>{fmt(value)}</dd>
    </div>
  );
}
