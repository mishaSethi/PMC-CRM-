import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { CALLBACK_STATUSES, CALLBACK_WINDOW_DAYS, type CallbackEntry, type CallbackStatus, type CallbackThread } from "@/modules/calls/callbacks";

/** Missed call follow-up: status badge, attempt count and the call log. Shared by the Missed Calls list and the call popup. */

export const CALLBACK_STYLE: Record<CallbackStatus, string> = {
  called_back: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  rang_again: "bg-sky-50 text-sky-700 ring-sky-200",
  tried: "bg-amber-50 text-amber-800 ring-amber-200",
  none: "bg-rose-50 text-rose-700 ring-rose-200",
};

const RESULT: Record<CallbackEntry["outcome"], string> = {
  answered: "answered",
  missed: "not answered",
  voicemail: "voicemail",
  outbound: "dialled",
  unknown: "result unknown",
};

function time(d: Date, timeZone: string, withDay: boolean): string {
  return new Intl.DateTimeFormat("en-GB", withDay ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone } : { hour: "2-digit", minute: "2-digit", timeZone }).format(d);
}

function dayKey(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
}

/** "12 min", "3 h 05 min", "2 days". */
export function waitLabel(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
  const days = Math.round(min / (24 * 60));
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function duration(sec: number | null): string | null {
  if (!sec) return null;
  const m = Math.floor(sec / 60);
  return m > 0 ? `${m}m ${String(sec % 60).padStart(2, "0")}s` : `${sec}s`;
}

/** One sentence on what happened after the miss. */
export function callbackSummary(t: CallbackThread): string {
  const first = t.entries[0];
  const last = t.entries.at(-1)!;
  const after = waitLabel(last.startedAt.getTime() - first.startedAt.getTime());
  const callbacks = t.entries.filter((e) => e.direction === "outbound").length;
  const retries = t.entries.filter((e, i) => i > 0 && e.direction === "inbound").length;
  switch (t.status) {
    case "called_back":
      return `Clinic called back and reached the caller ${after} after the missed call.`;
    case "rang_again":
      return `The caller rang again and got through ${after} after the missed call.`;
    case "tried":
      return `Clinic tried to call back ${callbacks} ${callbacks === 1 ? "time" : "times"}, but nobody answered.${retries ? ` The caller rang again ${retries} ${retries === 1 ? "time" : "times"} without getting through.` : ""}`;
    case "none":
      return t.withheld
        ? "The caller's number was withheld, so they cannot be called back."
        : retries
          ? `No callback yet. The caller rang again ${retries} ${retries === 1 ? "time" : "times"} without getting through.`
          : `No callback yet (in the ${CALLBACK_WINDOW_DAYS} days after the missed call).`;
  }
}

/** The calls in the thread, oldest first. */
export function CallbackTimeline({ thread, timeZone, compact = false }: { thread: CallbackThread; timeZone: string; compact?: boolean }) {
  const start = thread.entries[0].startedAt.getTime();
  const startDay = dayKey(thread.entries[0].startedAt, timeZone);
  return (
    <ol className={clsx("relative space-y-2 border-l border-slate-200", compact ? "ml-1 pl-3" : "ml-2 pl-4")}>
      {thread.entries.map((e, i) => {
        const inbound = e.direction === "inbound";
        const ok = e.outcome === "answered";
        const who = i === 0 ? "Missed call" : inbound ? "Caller rang again" : "Clinic called back";
        const extra = [duration(e.durationSec), e.handledBy, compact ? null : e.line].filter(Boolean).join(" · ");
        return (
          <li key={e.id} className="relative">
            <span
              className={clsx(
                "absolute top-1 size-2 rounded-full ring-2 ring-white",
                compact ? "-left-[17px]" : "-left-[21px]",
                ok ? "bg-emerald-500" : i === 0 || inbound ? "bg-rose-500" : "bg-amber-500",
              )}
              aria-hidden
            />
            <p className="flex flex-wrap items-center gap-x-1.5 text-slate-900">
              {inbound ? <ArrowDownLeft className="size-3.5 text-brand-600" aria-label="Incoming" /> : <ArrowUpRight className="size-3.5 text-sky-600" aria-label="Outgoing" />}
              <span className="font-medium">{who}</span>
              <span className={ok ? "text-emerald-700" : "text-slate-500"}>– {RESULT[e.outcome]}</span>
            </p>
            <p className="text-slate-500 tabular-nums">
              {time(e.startedAt, timeZone, dayKey(e.startedAt, timeZone) !== startDay || i === 0)}
              {i > 0 && ` · +${waitLabel(e.startedAt.getTime() - start)}`}
              {extra && ` · ${extra}`}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** Full tooltip/popup content: summary sentence, then the log. */
export function CallbackDetails({ thread, timeZone, compact }: { thread: CallbackThread; timeZone: string; compact?: boolean }) {
  return (
    <div className="space-y-3">
      <p className="font-medium text-slate-900">{callbackSummary(thread)}</p>
      <CallbackTimeline thread={thread} timeZone={timeZone} compact={compact} />
    </div>
  );
}

export function CallbackBadge({ thread }: { thread: CallbackThread }) {
  const attempts = thread.entries.length;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset", CALLBACK_STYLE[thread.status])}>
        {thread.withheld && thread.status === "none" ? "Number withheld" : CALLBACK_STATUSES[thread.status]}
      </span>
      <span className="text-xs text-slate-500 tabular-nums">
        {attempts} {attempts === 1 ? "attempt" : "attempts"}
      </span>
    </span>
  );
}
