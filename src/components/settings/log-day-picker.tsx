"use client";

import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LOG_DAY_PARAM, shiftDay } from "@/lib/log-day";

type Props = {
  /** The day shown, YYYY-MM-DD. */
  day: string;
  /** Today in the clinic's time zone. */
  today: string;
  /** The page's path, e.g. /settings/grok. */
  path: string;
  /** Other query parameters to keep (log filter); paging starts again on a new day. */
  params?: Record<string, string>;
  /** Element id to scroll to, e.g. "sync-log". */
  anchor?: string;
};

/** Pick the day an integration log shows: a date box with previous / next day and Today. */
export function LogDayPicker({ day, today, path, params = {}, anchor }: Props) {
  const router = useRouter();
  const href = (d: string) => {
    const q = new URLSearchParams(params);
    if (d !== today) q.set(LOG_DAY_PARAM, d);
    const s = q.toString();
    return `${path}${s ? `?${s}` : ""}${anchor ? `#${anchor}` : ""}`;
  };
  const step = "inline-flex size-8 items-center justify-center rounded-lg ring-1 ring-inset ring-slate-200 text-slate-600 hover:bg-slate-50";
  const isToday = day === today;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-slate-500">Show log for</span>
      <Link href={href(shiftDay(day, -1))} scroll={false} className={step} aria-label="Previous day" title="Previous day">
        <ChevronLeft className="size-4" aria-hidden />
      </Link>
      <input
        type="date"
        aria-label="Log date"
        value={day}
        max={today}
        min="2020-01-01"
        onChange={(e) => {
          const v = e.target.value;
          if (/^\d{4}-\d{2}-\d{2}$/.test(v)) router.push(href(v > today ? today : v), { scroll: false });
        }}
        className="h-8 rounded-lg border-0 px-2 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-brand-500"
      />
      {isToday ? (
        <span className={clsx(step, "pointer-events-none opacity-40")} aria-hidden>
          <ChevronRight className="size-4" />
        </span>
      ) : (
        <Link href={href(shiftDay(day, 1))} scroll={false} className={step} aria-label="Next day" title="Next day">
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
      {!isToday && (
        <Link href={href(today)} scroll={false} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
          Today
        </Link>
      )}
    </div>
  );
}
