import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, FileText, MapPin, PhoneMissed } from "lucide-react";
import Link from "next/link";
import { DialogShell } from "@/components/semble/dialog-shell";
import type { CurrentUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { callerHistory, type MissedGroup } from "@/modules/calls/missed-callers";
import { callsScope, OUTCOMES } from "@/modules/calls/service";
import { PhoneNumber } from "./click-to-call";

/**
 * Missed Calls: the call history of one number (?caller=<one of its call ids>; the number is never in the URL).
 * Lists the missed calls grouped on the row first, then every call with the
 * number (incoming and outgoing), each opening the call's own details.
 */

const OUTCOME_STYLE: Record<string, string> = {
  answered: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  missed: "bg-rose-50 text-rose-700 ring-rose-200",
  voicemail: "bg-amber-50 text-amber-800 ring-amber-200",
  outbound: "bg-sky-50 text-sky-700 ring-sky-200",
  unknown: "bg-slate-50 text-slate-600 ring-slate-200",
};

function seconds(s: number | null): string {
  if (s === null || s < 0) return "—";
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

type Props = {
  user: CurrentUser;
  callerKey: string;
  /** The row's group in the current filters (the missed calls the count is made of), when it is on this page. */
  group?: MissedGroup;
  periodLabel: string;
  timeZone: string;
  closeHref: string;
  callHref: (id: string) => string;
};

export async function CallerHistoryDialog({ user, callerKey, group, periodLabel, timeZone, closeHref, callHref }: Props) {
  const scope = callsScope(user);
  const history = scope ? await callerHistory(user, scope, callerKey) : null;
  if (!history || history.calls.length === 0) {
    return (
      <DialogShell title="Call history" closeHref={closeHref}>
        <p className="p-8 text-sm text-slate-600">No calls with this number were found, or you do not have access to them.</p>
      </DialogShell>
    );
  }
  const latest = history.calls[0]!;
  const number = latest.direction === "inbound" ? latest.fromNumber : latest.toNumber;
  const name = history.calls.find((c) => c.direction === "inbound" && c.fromName && c.fromName !== c.fromNumber)?.fromName;
  const { stats } = history;

  return (
    <DialogShell title="Call history" closeHref={closeHref}>
      <div className="space-y-6 p-6 sm:p-8">
        <header className="pr-10">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Call history</p>
          <h2 className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{number ? <PhoneNumber number={number} label={number} /> : "Unknown number"}</h2>
          {name && <p className="text-sm text-slate-600">{name}</p>}
          <dl className="mt-3 flex flex-wrap gap-2 text-xs">
            {[
              ["Missed", stats.missed, "bg-rose-50 text-rose-700 ring-rose-200"],
              ["Answered", stats.answered, "bg-emerald-50 text-emerald-700 ring-emerald-200"],
              ["Clinic rang them", stats.outgoing, "bg-sky-50 text-sky-700 ring-sky-200"],
              ["All calls", stats.total, "bg-slate-50 text-slate-700 ring-slate-200"],
            ].map(([label, n, tone]) => (
              <div key={label as string} className={clsx("rounded-full px-2.5 py-0.5 ring-1 ring-inset", tone as string)}>
                <dt className="inline">{label}: </dt>
                <dd className="inline font-semibold tabular-nums">{(n as number).toLocaleString("en-GB")}</dd>
              </div>
            ))}
          </dl>
        </header>

        {group && (
          <section>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <PhoneMissed className="size-4 text-rose-600" aria-hidden />
              {group.count === 1 ? "1 missed call" : `${group.count} missed calls`} · {periodLabel}
            </h3>
            <ol className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
              {group.attempts.map((a, i) => (
                <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                  <span className="w-16 text-xs font-medium text-slate-500">Attempt {group.attempts.length - i}</span>
                  <span className="tabular-nums text-slate-900">{formatDateTime(new Date(a.at), timeZone)}</span>
                  {a.line && (
                    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                      <MapPin className="size-3 text-slate-400" aria-hidden />
                      {a.line}
                    </span>
                  )}
                  <span className="text-xs text-slate-500">waited {seconds(a.waitSec)}</span>
                  <Link href={callHref(a.id)} scroll={false} className="ml-auto text-xs font-medium text-brand-700 hover:underline">
                    Open
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section>
          <h3 className="text-sm font-semibold text-slate-900">
            All calls with this number
            {stats.total > history.calls.length && <span className="font-normal text-slate-500"> (latest {history.calls.length.toLocaleString("en-GB")})</span>}
          </h3>
          <ol className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
            {history.calls.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                {c.direction === "inbound" ? (
                  <ArrowDownLeft className="size-4 shrink-0 text-brand-600" aria-label="Incoming" />
                ) : (
                  <ArrowUpRight className="size-4 shrink-0 text-sky-600" aria-label="Outgoing" />
                )}
                <span className="tabular-nums text-slate-900">{formatDateTime(c.startedAt, timeZone)}</span>
                <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", OUTCOME_STYLE[c.outcome])}>{OUTCOMES[c.outcome]}</span>
                <span className="text-xs tabular-nums text-slate-600">{c.outcome === "missed" ? `waited ${seconds(c.endedAt ? Math.round((c.endedAt.getTime() - c.startedAt.getTime()) / 1000) : null)}` : seconds(c.durationSec)}</span>
                {c.xelionUserName && <span className="text-xs text-slate-600">{c.xelionUserName}</span>}
                {c.phoneLineName && <span className="text-xs text-slate-500">{c.phoneLineName}</span>}
                <Link href={callHref(c.id)} scroll={false} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                  <FileText className="size-3" aria-hidden />
                  Open
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </DialogShell>
  );
}
