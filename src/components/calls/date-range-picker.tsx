"use client";

import clsx from "clsx";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { addDays, addMonths, endOfMonth, formatDayRange, startOfMonth, startOfWeek } from "@/lib/dates";

/**
 * Date range field for a GET filter form. Opens a calendar with quick choices
 * (today, this week, last month, …) and a two-click custom range. Writes either
 * `period` (a preset such as "all") or `from`/`to` days into the form, then
 * submits it. `today` is the clinic's date, so ranges follow clinic time even
 * when the browser is in another time zone.
 */

type Value = { period?: string; from?: string; to?: string };

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function presets(today: string): { label: string; value: Value }[] {
  const thisWeek = startOfWeek(today);
  const lastMonth = addMonths(today, -1);
  return [
    { label: "Today", value: { from: today, to: today } },
    { label: "Yesterday", value: { from: addDays(today, -1), to: addDays(today, -1) } },
    { label: "This week", value: { from: thisWeek, to: today } },
    { label: "Last week", value: { from: addDays(thisWeek, -7), to: addDays(thisWeek, -1) } },
    { label: "This month", value: { from: startOfMonth(today), to: today } },
    { label: "Last month", value: { from: lastMonth, to: endOfMonth(lastMonth) } },
    { label: "Last 7 days", value: { from: addDays(today, -6), to: today } },
    { label: "Last 30 days", value: { from: addDays(today, -29), to: today } },
    { label: "All time", value: { period: "all" } },
  ];
}

function monthTitle(month: string) {
  return new Date(`${month}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The days shown for a month: Monday-start weeks, with blanks before the 1st. */
function monthGrid(month: string): (string | null)[] {
  const first = startOfMonth(month);
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const last = endOfMonth(month);
  const days: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  return days;
}

export function DateRangePicker({ value, label, today }: { value: Value; label: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState<Value>(value);
  const [start, setStart] = useState<string | undefined>(value.from);
  const [end, setEnd] = useState<string | undefined>(value.to);
  const [hover, setHover] = useState<string | undefined>();
  const [month, setMonth] = useState(() => startOfMonth(addMonths(value.to ?? today, -1)));
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  // Close on outside click and Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const submit = (v: Value) => {
    setApplied(v);
    setOpen(false);
    // Let the hidden inputs update before the form is sent.
    requestAnimationFrame(() => root.current?.closest("form")?.requestSubmit());
  };

  const pick = (day: string) => {
    if (!start || end) {
      setStart(day);
      setEnd(undefined);
    } else if (day < start) {
      setEnd(start);
      setStart(day);
    } else {
      setEnd(day);
    }
  };

  const rangeEnd = end ?? (start && hover && hover >= start ? hover : undefined);
  const inRange = (d: string) => Boolean(start && rangeEnd && d > start && d < rangeEnd);
  const choice = presets(today);
  const selectedText = start ? (end ? formatDayRange(start, end) : `${formatDayRange(start, start)} – pick an end date`) : "Pick a start date";

  return (
    <div ref={root} className="relative">
      <input type="hidden" name="period" value={applied.period ?? ""} disabled={!applied.period} />
      <input type="hidden" name="from" value={applied.from ?? ""} disabled={!applied.from} />
      <input type="hidden" name="to" value={applied.to ?? ""} disabled={!applied.to} />

      <span className="block text-xs font-medium text-slate-600">Date range</span>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        className="mt-1 flex h-[38px] min-w-56 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-left text-sm text-slate-900 shadow-sm transition hover:border-brand-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600"
      >
        <CalendarDays className="size-4 shrink-0 text-brand-600" aria-hidden />
        <span className="flex-1 truncate">{label}</span>
        <ChevronDown className={clsx("size-4 shrink-0 text-slate-400 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Choose a date range"
          className="absolute left-0 top-full z-30 mt-2 flex max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-xl shadow-slate-900/10 ring-1 ring-slate-200 sm:flex-row"
        >
          {/* Quick choices */}
          <ul className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-100 p-2 sm:w-40 sm:flex-col sm:border-b-0 sm:border-r">
            {choice.map((p) => {
              const active = p.value.period ? applied.period === p.value.period : applied.from === p.value.from && applied.to === p.value.to;
              return (
                <li key={p.label}>
                  <button
                    type="button"
                    onClick={() => submit(p.value)}
                    className={clsx(
                      "w-full whitespace-nowrap rounded-lg px-3 py-1.5 text-left text-sm transition-colors",
                      active ? "bg-brand-50 font-medium text-brand-700" : "text-slate-700 hover:bg-slate-100",
                    )}
                  >
                    {p.label}
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Calendar */}
          <div className="p-4">
            <div className="flex flex-col gap-6 md:flex-row">
              {[month, addMonths(month, 1)].map((m, i) => (
                <div key={m} className={clsx("w-64", i === 1 && "hidden md:block")}>
                  <div className="mb-2 flex items-center justify-between">
                    {i === 0 ? (
                      <button type="button" onClick={() => setMonth(addMonths(month, -1))} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Previous month">
                        <ChevronLeft className="size-4" aria-hidden />
                      </button>
                    ) : (
                      <span className="size-7 md:hidden" />
                    )}
                    <p className="text-sm font-semibold text-slate-900">{monthTitle(m)}</p>
                    <button
                      type="button"
                      onClick={() => setMonth(addMonths(month, 1))}
                      className={clsx("rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900", i === 0 && "md:invisible")}
                      aria-label="Next month"
                    >
                      <ChevronRight className="size-4" aria-hidden />
                    </button>
                  </div>
                  <div className="grid grid-cols-7 text-center text-[11px] font-medium text-slate-400">
                    {WEEKDAYS.map((w) => (
                      <span key={w} className="py-1">
                        {w}
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-y-0.5" onMouseLeave={() => setHover(undefined)}>
                    {monthGrid(m).map((d, idx) => {
                      if (!d) return <span key={`b${idx}`} />;
                      const future = d > today;
                      const edge = d === start || d === rangeEnd;
                      const between = inRange(d);
                      return (
                        <button
                          key={d}
                          type="button"
                          disabled={future}
                          onClick={() => pick(d)}
                          onMouseEnter={() => setHover(d)}
                          aria-pressed={edge}
                          aria-label={new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
                          className={clsx(
                            "h-9 text-sm tabular-nums transition-colors",
                            edge && "rounded-lg bg-brand-600 font-semibold text-white",
                            between && "bg-brand-50 text-brand-800",
                            !edge && !between && !future && "rounded-lg text-slate-700 hover:bg-slate-100",
                            future && "cursor-not-allowed text-slate-300",
                            !edge && d === today && "font-semibold underline decoration-brand-400 underline-offset-4",
                          )}
                        >
                          {Number(d.slice(8))}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <p className="text-sm text-slate-600" aria-live="polite">
                {selectedText}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!start}
                  onClick={() => start && submit({ from: start, to: end ?? start })}
                  className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
