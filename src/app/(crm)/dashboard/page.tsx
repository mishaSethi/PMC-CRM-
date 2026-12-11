import clsx from "clsx";
import { Database, type LucideIcon, Plug } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CallsView } from "@/components/calls/calls-view";
import { DashboardOverview } from "@/components/dashboard/dashboard-overview";
import { PageLoader } from "@/components/ui/page-loader";
import { requireUser } from "@/lib/auth/dal";
import { withStoredRange } from "@/lib/date-range-server";
import { getEnv } from "@/lib/env";
import { callsScope, parseCallFilters } from "@/modules/calls/service";
import { resolveSearch } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { getSetupStatus } from "@/modules/system/setup-status";

export const metadata: Metadata = { title: "Dashboard" };

/* ---------- generic card ---------- */

function Card({
  title,
  icon: Icon,
  className,
  children,
  action,
}: {
  title: string;
  icon: LucideIcon;
  className?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    // min-w-0: as a grid item the card may shrink below its content's width, so a wide chart cannot push the page sideways on a phone.
    <section className={clsx("min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Icon className="size-4 text-slate-400" aria-hidden />
          {title}
        </h2>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

/* ---------- setup status (live from the database) ---------- */

const PROCESSOR_LABEL: Record<string, string> = {
  not_reviewed: "Not reviewed",
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
};

function StatusPill({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
        ok ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-slate-50 text-slate-600 ring-slate-200",
      )}
    >
      <span className={clsx("size-1.5 rounded-full", ok ? "bg-emerald-500" : "bg-slate-400")} aria-hidden />
      {children}
    </span>
  );
}

async function SetupStatusPanel() {
  await connection();
  await requireUser();
  const s = await getSetupStatus();

  if (!s.databaseConnected) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        Cannot reach the database. Check that the <strong>pmc-crm-database</strong> container is running in
        Docker Desktop.
      </div>
    );
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card title="Foundation" icon={Database}>
        <dl className="divide-y divide-slate-100 text-sm">
          <div className="flex items-center justify-between py-2.5 first:pt-0">
            <dt className="text-slate-600">Database</dt>
            <dd>
              <StatusPill ok>Connected</StatusPill>
            </dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-600">System roles</dt>
            <dd className="font-semibold text-slate-900">{s.systemRoles}</dd>
          </div>
          <div className="flex items-center justify-between py-2.5 last:pb-0">
            <dt className="text-slate-600">Retention policies approved</dt>
            <dd className="font-semibold text-slate-900">
              {s.retention.approved} of {s.retention.total}
            </dd>
          </div>
        </dl>
      </Card>

      <Card title="External services" icon={Plug}>
        <ul className="divide-y divide-slate-100 text-sm">
          {s.processors.map((p) => (
            <li key={p.key} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="font-medium text-slate-800">{p.name}</span>
              <span className="flex flex-wrap justify-end gap-2">
                <StatusPill ok={p.status === "approved"}>{PROCESSOR_LABEL[p.status] ?? p.status}</StatusPill>
                <StatusPill ok={p.enabledByEnvironment}>{p.enabledByEnvironment ? "On" : "Off"}</StatusPill>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-slate-500">
          No data is exchanged until a service is approved and switched on.
        </p>
      </Card>
    </div>
  );
}

/* ---------- page ---------- */

/** Greeting for the signed-in user, using the clinic's time zone for the time of day and date. */
async function Greeting() {
  await connection();
  const [user, settings] = await Promise.all([requireUser(), getSettings()]);
  const timeZone = settings["general.timezone"];
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
  const part = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const first = user.name.trim().split(/\s+/)[0] ?? "";
  const firstName = first.charAt(0).toLocaleUpperCase("en-GB") + first.slice(1);
  const today = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone }).format(now);

  return (
    <GreetingShell date={today} live={getEnv().XELION_ENABLED}>
      Good {part}, <span className="text-brand-700">{firstName}</span>
    </GreetingShell>
  );
}

function GreetingFallback() {
  return <GreetingShell date={" "}>Dashboard</GreetingShell>;
}

function GreetingShell({ date, live, children }: { date: string; live?: boolean; children: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3 border-l-4 border-brand-500 pl-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{date}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{children}</h1>
      </div>
      {live !== undefined && (
        <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
          <span className="relative flex size-2" aria-hidden>
            {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-400 opacity-60" />}
            <span className={clsx("relative inline-flex size-2 rounded-full", live ? "bg-brand-500" : "bg-slate-300")} />
          </span>
          {live ? "Live from Xelion" : "Xelion sync off"}
        </span>
      )}
    </header>
  );
}

/**
 * The filters, every CRM figure for the matching calls (the former Call Analysis
 * merged with the dashboard's own figures) and the call / staff member popups.
 * Every figure comes from the calls imported from Xelion, limited to what the user may see.
 */
async function DashboardSection({ searchParams }: { searchParams: PageProps<"/dashboard">["searchParams"] }) {
  const user = await requireUser();
  const scope = callsScope(user);
  if (!scope) {
    return (
      <div className="mb-8 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        You do not have access to call figures.
      </div>
    );
  }
  const [raw, settings] = await Promise.all([searchParams, getSettings()]);
  // Search text is never kept in the URL: ?s=<code> stands for it.
  const { sp, s } = await resolveSearch(user.id, "/dashboard", raw);
  // The CRM-wide date range (URL, else the one chosen in another module, else the last 30 days).
  const filters = parseCallFilters(await withStoredRange(sp));
  const timeZone = settings["general.timezone"];
  // Staff member details popup (?member=<Xelion user>) and call popup (?call=), keeping the page's filters.
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const kept = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (k !== "member" && k !== "call" && one(v)) kept.set(k, one(v)!);
  const link = (extra: Record<string, string>) => {
    const p = new URLSearchParams(kept);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    const q = p.toString();
    return q ? `/dashboard?${q}` : "/dashboard";
  };
  const member = one(raw.member)?.slice(0, 80) || undefined;
  return (
    <div className="mb-10">
      <CallsView
        user={user}
        scope={scope}
        filters={filters}
        timeZone={timeZone}
        basePath="/dashboard"
        search={s}
        hideList
        openCall={one(sp.call)?.slice(0, 40) || undefined}
        insights={
          <Suspense fallback={<OverviewSkeleton />}>
            <DashboardOverview
              user={user}
              scope={scope}
              filters={filters}
              timeZone={timeZone}
              search={s}
              openMember={member}
              memberHref={(ref) => link(ref ? { member: ref } : {})}
              callHref={(id) => link({ call: id })}
            />
          </Suspense>
        }
      />
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-100" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-5">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-100 xl:col-span-3" />
        <div className="h-96 animate-pulse rounded-2xl bg-slate-100 xl:col-span-2" />
      </div>
    </div>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <>
      <Suspense fallback={<GreetingFallback />}>
        <Greeting />
      </Suspense>

      {/* Calls are imported every couple of minutes; the figures refresh themselves while the page is open. */}
      <Suspense fallback={<PageLoader />}>
        <DashboardSection searchParams={props.searchParams} />
      </Suspense>

      {/* Setup status */}
      <div className="mb-4">
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">Setup status</h2>
        <p className="mt-0.5 text-sm text-slate-600">Live configuration from the database.</p>
      </div>
      <Suspense fallback={<div className="h-48 animate-pulse rounded-2xl bg-slate-100" />}>
        <SetupStatusPanel />
      </Suspense>
    </>
  );
}
