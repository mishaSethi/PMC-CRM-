import clsx from "clsx";
import { AlertTriangle, CalendarCheck, CheckCircle2, Download, PauseCircle, Plug, Power, RefreshCw, XCircle, type LucideIcon } from "lucide-react";
import { io } from "next/cache";
import Link from "next/link";
import { SettingsPanel } from "@/components/settings/panel";
import { buttonClass } from "@/components/ui/styles";
import { listSyncLog, LOG_KINDS, LOG_PAGE_SIZE, type LogKindFilter, type SembleDashboard, type SyncLogRow } from "@/modules/semble/service";
import { LogDayPicker } from "@/components/settings/log-day-picker";
import { LOG_DAY_PARAM, parseLogDay } from "@/lib/log-day";
import { todayIn } from "@/lib/dates";

/*
 * The Semble sync status and log, written for everyone – not only for IT.
 * Every log line is turned into a plain sentence; repeated import steps are
 * combined into one line; errors are explained in everyday words. The raw
 * technical text is still available under "Technical details".
 */

// ------------------------------------------------------------------ wording helpers

const n = (v: number) => v.toLocaleString("en-GB");
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;

/** "under a second", "12 seconds", "3 minutes" */
export function duration(ms: number | null): string {
  if (ms === null) return "";
  if (ms < 1000) return "under a second";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return plural(sec, "second");
  const min = Math.round(sec / 60);
  if (min < 60) return plural(min, "minute");
  const h = Math.floor(min / 60);
  return `${plural(h, "hour")} ${min % 60 ? plural(min % 60, "minute") : ""}`.trim();
}

/** "in 3 minutes" / "4 minutes ago" / "just now" */
export function relative(d: Date | null): string {
  if (!d) return "";
  const diff = d.getTime() - Date.now();
  const mins = Math.round(Math.abs(diff) / 60_000);
  if (mins < 1) return diff >= 0 ? "in less than a minute" : "just now";
  const text = mins < 60 ? plural(mins, "minute") : mins < 48 * 60 ? `${plural(Math.floor(mins / 60), "hour")}${mins % 60 ? ` ${plural(mins % 60, "minute")}` : ""}` : plural(Math.round(mins / 1440), "day");
  return diff >= 0 ? `in ${text}` : `${text} ago`;
}

const clock = (d: Date | null, timeZone: string) =>
  d ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(d) : "";

const dayKey = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(d);

function dayLabel(d: Date, timeZone: string): string {
  const key = dayKey(d, timeZone);
  if (key === dayKey(new Date(), timeZone)) return "Today";
  if (key === dayKey(new Date(Date.now() - 86400_000), timeZone)) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone }).format(d);
}

/** Turns a technical error into everyday words. */
export function plainError(raw: string | null | undefined): string {
  const t = raw ?? "";
  if (/\b(401|403)\b|unauth|forbidden|token/i.test(t)) return "Semble did not accept the CRM's access key (API token). The token may be wrong, expired or missing permissions.";
  if (/could not reach|network|fetch failed|ENOTFOUND|ECONN|timed? ?out|abort/i.test(t)) return "The CRM could not reach Semble. The internet connection may be down, or Semble may be unavailable for a moment.";
  if (/\b429\b|rate.?limit/i.test(t)) return "Semble asked the CRM to slow down because of too many requests.";
  if (/HTTP 5\d\d/.test(t)) return "Semble had a temporary problem on its side.";
  if (/database error|out of range|violates|invalid input/i.test(t)) return "A record from Semble could not be saved in the CRM because some of its information is invalid.";
  if (/switched off|SEMBLE_ENABLED/i.test(t)) return "Semble is switched off in the server settings.";
  if (/not approved|approve/i.test(t)) return "Semble has not been approved for use yet.";
  return "Something went wrong while talking to Semble.";
}

function retryText(detail: string | null): string | null {
  const m = /Retrying in (\d+) s/i.exec(detail ?? "");
  return m ? `It will try again automatically in ${duration(Number(m[1]) * 1000)}.` : null;
}

function whileText(detail: string | null): string {
  const m = /Error while ([^:]+):/i.exec(detail ?? "");
  return m ? ` while ${m[1]}` : "";
}

// ------------------------------------------------------------------ status box

type Tone = "green" | "amber" | "red" | "blue" | "grey";
const TONE: Record<Tone, string> = {
  green: "bg-emerald-50 ring-emerald-200 text-emerald-900",
  amber: "bg-amber-50 ring-amber-200 text-amber-900",
  red: "bg-rose-50 ring-rose-200 text-rose-900",
  blue: "bg-sky-50 ring-sky-200 text-sky-900",
  grey: "bg-slate-50 ring-slate-200 text-slate-800",
};
const TONE_ICON: Record<Tone, string> = { green: "text-emerald-600", amber: "text-amber-600", red: "text-rose-600", blue: "text-sky-600", grey: "text-slate-500" };

export function SyncStatus({ d, timeZone }: { d: SembleDashboard; timeZone: string }) {
  const { state, config, totals } = d;
  const every = duration(config.pollSeconds * 1000).replace(/^1 minute$/, "minute");
  const last = state.lastPollAt;
  const next = state.nextPollAt;
  const failing = state.consecutiveErrors > 0 && state.lastErrorAt !== null && (!state.lastSuccessAt || state.lastErrorAt > state.lastSuccessAt);
  const importing = state.patientsStatus === "running" || state.bookingsStatus === "running";

  let tone: Tone;
  let Icon: LucideIcon;
  let title: string;
  let body: string;
  if (!config.enabled || !d.approved) {
    tone = "grey";
    Icon = Power;
    title = "Semble sync is switched off";
    body = !config.enabled ? "It has been turned off in the server settings, so nothing is read from Semble." : "Semble has not been approved for use yet. An administrator can approve it below.";
  } else if (state.paused) {
    tone = "amber";
    Icon = PauseCircle;
    title = "Semble sync is paused";
    body = "Patients and bookings are not being updated. Press “Resume synchronisation” below to start again.";
  } else if (!d.workerAlive) {
    tone = "red";
    Icon = XCircle;
    title = "The sync service is not running";
    body = `Patients and bookings are not being updated. Ask your IT contact to start the “semble-worker” service.${last ? ` The last check was ${relative(last)}.` : ""}`;
  } else if (failing) {
    tone = "red";
    Icon = AlertTriangle;
    title = "Semble sync has a problem";
    body = `${plainError(state.lastError)} The CRM keeps trying automatically${next ? ` – next attempt ${relative(next)} (${clock(next, timeZone)})` : ""}.`;
  } else if (importing) {
    tone = "blue";
    Icon = Download;
    title = state.patientsStatus === "running" ? "Importing patients from Semble…" : "Importing bookings from Semble…";
    body = `This first full import runs in the background and can take a while. ${n(totals.patients)} patients and ${n(totals.bookings)} bookings are in the CRM so far.`;
  } else {
    tone = "green";
    Icon = CheckCircle2;
    title = "Semble sync is working";
    body = `${last ? `Last checked ${relative(last)} (${clock(last, timeZone)}).` : "Waiting for the first check."}${next ? ` Next check ${relative(next)} (${clock(next, timeZone)}).` : ""}`;
  }

  return (
    <SettingsPanel title="Sync status" description="Updates by itself every 30 seconds.">
      <div className={clsx("flex gap-3 rounded-xl p-4 ring-1 ring-inset", TONE[tone])}>
        <Icon className={clsx("mt-0.5 size-6 shrink-0", TONE_ICON[tone])} aria-hidden />
        <div>
          <p className="text-base font-semibold">{title}</p>
          <p className="mt-1 text-sm">{body}</p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
        <Fact label="How often" value={`Checks Semble every ${every}`} />
        <Fact label="Last check" value={last ? `${clock(last, timeZone)} · ${relative(last)}` : "Not yet"} />
        <Fact label="Next check" value={state.paused ? "Paused" : next ? `${clock(next, timeZone)} · ${relative(next)}` : "—"} />
        <Fact label="Last successful update" value={state.lastSuccessAt ? `${clock(state.lastSuccessAt, timeZone)} · ${relative(state.lastSuccessAt)}` : "Not yet"} />
        <Fact label="Patients in the CRM" value={n(totals.patients)} />
        <Fact label="Bookings in the CRM" value={`${n(totals.bookings)} (${n(totals.upcoming)} upcoming)`} />
      </div>
    </SettingsPanel>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 px-3 py-2.5">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-0.5 font-medium text-slate-900">{value}</p>
    </div>
  );
}

// ------------------------------------------------------------------ log

type Item = {
  key: string;
  at: Date;
  until: Date | null;
  ok: boolean;
  icon: LucideIcon;
  tone: Tone;
  text: string;
  note: string | null;
  tookMs: number | null;
  technical: string[];
};

const bookingRange = /Bookings (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/;
const shortDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Turns log rows (newest first) into readable items, combining runs of import steps into one line. */
function toItems(rows: SyncLogRow[]): Item[] {
  const items: Item[] = [];
  let i = 0;
  while (i < rows.length) {
    const r = rows[i]!;
    if (r.ok && (r.kind === "import_patients" || r.kind === "import_bookings")) {
      // Collect the run of consecutive steps of the same kind.
      const run: SyncLogRow[] = [];
      while (i < rows.length && rows[i]!.kind === r.kind && rows[i]!.ok) run.push(rows[i++]!);
      const newest = run[0]!;
      const oldest = run.at(-1)!;
      const finished = run.some((x) => /all (patients|bookings) imported/.test(x.detail ?? ""));
      const skipped = run.reduce((s, x) => s + x.skipped, 0);
      const took = run.reduce((s, x) => s + (x.durationMs ?? 0), 0);
      let text: string;
      if (r.kind === "import_patients") {
        const total = run.reduce((s, x) => s + x.patients, 0);
        text = `Imported ${plural(total, "patient")} from Semble${run.length > 1 ? ` in ${plural(run.length, "batch", "batches")}` : ""}.`;
      } else {
        const total = run.reduce((s, x) => s + x.bookings, 0);
        const from = bookingRange.exec(oldest.detail ?? "")?.[1];
        const to = bookingRange.exec(newest.detail ?? "")?.[2];
        text = `Imported ${plural(total, "booking")}${from && to ? ` dated ${shortDate(from)} to ${shortDate(to)}` : ""}${run.length > 1 ? ` in ${plural(run.length, "batch", "batches")}` : ""}.`;
      }
      items.push({
        key: `${r.kind}-${newest.id}`,
        at: oldest.startedAt,
        until: newest.finishedAt,
        ok: true,
        icon: Download,
        tone: finished ? "green" : "blue",
        text: finished ? `${text} The full ${r.kind === "import_patients" ? "patient" : "booking"} import is complete.` : text,
        note: skipped ? `${plural(skipped, "record")} could not be saved and ${skipped === 1 ? "was" : "were"} skipped.` : null,
        tookMs: took,
        technical: run.map((x) => x.detail ?? "").filter(Boolean).slice(0, 20),
      });
      continue;
    }
    i++;
    const base = { key: String(r.id), at: r.startedAt, until: null, ok: r.ok, tookMs: r.durationMs, technical: r.detail ? [r.detail] : [] };
    switch (r.kind) {
      case "poll": {
        const changed = r.patients + r.bookings;
        items.push({
          ...base,
          icon: RefreshCw,
          tone: changed ? "green" : "grey",
          text: changed
            ? `Checked Semble for changes – ${[r.patients ? `${plural(r.patients, "patient")}` : "", r.bookings ? `${plural(r.bookings, "booking")}` : ""].filter(Boolean).join(" and ")} ${changed === 1 ? "was" : "were"} new or updated.`
            : "Checked Semble for changes – nothing new.",
          note: r.skipped ? `${plural(r.skipped, "record")} could not be saved and ${r.skipped === 1 ? "was" : "were"} skipped.` : null,
        });
        break;
      }
      case "error":
        items.push({ ...base, icon: AlertTriangle, tone: "red", text: `Problem${whileText(r.detail)}: ${plainError(r.detail)}`, note: retryText(r.detail) });
        break;
      case "worker":
        items.push({
          ...base,
          icon: Power,
          tone: "grey",
          text: /stopped/i.test(r.detail ?? "") ? "The sync service stopped (for example for an update or a restart)." : "The sync service started.",
          note: null,
          tookMs: null,
        });
        break;
      case "connection_test": {
        const who = /Connection test by (.+): OK/.exec(r.detail ?? "")?.[1];
        items.push({
          ...base,
          icon: Plug,
          tone: r.ok ? "green" : "red",
          text: r.ok ? `${who ?? "Someone"} tested the connection to Semble – it worked.` : `A connection test to Semble failed: ${plainError(r.detail)}`,
          note: null,
        });
        break;
      }
      case "booking_check": {
        // detail: "Booking check (full|recent): N calls checked, M with a confirmed booking, +A new, -R removed"
        const m = /\((full|recent)\): ([\d,]+) calls checked, ([\d,]+) with a confirmed booking, \+([\d,]+) new, -([\d,]+) removed/.exec(r.detail ?? "");
        items.push({
          ...base,
          icon: CalendarCheck,
          tone: r.ok ? (m && (m[4] !== "0" || m[5] !== "0") ? "green" : "grey") : "red",
          text: m
            ? `Matched calls with confirmed Semble bookings – ${m[1] === "full" ? "all" : "recent"} ${m[2]} calls checked, ${m[4]} newly marked "Confirmed Booking"${m[5] !== "0" ? `, ${m[5]} cleared (booking cancelled or no longer matching)` : ""}.`
            : (r.detail ?? "Booking check"),
          note: m ? `${m[3]} calls in this check have a confirmed booking.` : null,
        });
        break;
      }
      default:
        items.push({ ...base, icon: RefreshCw, tone: r.ok ? "grey" : "red", text: r.detail ?? r.kind, note: null });
    }
  }
  return items;
}

const FILTER_LABEL: Record<LogKindFilter, string> = {
  all: "Everything",
  poll: "Checks for changes",
  import: "Imports",
  error: "Problems only",
  other: "Service & tests",
};

export async function SyncLog({ kind, page, timeZone, dayParam }: { kind: LogKindFilter; page: number; timeZone: string; dayParam?: string | string[] }) {
  await io(); // reads the current time ("5 minutes ago", today/yesterday)
  // One day at a time (clinic time), today unless another day is picked.
  const today = todayIn(timeZone);
  const day = parseLogDay(dayParam, today);
  const { rows, total, last24h } = await listSyncLog({ kind, page, day, timeZone });
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE));
  const dayQuery: Record<string, string> = day !== today ? { [LOG_DAY_PARAM]: day } : {};
  const href = (k: LogKindFilter, p = 1) => `/settings/semble?${new URLSearchParams({ ...dayQuery, ...(k !== "all" ? { log: k } : {}), ...(p > 1 ? { logPage: String(p) } : {}) })}#sync-log`;

  const items = toItems(rows);
  const days: { label: string; items: Item[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.at, timeZone);
    if (days.at(-1)?.label !== label) days.push({ label, items: [] });
    days.at(-1)!.items.push(item);
  }

  return (
    <SettingsPanel title="Sync history" description="What the CRM did with Semble, one day at a time, newest first. Pick a date to see an earlier day. Times are in the clinic's time zone.">
      <div id="sync-log" className="space-y-5">
        <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700 ring-1 ring-inset ring-slate-200">
          <strong>In the last 24 hours:</strong> Semble was checked {plural(last24h.polls, "time")}, {plural(last24h.patients, "patient")} and {plural(last24h.bookings, "booking")}{" "}
          were brought in or updated, and{" "}
          {last24h.errors === 0 ? (
            <span className="font-medium text-emerald-700">there were no problems</span>
          ) : (
            <Link href={href("error")} className="font-medium text-rose-700 underline">
              there {last24h.errors === 1 ? "was 1 problem" : `were ${n(last24h.errors)} problems`}
            </Link>
          )}
          .
        </p>

        <LogDayPicker day={day} today={today} path="/settings/semble" params={kind !== "all" ? { log: kind } : {}} anchor="sync-log" />

        <div className="flex flex-wrap gap-2" aria-label="Show">
          {(Object.keys(LOG_KINDS) as LogKindFilter[]).map((k) => (
            <Link
              key={k}
              href={href(k)}
              className={clsx(
                "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                k === kind ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50",
              )}
            >
              {FILTER_LABEL[k]}
            </Link>
          ))}
        </div>

        {items.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">{day === today ? "Nothing recorded yet today." : "Nothing recorded on this day."}</p>
        ) : (
          days.map((day) => (
            <section key={day.label}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{day.label}</h3>
              <ol className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {day.items.map((it) => (
                  <li key={it.key} className={clsx("flex gap-3 px-4 py-3", !it.ok && "bg-rose-50/50")}>
                    <div className="w-24 shrink-0 text-sm tabular-nums">
                      <p className="font-medium text-slate-900">
                        {clock(it.at, timeZone)}
                        {it.until && clock(it.until, timeZone) !== clock(it.at, timeZone) && <span className="text-slate-500">–{clock(it.until, timeZone)}</span>}
                      </p>
                      <p className="text-xs text-slate-500">{relative(it.until ?? it.at)}</p>
                    </div>
                    <it.icon className={clsx("mt-0.5 size-5 shrink-0", TONE_ICON[it.tone])} aria-hidden />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className={clsx(it.ok ? "text-slate-800" : "font-medium text-rose-800")}>{it.text}</p>
                      {it.note && <p className={clsx("mt-0.5", it.ok ? "text-amber-700" : "text-slate-600")}>{it.note}</p>}
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
                        {it.tookMs !== null && it.tookMs > 0 && <span>Took {duration(it.tookMs)}</span>}
                        {it.technical.length > 0 && (
                          <details>
                            <summary className="cursor-pointer select-none hover:text-slate-700">Technical details</summary>
                            <ul className="mt-1 space-y-0.5 break-all font-mono text-[11px] text-slate-500">
                              {it.technical.map((t, j) => (
                                <li key={j}>{t}</li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))
        )}

        {pages > 1 && (
          <div className="flex items-center justify-between gap-3 text-sm text-slate-600">
            <span>
              Page {page} of {pages}
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link href={href(kind, page - 1)} className={buttonClass("secondary")}>
                  Newer
                </Link>
              )}
              {page < pages && (
                <Link href={href(kind, page + 1)} className={buttonClass("secondary")}>
                  Older
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </SettingsPanel>
  );
}
