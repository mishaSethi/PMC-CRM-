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
import { NOT_BOOKED_REASONS, OPPORTUNITY_LEVELS, parseOpportunityLevel, type OpportunityLevel } from "@/modules/analysis/contract";
import { listOpportunities } from "@/modules/analysis/service";
import { PhoneNumber } from "@/components/calls/click-to-call";
import { DateRangePicker } from "@/components/calls/date-range-picker";
import { rangeBounds, rangeLabel, rangeParams } from "@/lib/date-range";
import { pageRange } from "@/lib/date-range-server";
import { todayIn } from "@/lib/dates";

/**
 * Missed opportunities: answered calls that did not lead to a confirmed
 * booking, scored by the AI – all in one list. Each has a priority level from
 * its score (Priority 70+, Medium 40–69, Low 1–39); the filters at the top
 * narrow the list to one level (?level=) and every figure follows them.
 */

const basePath = "/opportunities";

const LEVEL_STYLE: Record<OpportunityLevel | "all", { on: string; value: string }> = {
  all: { on: "border-brand-400 ring-brand-200", value: "text-slate-900" },
  priority: { on: "border-rose-300 ring-rose-200", value: "text-rose-700" },
  medium: { on: "border-amber-300 ring-amber-200", value: "text-amber-700" },
  low: { on: "border-slate-400 ring-slate-200", value: "text-slate-700" },
};

type Props = {
  user: CurrentUser;
  sp: Record<string, string | string[] | undefined>;
  timeZone: string;
};

export async function OpportunitiesView({ user, sp, timeZone }: Props) {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  // The CRM-wide date range: calls made in it (URL, else the one chosen in another module, else the last 30 days).
  const today = todayIn(timeZone);
  const range = await pageRange(sp, { period: "30d" });
  const { start, end } = rangeBounds(range, today, timeZone);
  const periodText = rangeLabel(range);
  const reason = one("reason") && Object.hasOwn(NOT_BOOKED_REASONS, one("reason")!) ? one("reason") : undefined;
  const page = Math.min(100_000, Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1));
  const openCall = one("call")?.slice(0, 40);
  const level = parseOpportunityLevel(one("level"));
  const data = await listOpportunities(user, { level, start, end, reason, page });
  if (!data) return <AccessDenied />;

  const href = (extra: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...rangeParams(range), level, reason, page: page > 1 ? page : undefined, ...extra })) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const maxReason = Math.max(1, ...data.reasons.map((r) => r.n));
  const pages = Math.max(1, Math.ceil(data.total / 50));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <DateRangePicker value={rangeParams(range)} label={periodText} today={today} heading="" />
      </div>

      {/* Priority filters: each opportunity is placed by its AI score; press a level again (or All) to see every record. */}
      <nav aria-label="Filter by priority" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ["all", "All opportunities", "Every missed opportunity, highest priority levels included", data.counts.all],
            ...(Object.entries(OPPORTUNITY_LEVELS) as [OpportunityLevel, (typeof OPPORTUNITY_LEVELS)[OpportunityLevel]][]).map(
              ([k, v]) => [k, `${v.label} · score ${v.min}–${v.max}`, v.description, data.counts[k]] as const,
            ),
          ] as const
        ).map(([key, label, note, value]) => {
          const active = (level ?? "all") === key;
          return (
            <Link
              key={key}
              href={href({ level: key === "all" || active ? undefined : key, page: undefined })}
              aria-current={active ? "true" : undefined}
              title={note}
              className={clsx(
                "min-w-0 rounded-2xl border bg-white p-4 shadow-sm transition hover:border-brand-300 hover:shadow-md",
                active ? clsx("ring-2", LEVEL_STYLE[key].on) : "border-slate-200",
              )}
            >
              <p className="truncate text-xs font-medium text-slate-500">{label}</p>
              <p className={clsx("mt-1 text-3xl font-semibold tracking-tight tabular-nums", LEVEL_STYLE[key].value)}>{value.toLocaleString("en-GB")}</p>
              <p className="mt-1 truncate text-xs text-slate-500">{note}</p>
            </Link>
          );
        })}
      </nav>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">
          Why answered calls did not book ({periodText}{level ? ` · ${OPPORTUNITY_LEVELS[level].label}` : ""})
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          {level ? `Reasons the AI found on the ${OPPORTUNITY_LEVELS[level].label.toLowerCase()} opportunities.` : "All reasons the AI found on answered calls without a confirmed Semble booking."} Click a reason to see those calls.
        </p>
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
            {data.total.toLocaleString("en-GB")} {level ? OPPORTUNITY_LEVELS[level].label.toLowerCase() : "missed"} opportunit{data.total === 1 ? "y" : "ies"}
            <span className="font-normal text-slate-600"> · score {level ? `${OPPORTUNITY_LEVELS[level].min}–${OPPORTUNITY_LEVELS[level].max}` : "1–100"}</span>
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
