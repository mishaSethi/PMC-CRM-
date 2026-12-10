import clsx from "clsx";
import {
  Activity,
  CalendarCheck,
  Database,
  type LucideIcon,
  MapPin,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  Plug,
  Target,
  Users,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ActivityChart } from "@/components/dashboard/activity-chart";
import { PageLoader } from "@/components/ui/page-loader";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { can, requireUser } from "@/lib/auth/dal";
import { getEnv } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { callsScope } from "@/modules/calls/service";
import { getDashboardFigures, parseRange, PRIORITY_OPPORTUNITY_DAYS, RANGES, type Range } from "@/modules/dashboard/service";
import { getSettings } from "@/modules/settings/service";
import { getSetupStatus } from "@/modules/system/setup-status";
import { PhoneNumber } from "@/components/calls/click-to-call";

export const metadata: Metadata = { title: "Dashboard" };

/* ---------- summary cards ---------- */

type SummaryKey = "total" | "answered" | "missed" | "priority" | "booked";
const SUMMARY: { label: string; icon: LucideIcon; key: SummaryKey; href: string }[] = [
  { label: "Total calls", icon: PhoneCall, key: "total", href: "/calls/analysis" },
  { label: "Answered calls", icon: PhoneIncoming, key: "answered", href: "/calls/analysis?direction=inbound&outcome=answered" },
  { label: "Missed calls", icon: PhoneMissed, key: "missed", href: "/calls/missed" },
  // Priority missed opportunities: answered calls that did not book, AI score 70+ (same as that page).
  { label: "Priority missed opportunities", icon: Target, key: "priority", href: "/opportunities/priority" },
  { label: "Appointments booked", icon: CalendarCheck, key: "booked", href: "/calls" },
];

function SummaryCard({ label, icon: Icon, value, note, href }: { label: string; icon: LucideIcon; value?: number; note: string; href?: string }) {
  const body = (
    <>
      <div className="flex items-center gap-2">
        <Icon className={"size-4 shrink-0 text-brand-600"} aria-hidden />
        <p className="truncate text-sm font-medium text-slate-600" title={label}>
          {label}
        </p>
      </div>
      {value === undefined ? (
        <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-300" aria-label="No data yet">
          —
        </p>
      ) : (
        <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-slate-900">{value.toLocaleString("en-GB")}</p>
      )}
      <p className="mt-0.5 truncate text-xs text-slate-500">{note}</p>
    </>
  );
  return href ? (
    <Link
      href={href}
      className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand-600"
    >
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">{body}</div>
  );
}

/* ---------- generic card + empty state ---------- */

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

function EmptyState({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-slate-100">
        <Icon className="size-5 text-slate-400" aria-hidden />
      </span>
      <p className="mt-3 max-w-xs text-sm text-slate-500">{text}</p>
    </div>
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
  return <GreetingShell date={" "}>Dashboard</GreetingShell>;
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

const fmt = (n: number) => n.toLocaleString("en-GB");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

/** Every figure below comes from the calls imported from Xelion, limited to what the user may see. */
async function LiveFigures({ searchParams }: { searchParams: PageProps<"/dashboard">["searchParams"] }) {
  await connection();
  const [user, sp, settings] = await Promise.all([requireUser(), searchParams, getSettings()]);
  const scope = callsScope(user);
  if (!scope) {
    return (
      <div className="mb-8 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        You do not have access to call figures.
      </div>
    );
  }
  const tz = settings["general.timezone"];
  const range: Range = parseRange(sp.range);
  const r = RANGES[range];
  const { summary, activity, locations, staff, missed, priority } = await getDashboardFigures(user.id, scope, range, tz);
  // Bookings come from Semble, so only users who may see Semble data get the figure.
  const seesBookings = can(user, "semble.read");
  const values: Record<SummaryKey, number | undefined> = {
    total: summary.total,
    answered: summary.answered,
    missed: summary.missed,
    priority,
    booked: seesBookings ? summary.booked : undefined,
  };
  const notes: Record<SummaryKey, string> = {
    total: `${fmt(summary.incoming)} in · ${fmt(summary.outgoing)} out`,
    answered: `${pct(summary.answered, summary.incoming)} of incoming`,
    missed: `${pct(summary.missed, summary.incoming)} of incoming`,
    priority: `Didn't book, AI score 70+ · last ${PRIORITY_OPPORTUNITY_DAYS} days`,
    booked: seesBookings ? `${pct(summary.booked, summary.total)} of calls` : "No access to Semble",
  };
  const maxLoc = Math.max(1, ...locations.map((l) => l.incoming));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          {r.description} · {fmt(summary.today)} calls today · {fmt(summary.uniqueCallers)} unique callers ·{" "}
          {fmt(summary.withRecording)} recordings
        </p>
        <nav className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium" aria-label="Time range">
          {(Object.keys(RANGES) as Range[]).map((k) => (
            <Link
              key={k}
              href={k === "day" ? "/dashboard" : `/dashboard?range=${k}`}
              aria-current={k === range ? "page" : undefined}
              className={clsx("rounded-md px-2.5 py-1", k === range ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}
            >
              {RANGES[k].label}
            </Link>
          ))}
        </nav>
      </div>

      <section aria-label="Summary" className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {SUMMARY.map((s) => (
          <SummaryCard
            key={s.label}
            label={s.label}
            icon={s.icon}
            href={s.key === "booked" && !seesBookings ? undefined : s.href}
            value={values[s.key]}
            note={notes[s.key]}
          />
        ))}
      </section>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card title={`Incoming calls – ${r.description.toLowerCase()}`} icon={Activity} className="lg:col-span-2">
          {summary.total === 0 ? (
            <EmptyState icon={Activity} text="No calls in this period." />
          ) : (
            <ActivityChart data={activity} unit={r.unit} />
          )}
        </Card>

        <Card title="Incoming calls by location" icon={MapPin}>
          {locations.length === 0 ? (
            <EmptyState icon={MapPin} text="No calls in this period." />
          ) : (
            <ul className="-mx-2 max-h-72 space-y-0.5 overflow-y-auto">
              {locations.map((l) => (
                <li key={l.name}>
                  <Link href={`/calls/analysis?line=${encodeURIComponent(l.name)}`} className="group block rounded-lg px-2 py-1.5 transition hover:bg-slate-50">
                    <div className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="truncate font-medium text-slate-700 group-hover:text-brand-700">{l.name}</span>
                      <span className="shrink-0 tabular-nums">
                        <span className="font-semibold text-slate-900">{fmt(l.incoming)}</span>
                        <span className="text-slate-400"> · </span>
                        <span className={l.missed > 0 ? "text-rose-600" : "text-slate-400"}>{fmt(l.missed)} missed</span>
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(1, (l.incoming / maxLoc) * 100)}%` }} aria-hidden />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mb-8 grid gap-6 md:grid-cols-2">
        <Card title="Staff handling calls" icon={Users} action={<Link href="/staff" className="text-xs font-medium text-brand-700">All staff</Link>}>
          {staff.length === 0 ? (
            <EmptyState icon={Users} text="No calls in this period." />
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  <th className="pb-2 font-medium">Xelion user</th>
                  <th className="pb-2 text-right font-medium">Answered</th>
                  <th className="pb-2 text-right font-medium">Outgoing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staff.map((u) => (
                  <tr key={u.ref}>
                    <td className="py-2 text-slate-800">{u.name ?? <span className="text-slate-500">(no name, id {u.ref})</span>}</td>
                    <td className="py-2 text-right tabular-nums text-slate-700">{fmt(u.answered)}</td>
                    <td className="py-2 text-right tabular-nums text-slate-700">{fmt(u.outgoing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Latest missed calls" icon={PhoneMissed} action={<Link href="/calls/missed" className="text-xs font-medium text-brand-700">View all</Link>}>
          {missed.length === 0 ? (
            <EmptyState icon={PhoneMissed} text="No missed calls." />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {missed.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <span>
                    <span className="font-medium tabular-nums text-slate-900">{m.fromNumber ? <PhoneNumber number={m.fromNumber} label={m.fromNumber} className="font-medium" /> : "Withheld"}</span>
                    {m.line && <span className="ml-2 text-xs text-slate-500">{m.line}</span>}
                  </span>
                  <span className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(m.startedAt, tz)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <>
      {/* New calls are imported every couple of minutes; keep the figures current while the page is open. */}
      <AutoRefresh seconds={60} />
      <Suspense fallback={<GreetingFallback />}>
        <Greeting />
      </Suspense>

      <Suspense fallback={<PageLoader />}>
        <LiveFigures searchParams={props.searchParams} />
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
