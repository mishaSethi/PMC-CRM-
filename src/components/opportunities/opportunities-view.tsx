import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, MapPin, Stethoscope } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { CallDialog } from "@/components/calls/call-dialog";
import { ScoreBadge } from "@/components/leads/score-badge";
import { AccessDenied } from "@/components/settings/panel";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { buttonClass } from "@/components/ui/styles";
import type { CurrentUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { listOpportunities } from "@/modules/analysis/service";
import { PhoneNumber } from "@/components/calls/click-to-call";

/**
 * Missed opportunities: answered calls that did not lead to a confirmed
 * booking, scored by the AI. Priority = score 70+, Normal = 40–69.
 */

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

type Props = {
  user: CurrentUser;
  basePath: "/opportunities/priority" | "/opportunities/normal";
  min: number;
  max: number;
  sp: Record<string, string | string[] | undefined>;
  timeZone: string;
};

export async function OpportunitiesView({ user, basePath, min, max, sp, timeZone }: Props) {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const days = PERIODS.some((p) => String(p.days) === one("days")) ? Number(one("days")) : 30;
  const reason = one("reason") && one("reason")! in NOT_BOOKED_REASONS ? one("reason") : undefined;
  const page = Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1);
  const openCall = one("call")?.slice(0, 40);
  const data = await listOpportunities(user, { min, max, days, reason, page });
  if (!data) return <AccessDenied />;

  const href = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ days: days === 30 ? undefined : days, reason, page: page > 1 ? page : undefined, ...extra })) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const maxReason = Math.max(1, ...data.reasons.map((r) => r.n));
  const pages = Math.max(1, Math.ceil(data.total / 50));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {PERIODS.map((p) => (
          <Link
            key={p.days}
            href={href({ days: p.days === 30 ? undefined : p.days, page: undefined })}
            className={clsx("rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset", p.days === days ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50")}
          >
            Last {p.label}
          </Link>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">Why answered calls did not book (last {days} days)</h2>
        <p className="mt-0.5 text-xs text-slate-500">All reasons the AI found on answered calls without a confirmed Semble booking. Click a reason to see those calls.</p>
        {data.reasons.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No analysed calls yet. Calls are analysed once Grok is approved in Settings → Grok.</p>
        ) : (
          <ul className="mt-4 space-y-1.5">
            {data.reasons.map((r) => (
              <li key={r.reason}>
                <Link href={href({ reason: reason === r.reason ? undefined : r.reason, page: undefined })} className={clsx("group grid grid-cols-[14rem_minmax(0,1fr)_3rem] items-center gap-3 rounded-lg px-2 py-1 text-sm hover:bg-slate-50", reason === r.reason && "bg-brand-50")}>
                  <span className="truncate text-slate-800">{NOT_BOOKED_REASONS[r.reason as keyof typeof NOT_BOOKED_REASONS] ?? r.reason}</span>
                  <span className="h-2.5 rounded-r bg-brand-500 group-hover:bg-brand-600" style={{ width: `${Math.max(2, (r.n / maxReason) * 100)}%` }} aria-hidden />
                  <span className="text-right tabular-nums text-slate-700">{r.n.toLocaleString("en-GB")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            {data.total.toLocaleString("en-GB")} call{data.total === 1 ? "" : "s"} scoring {min}–{max}
            {reason && <span className="font-normal text-slate-600"> · {NOT_BOOKED_REASONS[reason as keyof typeof NOT_BOOKED_REASONS]}</span>}
          </h2>
          {reason && (
            <Link href={href({ reason: undefined, page: undefined })} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              Clear reason filter
            </Link>
          )}
        </header>
        {data.rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No opportunities here.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.rows.map((o) => {
              const number = o.direction === "inbound" ? o.from_number : o.to_number;
              return (
                <li key={o.id} className="grid gap-3 px-5 py-4 md:grid-cols-[12rem_minmax(0,1fr)_12rem]">
                  <div className="text-sm">
                    <p className="flex items-center gap-1.5 tabular-nums text-slate-700">
                      {o.direction === "inbound" ? <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" /> : <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />}
                      {formatDateTime(o.started_at, timeZone)}
                    </p>
                    <p className="mt-0.5 font-medium tabular-nums text-slate-900">{number ? <PhoneNumber number={number} label={number} className="font-medium" /> : "—"}</p>
                    <p className="text-xs text-slate-500">{[o.xelion_user_name, o.phone_line_name].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="min-w-0 text-sm">
                    <div className="flex items-start gap-2">
                      <ScoreBadge score={o.opportunity_score} summary={o.opportunity_summary} size="md" withLevel />
                      <p className="text-slate-900">{o.opportunity_summary ?? o.summary}</p>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                      {o.primary_reason && <span className="rounded-md bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700">{NOT_BOOKED_REASONS[o.primary_reason as keyof typeof NOT_BOOKED_REASONS] ?? o.primary_reason}</span>}
                      {o.service_requested && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-1.5 py-0.5 text-violet-800">
                          <Stethoscope className="size-3" aria-hidden /> {o.service_requested}
                        </span>
                      )}
                      {o.location_requested && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-700">
                          <MapPin className="size-3" aria-hidden /> {o.location_requested}
                        </span>
                      )}
                    </div>
                    {o.next_action && <p className="mt-1.5 text-xs font-medium text-brand-800">Next step: {o.next_action}</p>}
                  </div>
                  <div className="flex flex-col items-start gap-1.5 text-sm md:items-end">
                    <Link href={href({ call: o.id })} scroll={false} className="font-semibold text-brand-700 hover:text-brand-800">
                      Call &amp; transcript
                    </Link>
                    {o.lead_id ? (
                      <Link href={`/leads?lead=${o.lead_id}`} className="text-slate-600 hover:text-brand-700">
                        Open lead →
                      </Link>
                    ) : (
                      <span className="text-xs text-slate-400">No open lead – add one from the call</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {data.total > 50 && (
          <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3">
            {page > 1 && (
              <Link href={href({ page: page - 1 })} className={buttonClass("secondary")}>
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={href({ page: page + 1 })} className={buttonClass("secondary")}>
                Next
              </Link>
            )}
          </div>
        )}
      </section>

      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={timeZone} closeHref={href({ call: undefined })} />
        </Suspense>
      )}
    </div>
  );
}
