import clsx from "clsx";
import { Columns3, List, Search, UserSquare2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LeadBoard, type BoardCard } from "@/components/leads/lead-board";
import { LeadDetail } from "@/components/leads/lead-detail";
import { ScoreBadge } from "@/components/leads/score-badge";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/settings/panel";
import { PageLoader } from "@/components/ui/page-loader";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDate, formatDateTime } from "@/lib/format";
import { resolveScope } from "@/lib/rbac/permissions";
import { NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import {
  LIST_PAGE_SIZE,
  leadsScopeFor,
  listAssignableUsers,
  listLeadsBoard,
  listLeadsList,
  parseLeadFilters,
  stageLabel,
  STAGES,
  type LeadCard,
  type LeadFilters,
} from "@/modules/leads/service";
import { searchAction } from "@/modules/search-tokens/actions";
import { resolveSearch, tokenFor } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "@/components/calls/click-to-call";
import { DateRangePicker } from "@/components/calls/date-range-picker";
import { rangeBounds, rangeLabel, rangeParams } from "@/lib/date-range";
import { pageRange } from "@/lib/date-range-server";
import { todayIn } from "@/lib/dates";

export const metadata: Metadata = { title: "Leads" };

/** Call-list filters that old /leads links used (before Leads became its own module). */
const CALL_FILTER_PARAMS = ["outcome", "recording", "direction", "line"];

export default function LeadsPage({ searchParams }: PageProps<"/leads">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <LeadsRouter searchParams={searchParams} />
    </Suspense>
  );
}

/** /leads?lead=<id> shows one lead; otherwise the board or list. */
async function LeadsRouter({ searchParams }: { searchParams: PageProps<"/leads">["searchParams"] }) {
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const leadId = one("lead");
  if (leadId) {
    const user = await requireUser();
    await io();
    const settings = await getSettings();
    return <LeadDetail id={leadId.slice(0, 40)} openCall={one("call")?.slice(0, 40)} user={user} tz={settings["general.timezone"]} />;
  }
  return <LeadsHome searchParams={searchParams} />;
}

function LeadsHome({ searchParams }: { searchParams: PageProps<"/leads">["searchParams"] }) {
  return (
    <>
      <PageHeader
        title="Leads"
        description="Every missed call becomes a lead (one per caller). Leads move on automatically when the clinic rings back, when the caller is reached, and when a booking appears in Semble – drag a card to change its stage yourself."
        icon={UserSquare2}
      />
      <Suspense fallback={<PageLoader />}>
        <LeadsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const ago = (d: Date, tz: string) => {
  const mins = Math.round((Date.now() - new Date(d).getTime()) / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  if (mins < 7 * 24 * 60) return `${Math.round(mins / 1440)} days ago`;
  return formatDate(d, tz);
};

function toCard(l: LeadCard, tz: string): BoardCard {
  return {
    id: l.id,
    title: l.name ?? l.phone,
    phone: l.phone,
    confirmed: l.detailsSource === "semble",
    service: l.stage === "won" ? null : l.serviceInterest,
    location: l.stage === "won" ? null : l.locationInterest,
    booked: l.stage === "won" ? [l.bookedService, l.bookedLocation].filter(Boolean).join(" · ") || "Booked" : null,
    lostReason: l.stage === "lost" ? l.lostReason : null,
    score: l.stage === "won" || l.stage === "lost" ? null : l.opportunityScore,
    aiSummary: l.aiSummary,
    missedCount: l.missedCount,
    lastCall: ago(l.lastCallAt, tz),
    followUp: l.followUpAt ? formatDate(new Date(`${l.followUpAt}T12:00:00Z`), tz) : null,
    owner: l.ownerName,
  };
}

async function LeadsSection({ searchParams }: { searchParams: PageProps<"/leads">["searchParams"] }) {
  const user = await requireUser();
  // Shows "x min ago", so render per request.
  await io();
  const raw = await searchParams;
  // Old links to the call list (e.g. from Settings → Xelion) go to the Dashboard (which now holds the call analysis).
  if (CALL_FILTER_PARAMS.some((k) => raw[k] !== undefined)) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && k !== "q") p.set(k, v);
    const code = await tokenFor(user.id, typeof raw.q === "string" ? raw.q : undefined);
    if (code) p.set("s", code);
    redirect(`/dashboard?${p}`);
  }
  // Search text is never kept in the URL: ?s=<code> stands for it.
  const { sp, s } = await resolveSearch(user.id, "/leads", raw);
  const scope = leadsScopeFor(user);
  if (!scope) return <AccessDenied />;
  const [settings, owners] = await Promise.all([getSettings(), listAssignableUsers()]);
  const tz = settings["general.timezone"];
  // The CRM-wide date range (URL, else the one chosen in another module, else all time).
  const today = todayIn(tz);
  const range = await pageRange(sp, { period: "all" });
  const f: LeadFilters = { ...parseLeadFilters(sp), ...rangeBounds(range, today, tz) };
  const canEdit = resolveScope(user.permissions, "leads.update") !== null;

  const href = (extra: Partial<Record<keyof LeadFilters | "period" | "from" | "to", string | number | undefined>>) => {
    const p = new URLSearchParams();
    const base = { s, ...rangeParams(range), owner: f.owner, view: f.view === "list" ? "list" : undefined, stage: f.stage, ...extra };
    for (const [k, v] of Object.entries(base)) if (v !== undefined && v !== "") p.set(k, String(v));
    const qs = p.toString();
    return qs ? `/leads?${qs}` : "/leads";
  };

  return (
    <div className="space-y-5">
      <form action={searchAction} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <input type="hidden" name="_path" value="/leads" />
        {f.view === "list" && <input type="hidden" name="view" value="list" />}
        <label className="min-w-56 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search</span>
          <span className="relative mt-1 block">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" aria-hidden />
            <input name="q" defaultValue={f.q} placeholder="Name, phone, email or service" className={clsx(inputClass, "pl-9")} />
          </span>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Owner</span>
          <select name="owner" defaultValue={f.owner ?? ""} className={clsx(inputClass, "mt-1 w-48")}>
            <option value="">Everyone</option>
            <option value="me">My leads</option>
            <option value="unassigned">Unassigned</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        {f.view === "list" && (
          <label>
            <span className="block text-xs font-medium text-slate-600">Stage</span>
            <select name="stage" defaultValue={f.stage ?? ""} className={clsx(inputClass, "mt-1 w-40")}>
              <option value="">All stages</option>
              {STAGES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <DateRangePicker value={rangeParams(range)} label={rangeLabel(range)} today={today} />
        <button className={buttonClass("primary")}>Apply</button>
        <div className="ml-auto inline-flex rounded-lg ring-1 ring-inset ring-slate-300" role="group" aria-label="View">
          <Link href={href({ view: undefined, stage: undefined, page: undefined })} className={clsx("inline-flex items-center gap-1.5 rounded-l-lg px-3 py-2 text-sm font-medium", f.view === "board" ? "bg-brand-600 text-white" : "text-slate-700 hover:bg-slate-50")}>
            <Columns3 className="size-4" aria-hidden /> Board
          </Link>
          <Link href={href({ view: "list", page: undefined })} className={clsx("inline-flex items-center gap-1.5 rounded-r-lg px-3 py-2 text-sm font-medium", f.view === "list" ? "bg-brand-600 text-white" : "text-slate-700 hover:bg-slate-50")}>
            <List className="size-4" aria-hidden /> List
          </Link>
        </div>
      </form>

      {f.view === "board" ? <Board f={f} tz={tz} canEdit={canEdit} user={user} scope={scope} listBase={href({ view: undefined, stage: undefined })} /> : <ListView f={f} tz={tz} user={user} scope={scope} href={href} />}
    </div>
  );
}

async function Board({ f, tz, canEdit, user, scope, listBase }: { f: LeadFilters; tz: string; canEdit: boolean; user: Awaited<ReturnType<typeof requireUser>>; scope: NonNullable<ReturnType<typeof leadsScopeFor>>; listBase: string }) {
  const columns = await listLeadsBoard(user, scope, f);
  return <LeadBoard canEdit={canEdit} listBase={listBase} columns={columns.map((c) => ({ key: c.key, label: c.label, hint: c.hint, total: c.total, cards: c.cards.map((l) => toCard(l, tz)) }))} />;
}

const STAGE_STYLE: Record<string, string> = {
  new: "bg-sky-50 text-sky-700 ring-sky-200",
  attempted: "bg-amber-50 text-amber-800 ring-amber-200",
  contacted: "bg-violet-50 text-violet-700 ring-violet-200",
  follow_up: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  won: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  lost: "bg-slate-50 text-slate-600 ring-slate-200",
};

async function ListView({
  f,
  tz,
  user,
  scope,
  href,
}: {
  f: LeadFilters;
  tz: string;
  user: Awaited<ReturnType<typeof requireUser>>;
  scope: NonNullable<ReturnType<typeof leadsScopeFor>>;
  href: (extra: Partial<Record<keyof LeadFilters, string | number | undefined>>) => string;
}) {
  const { rows, total } = await listLeadsList(user, scope, f);
  // "View Semble Profile" only for users allowed to see Semble data.
  const showSemble = can(user, "semble.read");
  const pages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {rows.length === 0 ? (
        <p className="p-8 text-center text-sm text-slate-500">No leads match.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Lead</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Service / location</th>
                <th className="px-4 py-3">Opportunity</th>
                <th className="px-4 py-3">Missed</th>
                <th className="px-4 py-3">Last call</th>
                <th className="px-4 py-3">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((l) => (
                <tr key={l.id} className="align-top hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <Link href={`/leads?lead=${l.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                      {l.name ?? l.phone}
                    </Link>
                    {l.name ? (
                      <p className="text-xs">
                        <PhoneNumber number={l.phone} label={l.phone} />
                      </p>
                    ) : (
                      <PhoneNumber number={l.phone} iconOnly className="ml-1.5 align-middle" />
                    )}
                    {showSemble && <SembleProfileLink patientId={l.patientSembleId} />}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", STAGE_STYLE[l.stage])}>{stageLabel(l.stage)}</span>
                    {l.stage === "lost" && l.lostReason && <p className="mt-1 text-xs text-slate-500">{NOT_BOOKED_REASONS[l.lostReason as keyof typeof NOT_BOOKED_REASONS] ?? l.lostReason}</p>}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {l.stage === "won" ? [l.bookedService, l.bookedLocation].filter(Boolean).join(" · ") || "Booked" : [l.serviceInterest, l.locationInterest].filter(Boolean).join(" · ") || <span className="text-slate-400">—</span>}
                  </td>
                  <td className="max-w-xs px-4 py-3">
                    {l.opportunityScore !== null && l.stage !== "won" ? (
                      <div className="flex items-start gap-2">
                        <ScoreBadge score={l.opportunityScore} summary={l.aiSummary} size="md" />
                        <span className="line-clamp-2 text-xs text-slate-600">{l.aiSummary}</span>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-slate-700">{l.missedCount}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{formatDateTime(l.lastCallAt, tz)}</td>
                  <td className="px-4 py-3 text-slate-700">{l.ownerName ?? <span className="text-slate-400">Unassigned</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > 0 && (
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
          <span>
            {((f.page - 1) * LIST_PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(f.page * LIST_PAGE_SIZE, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} leads
          </span>
          <div className="flex gap-2">
            {f.page > 1 && (
              <Link href={href({ page: f.page - 1 })} className={buttonClass("secondary")}>
                Previous
              </Link>
            )}
            {f.page < pages && (
              <Link href={href({ page: f.page + 1 })} className={buttonClass("secondary")}>
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
