"use client";

import clsx from "clsx";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { saveRange, type RangeValue } from "@/lib/date-range";
import { addDays, addMonths, endOfMonth, formatDayRange, startOfMonth, startOfWeek } from "@/lib/dates";

/**
 * Date range field for a GET filter form. Opens a calendar with quick choices
 * (today, this week, last month, …) and a two-click custom range. Writes either
 * `period` (a preset such as "all") or `from`/`to` days into the form, then
 * submits it. Outside a form it changes the page address instead (keeping the
 * page's other filters). The choice is remembered (saveRange) so every module
 * opens with the same dates. `today` is the clinic's date, so ranges follow
 * clinic time even when the browser is in another time zone.
 */

type Value = { period?: string; from?: string; to?: string };

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function presets(today: string): { label: string; value: Value }[] {
  const thisWeek = startOfWeek(today);
  const lastMonth = addMonths(today, -1);
  return [
    // Today / Last 7 / Last 30 days move with the clock; the others are fixed dates.
    { label: "Today", value: { period: "today" } },
    { label: "Yesterday", value: { from: addDays(today, -1), to: addDays(today, -1) } },
    { label: "This week", value: { from: thisWeek, to: today } },
    { label: "Last week", value: { from: addDays(thisWeek, -7), to: addDays(thisWeek, -1) } },
    { label: "This month", value: { from: startOfMonth(today), to: today } },
    { label: "Last month", value: { from: lastMonth, to: endOfMonth(lastMonth) } },
    { label: "Last 7 days", value: { period: "7d" } },
    { label: "Last 30 days", value: { period: "30d" } },
    { label: "This year", value: { from: `${today.slice(0, 4)}-01-01`, to: today } },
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

export function DateRangePicker({
  value,
  label,
  today,
  allowFuture = false,
  heading = "Date range",
}: {
  value: Value;
  label: string;
  today: string;
  /** Allow days after today (e.g. appointment dates). */
  allowFuture?: boolean;
  heading?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState<Value>(value);
  const [start, setStart] = useState<string | undefined>(value.from);
  const [end, setEnd] = useState<string | undefined>(value.to);
  const [hover, setHover] = useState<string | undefined>();
  const [month, setMonth] = useState(() => startOfMonth(addMonths(value.to ?? today, -1)));
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);

  // Keep the open calendar fully on screen: placed under the button, moved left when it would
  // run off the right edge, and opened above the button when there is no room below.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = panel.current;
      const btn = button.current;
      if (!el || !btn) return;
      const gap = 8;
      const margin = 12;
      const b = btn.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      el.style.maxHeight = `${vh - 2 * margin}px`;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = Math.max(margin, Math.min(b.left, vw - w - margin));
      const below = b.bottom + gap;
      const above = b.top - gap - h;
      const top = below + h <= vh - margin ? below : above >= margin ? above : Math.max(margin, vh - h - margin);
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.visibility = "visible";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, month]);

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
    saveRange(v.period ? ({ period: v.period } as RangeValue) : { period: "custom", from: v.from, to: v.to });
    const form = root.current?.closest("form");
    if (form) {
      // Let the hidden inputs update before the form is sent.
      requestAnimationFrame(() => form.requestSubmit());
      return;
    }
    // No filter form: change the address, keeping the other filters (back to page 1).
    const url = new URL(window.location.href);
    for (const k of ["period", "from", "to", "page", "days"]) url.searchParams.delete(k);
    for (const [k, val] of Object.entries(v)) if (val) url.searchParams.set(k, val);
    router.push(`${url.pathname}${url.search}`, { scroll: false });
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

      {heading && <span className="block text-xs font-medium text-slate-600">{heading}</span>}
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        className={clsx(heading && "mt-1", "flex h-[38px] min-w-56 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-left text-sm text-slate-900 shadow-sm transition hover:border-brand-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600")}
      >
        <CalendarDays className="size-4 shrink-0 text-brand-600" aria-hidden />
        <span className="flex-1 truncate">{label}</span>
        <ChevronDown className={clsx("size-4 shrink-0 text-slate-400 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div
          id={panelId}
          ref={panel}
          style={{ visibility: "hidden" }}
          role="dialog"
          aria-label="Choose a date range"
          className="fixed z-50 flex max-w-[calc(100vw-1.5rem)] flex-col overflow-auto rounded-2xl bg-white shadow-xl shadow-slate-900/10 ring-1 ring-slate-200 sm:flex-row"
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
                      const future = !allowFuture && d > today;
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
