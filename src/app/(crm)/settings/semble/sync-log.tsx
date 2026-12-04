import clsx from "clsx";
import Link from "next/link";
import { SettingsPanel } from "@/components/settings/panel";
import { buttonClass } from "@/components/ui/styles";
import { listSyncLog, LOG_KINDS, LOG_PAGE_SIZE, type LogKindFilter } from "@/modules/semble/service";

const KIND_LABEL: Record<string, string> = {
  poll: "Check for changes",
  import_patients: "Import – patients",
  import_bookings: "Import – bookings",
  error: "Error",
  worker: "Worker",
  connection_test: "Connection test",
};

/** "4 Dec 2026, 11:21:38" in the clinic's time zone. */
function time(d: Date | null, timeZone: string): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone }).format(d);
}

export function duration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60);
  return `${m} min ${Math.round(sec - m * 60)} s`;
}

/** "in 3 min" / "4 min ago" relative to now. */
export function relative(d: Date | null): string {
  if (!d) return "";
  const diff = d.getTime() - Date.now();
  const mins = Math.round(Math.abs(diff) / 60_000);
  const text = mins < 1 ? "less than a minute" : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
  return diff >= 0 ? `in ${text}` : `${text} ago`;
}

export async function SyncLog({ kind, page, timeZone }: { kind: LogKindFilter; page: number; timeZone: string }) {
  const { rows, total, last24h } = await listSyncLog({ kind, page });
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE));
  const href = (k: LogKindFilter, p = 1) => `/settings/semble?${new URLSearchParams({ ...(k !== "all" ? { log: k } : {}), ...(p > 1 ? { logPage: String(p) } : {}) })}#sync-log`;

  return (
    <SettingsPanel title="Sync log" description="Everything the Semble worker did, newest first, in the clinic's time zone. Entries are kept for 90 days.">
      <div id="sync-log" className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-4">
          {[
            ["Checks in last 24 h", last24h.polls],
            ["Patients saved in last 24 h", last24h.patients],
            ["Bookings saved in last 24 h", last24h.bookings],
            ["Errors in last 24 h", last24h.errors],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-medium text-slate-500">{label}</p>
              <p className={clsx("mt-1 text-xl font-semibold tabular-nums", label === "Errors in last 24 h" && (value as number) > 0 ? "text-rose-700" : "text-slate-900")}>
                {(value as number).toLocaleString("en-GB")}
              </p>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {(Object.keys(LOG_KINDS) as LogKindFilter[]).map((k) => (
            <Link
              key={k}
              href={href(k)}
              className={clsx(
                "rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
                k === kind ? "bg-teal-600 text-white ring-teal-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50",
              )}
            >
              {LOG_KINDS[k]}
            </Link>
          ))}
        </div>

        {rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No log entries yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Started</th>
                  <th className="px-3 py-2.5">Finished</th>
                  <th className="px-3 py-2.5">Took</th>
                  <th className="px-3 py-2.5">What</th>
                  <th className="px-3 py-2.5">Result</th>
                  <th className="px-3 py-2.5 text-right">Patients</th>
                  <th className="px-3 py-2.5 text-right">Bookings</th>
                  <th className="px-3 py-2.5 text-right">Skipped</th>
                  <th className="px-3 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className={clsx("align-top", !r.ok && "bg-rose-50/60")}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{time(r.startedAt, timeZone)}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{time(r.finishedAt, timeZone)}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{duration(r.durationMs)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-900">{KIND_LABEL[r.kind] ?? r.kind}</td>
                    <td className="px-3 py-2">
                      <span
                        className={clsx(
                          "rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
                          r.ok ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200",
                        )}
                      >
                        {r.ok ? "OK" : "Failed"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700">{r.patients.toLocaleString("en-GB")}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700">{r.bookings.toLocaleString("en-GB")}</td>
                    <td className={clsx("px-3 py-2 text-right tabular-nums", r.skipped > 0 ? "text-amber-700" : "text-slate-700")}>{r.skipped.toLocaleString("en-GB")}</td>
                    <td className="min-w-72 px-3 py-2 text-slate-600">{r.detail ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
            <span>
              {((page - 1) * LOG_PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(page * LOG_PAGE_SIZE, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} entries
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
