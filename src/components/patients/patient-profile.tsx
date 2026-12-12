import clsx from "clsx";
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  Cake,
  FileText,
  Hospital,
  Inbox,
  Lightbulb,
  type LucideIcon,
  Mail,
  MapPin,
  Phone,
  PhoneMissed,
  Sparkles,
  Stethoscope,
  Target,
  UserRound,
  Users,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PhoneNumber } from "@/components/calls/click-to-call";
import { ScoreBadge } from "@/components/leads/score-badge";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";
import { ageOn, bookingStatus, formatDob } from "@/components/semble/format";
import { PatientId } from "@/components/semble/patient-id";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { ActionButton } from "@/components/ui/action-button";
import { todayIn } from "@/lib/dates";
import { formatDate, formatDateTime, formatGbp } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import { COMPETITOR_KINDS } from "@/modules/competitors/contract";
import { INTENTS, NOT_BOOKED_REASONS } from "@/modules/analysis/contract";
import { refreshPatientFromSembleAction } from "@/modules/patients/actions";
import { isMissedOpportunity, monthlyActivity, profileStats, type PatientProfile, type ProfileCall } from "@/modules/patients/profile";

/**
 * The patient profile page (see modules/patients/profile): who the person is,
 * a small dashboard of their figures, then their bookings, calls, enquiries,
 * missed opportunities and what the AI found on their calls. Every value comes
 * from the CRM's copies of Semble and Xelion and the AI analysis already made;
 * anything not on file is shown as not on file, never filled in.
 */

const fmt = (n: number) => n.toLocaleString("en-GB");
const CALLS_COLOR = "#6a4ce2";
const BOOKINGS_COLOR = "#f47230";

export function PatientProfileView({ profile: p, timeZone, callHref }: { profile: PatientProfile; timeZone: string; callHref: (id: string) => string }) {
  const now = p.asOf;
  const s = profileStats(p, now);
  const pt = p.patient;
  // Name: Semble's record; otherwise what an enquiry or a call recorded (labelled as such), never made up.
  const leadName = p.leads.find((l) => l.name)?.name ?? null;
  const saidName = p.calls.find((c) => c.ai?.nameSaid)?.ai?.nameSaid ?? null;
  const name = pt ? [pt.title, pt.fullName].filter(Boolean).join(" ") : (leadName ?? saidName);
  const nameSource = pt ? null : leadName ? "From the lead" : saidName ? "Said on a call" : null;
  const saidDob = !pt ? (p.calls.find((c) => c.ai?.dobSaid)?.ai?.dobSaid ?? null) : null;
  const saidEmail = !pt ? (p.calls.find((c) => c.ai?.emailSaid)?.ai?.emailSaid ?? null) : null;
  const dob = pt?.dob ?? saidDob;
  const age = ageOn(dob, todayIn(timeZone, now));
  const email = pt?.email ?? saidEmail;
  const initials = (name ?? "")
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

  const sections = [
    { id: "overview", label: "Overview" },
    ...(p.access.semble ? [{ id: "bookings", label: `Bookings (${fmt(s.bookings.total + s.bookings.cancelled)})` }] : []),
    ...(p.access.calls ? [{ id: "calls", label: `Calls (${fmt(s.calls.total)})` }] : []),
    ...(p.access.calls || p.access.leads ? [{ id: "enquiries", label: "Enquiries & opportunities" }] : []),
    ...(p.access.calls ? [{ id: "insights", label: "AI insights" }] : []),
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start gap-5 p-6">
          <span className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-xl font-semibold text-brand-700 ring-1 ring-inset ring-brand-100">
            {initials || <UserRound className="size-7" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{name ?? "Unknown caller"}</h1>
              {pt ? <Tag tone="brand">Semble patient</Tag> : <Tag tone="slate">Not in Semble</Tag>}
              <EngagementTag level={s.engagement.level} label={s.engagement.label} reason={s.engagement.reason} />
              {pt?.archived && <Tag tone="amber">Archived in Semble</Tag>}
              {pt?.deceased && <Tag tone="slate">Deceased</Tag>}
            </div>
            {nameSource && <p className="mt-0.5 text-xs text-slate-500">Name {nameSource.toLowerCase()} – not checked against Semble</p>}
            {!name && <p className="mt-0.5 text-xs text-slate-500">No name on file for this number.</p>}
            {pt && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <PatientId id={pt.sembleId} />
                <SembleProfileLink patientId={pt.sembleId} />
              </div>
            )}
          </div>
          {pt && (
            <div className="w-full sm:w-auto">
              <ActionButton action={refreshPatientFromSembleAction.bind(null, pt.sembleId)} label="Refresh from Semble" pendingText="Reading Semble…" variant="secondary" />
              <p className="mt-1 text-[11px] text-slate-500">Last read from Semble {formatDateTime(pt.lastSyncedAt, timeZone)}</p>
            </div>
          )}
        </div>
        <dl className="grid gap-x-6 gap-y-4 border-t border-slate-100 px-6 py-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Field icon={Phone} label={p.numbers.length > 1 ? "Phone numbers" : "Phone number"}>
            {p.numbers.length === 0 ? (
              <None />
            ) : (
              p.numbers.map((n) => (
                <span key={n} className="block">
                  <PhoneNumber number={n} label={ukNumber(n)} profile={false} className="font-medium" />
                  {pt?.phones.find((ph) => ph.number === n)?.type && <span className="ml-1.5 text-xs text-slate-500">{pt.phones.find((ph) => ph.number === n)!.type}</span>}
                </span>
              ))
            )}
          </Field>
          <Field icon={Mail} label="Email address" note={!pt && email ? "Said on a call" : undefined}>
            {email ? (
              <a href={`mailto:${email}`} className="break-all font-medium text-brand-700 hover:underline">
                {email}
              </a>
            ) : (
              <None />
            )}
          </Field>
          <Field icon={Cake} label="Date of birth" note={!pt && dob ? "Said on a call" : undefined}>
            {dob ? (
              <span className="font-medium text-slate-900">
                {formatDob(dob)}
                {age !== null && <span className="font-normal text-slate-500"> · age {age}</span>}
              </span>
            ) : (
              <None />
            )}
          </Field>
          <Field icon={MapPin} label="Address">
            {pt?.address ? <span className="text-slate-800">{pt.address}</span> : <None />}
          </Field>
        </dl>
        {p.sharedWith.length > 0 && (
          <div className="flex items-start gap-2 border-t border-amber-100 bg-amber-50/60 px-6 py-3 text-sm text-amber-900">
            <Users className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              {pt ? "This number is also on " : "This number is on "}
              {p.sharedWith.length} {pt ? "other " : ""}Semble patient record{p.sharedWith.length === 1 ? "" : "s"}:{" "}
              {p.sharedWith.map((o, i) => (
                <span key={o.id}>
                  {i > 0 && ", "}
                  <Link href={`/patients/profile?p=${o.id}`} className="font-medium underline hover:text-amber-950">
                    {o.name}
                  </Link>
                </span>
              ))}
              . Calls on a shared number may be from any of them, so they are shown on each profile.
            </p>
          </div>
        )}
      </section>

      {/* Section links */}
      <nav aria-label="Profile sections" className="sticky top-0 z-20 -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white/90 p-1 shadow-sm backdrop-blur">
        {sections.map((x) => (
          <a key={x.id} href={`#${x.id}`} className="whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900">
            {x.label}
          </a>
        ))}
      </nav>

      {/* Overview dashboard */}
      <Section id="overview" title="Overview" description="This person's figures across calls, bookings and enquiries, all dates.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          {p.access.calls && <Kpi icon={Phone} label="Total calls" value={fmt(s.calls.total)} note={`${fmt(s.calls.incoming)} in · ${fmt(s.calls.outgoing)} out`} href="#calls" />}
          {p.access.calls && <Kpi icon={PhoneMissed} label="Missed calls" value={fmt(s.calls.missed)} tone={s.calls.missed ? "rose" : undefined} note={s.calls.missedNotReturned ? `${fmt(s.calls.missedNotReturned)} not answered since` : "All followed by an answered call"} href="#calls" />}
          {p.access.semble && <Kpi icon={CalendarCheck} label="Total bookings" value={pt ? fmt(s.bookings.total) : "—"} tone="brand" note={pt ? "Not cancelled, in Semble" : "Not a Semble patient"} href="#bookings" />}
          {p.access.semble && <Kpi icon={CalendarCheck} label="Completed" value={pt ? fmt(s.bookings.completed) : "—"} tone="emerald" note="Appointment date passed" title="Appointments whose date has passed and that were not cancelled in Semble (Semble does not send attendance)" />}
          {p.access.semble && <Kpi icon={CalendarX} label="Cancelled" value={pt ? fmt(s.bookings.cancelled) : "—"} note="Cancelled in Semble" />}
          {p.access.semble && <Kpi icon={CalendarClock} label="Upcoming" value={pt ? fmt(s.bookings.upcoming) : "—"} tone={s.bookings.upcoming ? "sky" : undefined} note={s.bookings.next ? formatDateTime(s.bookings.next.startsAt, timeZone) : "None booked"} />}
          {p.access.calls && <Kpi icon={Target} label="Missed opportunities" value={fmt(s.opportunities.length)} tone={s.opportunities.length ? "amber" : undefined} note="Answered, AI-scored, not booked" href="#enquiries" />}
          <Kpi icon={Activity} label="Last interaction" value={s.daysSince === null ? "—" : s.daysSince === 0 ? "Today" : `${fmt(s.daysSince)}d ago`} note={s.last ? formatDate(s.last, timeZone) : "No calls or bookings"} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Activity in the last 12 months" icon={Activity} className="lg:col-span-2">
            <ActivityBars months={monthlyActivity(p, timeZone, now)} showCalls={p.access.calls} showBookings={!!pt} />
          </Card>
          <Card title="Engagement" icon={Sparkles}>
            <p className="flex items-center gap-2">
              <EngagementTag level={s.engagement.level} label={s.engagement.label} reason={s.engagement.reason} />
              <span className="text-xs text-slate-500">{s.engagement.reason}</span>
            </p>
            <dl className="mt-3 divide-y divide-slate-100 text-sm">
              <Row label="First contact">{s.first ? formatDate(s.first, timeZone) : <None />}</Row>
              <Row label="Last interaction">{s.last ? formatDateTime(s.last, timeZone) : <None />}</Row>
              <Row label="Calls and bookings, last 90 days">{fmt(s.recent90)}</Row>
              {pt && <Row label="Last appointment">{s.bookings.lastVisit ? formatDate(s.bookings.lastVisit.startsAt, timeZone) : <None />}</Row>}
              {pt && <Row label="Next appointment">{s.bookings.next ? formatDateTime(s.bookings.next.startsAt, timeZone) : <None />}</Row>}
              {pt && (
                <Row label="Completed appointments value" title="Sum of the appointment prices in Semble for appointments whose date has passed (list price, not payments)">
                  {formatGbp(s.bookings.value) ?? "£0.00"}
                </Row>
              )}
              {p.access.leads && <Row label="Enquiries (leads)">{fmt(s.enquiries)}</Row>}
            </dl>
          </Card>
        </div>
      </Section>

      {/* Bookings */}
      {p.access.semble && (
        <Section id="bookings" title="Booking history" description="Every booking for this patient in the CRM's copy of Semble (checked for changes every minute), newest first.">
          {!pt ? (
            <Empty icon={CalendarCheck} text={p.sharedWith.length ? "Open one of the Semble patients above to see their bookings." : "No Semble patient has this phone number, so there are no bookings to show."} />
          ) : p.bookings.length === 0 ? (
            <Empty icon={CalendarCheck} text="No bookings in Semble for this patient." />
          ) : (
            <TableCard>
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3">Appointment</th>
                  <th className="px-4 py-3">Service</th>
                  <th className="px-4 py-3">Practitioner</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3 text-right">Price</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Booked on</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {p.bookings.map((b) => {
                  // Past and not cancelled (payment not pending or failed): completed. Semble does not send attendance.
                  const st = !b.deleted && b.startsAt < now && !["pending", "processing", "failed"].includes(b.status ?? "") ? { label: "Completed", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" } : bookingStatus(b);
                  return (
                    <tr key={b.id} className={clsx("align-top", b.deleted && "text-slate-500")}>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className={clsx("font-medium tabular-nums", b.deleted ? "text-slate-500 line-through" : "text-slate-900")}>{formatDateTime(b.startsAt, timeZone)}</span>
                        {b.durationMin ? <span className="block text-xs text-slate-500">{b.durationMin} min</span> : null}
                      </td>
                      <td className="min-w-48 px-4 py-3 text-slate-800">
                        {b.title ?? <None />}
                        {b.reference && <span className="block text-xs text-slate-500">Ref. {b.reference}</span>}
                      </td>
                      <td className="px-4 py-3">{b.doctor ?? <None />}</td>
                      <td className="px-4 py-3">{b.location ?? <None />}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatGbp(b.price) ?? <None />}</td>
                      <td className="px-4 py-3">
                        <BookingSourceBadge booking={b} showUnknown unknownText="Not recorded" />
                      </td>
                      <td className="px-4 py-3">
                        <span className={clsx("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", st.className)}>{st.label}</span>
                        {b.deleted && b.cancellationReason && <span className="mt-0.5 block max-w-48 text-xs text-slate-500">{b.cancellationReason}</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">{b.bookedAt ? formatDateTime(b.bookedAt, timeZone) : <None />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </TableCard>
          )}
        </Section>
      )}

      {/* Calls */}
      {p.access.calls && (
        <Section
          id="calls"
          title="Call history"
          description={`Every call with ${p.numbers.length > 1 ? "these numbers" : "this number"} from Xelion, newest first${s.calls.total > s.calls.shown ? ` (latest ${fmt(s.calls.shown)} of ${fmt(s.calls.total)})` : ""}. Open a call for its recording, transcript and AI notes.`}
        >
          {p.calls.length === 0 ? (
            <Empty icon={Phone} text="No calls with this number in the CRM." />
          ) : (
            <TableCard>
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3">Date &amp; time</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Handled by</th>
                  <th className="px-4 py-3">Line</th>
                  <th className="px-4 py-3">What happened (AI)</th>
                  <th className="px-4 py-3">Call</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {p.calls.map((c) => (
                  <tr key={c.id} className="align-top hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="flex items-center gap-1.5 tabular-nums text-slate-800">
                        {c.direction === "inbound" ? <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" /> : <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />}
                        {formatDateTime(c.startedAt, timeZone)}
                      </span>
                      {p.numbers.length > 1 && c.number && <span className="ml-5.5 block text-xs text-slate-500">{ukNumber(c.number)}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <Outcome call={c} />
                      {c.booked && <span className="mt-1 block text-xs font-medium text-emerald-700">Booking followed</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">{duration(c.durationSec)}</td>
                    <td className="px-4 py-3 text-slate-700">{c.handledBy ?? <None />}</td>
                    <td className="px-4 py-3 text-slate-700">{c.line ?? <None />}</td>
                    <td className="min-w-72 max-w-xl px-4 py-3">
                      {c.ai?.summary ? (
                        <>
                          <p className="line-clamp-2 text-slate-800" title={c.ai.summary}>
                            {c.ai.summary}
                          </p>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            {c.ai.score !== null && c.ai.score > 0 && !c.booked && <ScoreBadge score={c.ai.score} />}
                            {c.ai.service && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{c.ai.service}</span>}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">{c.transcribed ? "Not analysed yet" : "No transcript"}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Link href={callHref(c.id)} scroll={false} replace className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-200 hover:bg-brand-50">
                        <FileText className="size-3" aria-hidden />
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableCard>
          )}
        </Section>
      )}

      {/* Enquiries & opportunities */}
      {(p.access.calls || p.access.leads) && (
        <Section id="enquiries" title="Enquiries & missed opportunities" description="Leads opened for this number, and answered calls the AI scored as a chance to book where no booking followed.">
          <div className="grid gap-6 lg:grid-cols-2">
            {p.access.leads && (
              <Card title={`Enquiries (${fmt(p.leads.length)})`} icon={Inbox}>
                {p.leads.length === 0 ? (
                  <p className="text-sm text-slate-500">No leads for this number.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {p.leads.map((l) => (
                      <li key={l.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/leads?lead=${l.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-700 hover:underline">
                            {l.serviceInterest ?? "Enquiry"}
                          </Link>
                          <Tag tone={l.stage === "won" ? "emerald" : l.stage === "lost" ? "slate" : "brand"}>{l.stageLabel}</Tag>
                          {l.score !== null && l.stage !== "won" && <ScoreBadge score={l.score} />}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatDate(l.firstCallAt, timeZone)} – {formatDate(l.lastCallAt, timeZone)}
                          {l.missedCount > 0 && ` · ${l.missedCount} missed call${l.missedCount === 1 ? "" : "s"}`}
                          {l.owner && ` · ${l.owner}`}
                        </p>
                        {l.summary && <p className="mt-1 text-sm text-slate-700">{l.summary}</p>}
                        {l.nextAction && l.stage !== "won" && l.stage !== "lost" && (
                          <p className="mt-1 text-xs text-brand-800">
                            <span className="font-semibold">Next step:</span> {l.nextAction}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
            {p.access.calls && (
              <Card title={`Missed opportunities (${fmt(s.opportunities.length)})`} icon={Target}>
                {s.opportunities.length === 0 ? (
                  <p className="text-sm text-slate-500">No answered calls that could still lead to a booking.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {s.opportunities.map((c) => (
                      <li key={c.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <ScoreBadge score={c.ai!.score} withLevel />
                          <Link href={callHref(c.id)} scroll={false} replace className="text-sm font-medium text-slate-900 hover:text-brand-700 hover:underline">
                            {formatDateTime(c.startedAt, timeZone)}
                          </Link>
                          {c.ai!.service && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{c.ai!.service}</span>}
                        </div>
                        {c.ai!.reason && <p className="mt-1 text-xs text-slate-600">Not booked: {NOT_BOOKED_REASONS[c.ai!.reason as keyof typeof NOT_BOOKED_REASONS] ?? c.ai!.reason}</p>}
                        {c.ai!.nextAction && (
                          <p className="mt-1 text-xs text-brand-800">
                            <span className="font-semibold">Suggested:</span> {c.ai!.nextAction}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
          </div>
        </Section>
      )}

      {/* AI insights */}
      {p.access.calls && (
        <Section id="insights" title="AI insights" description="What the AI found in this person's call transcripts. Taken from the analysis already made for each call; nothing new is sent to the AI to build this page.">
          <Insights profile={p} stats={s} timeZone={timeZone} callHref={callHref} />
        </Section>
      )}
    </div>
  );
}

function Insights({ profile: p, stats: s, timeZone, callHref }: { profile: PatientProfile; stats: ReturnType<typeof profileStats>; timeZone: string; callHref: (id: string) => string }) {
  const analysed = p.calls.filter((c) => c.ai);
  const latest = analysed[0] ?? null;
  const openFollowUp = analysed.find((c) => c.ai!.followUpNeeded && !c.booked && !p.calls.some((o) => o.startedAt > c.startedAt && o.outcome === "answered"));
  const reasons = [...analysed.reduce((m, c) => (c.ai!.reason && !c.booked ? m.set(c.ai!.reason, (m.get(c.ai!.reason) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const intents = [...analysed.reduce((m, c) => (c.ai!.intent ? m.set(c.ai!.intent, (m.get(c.ai!.intent) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const maxService = Math.max(1, ...s.discussed.map((d) => d.count));

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="From the calls" icon={Lightbulb}>
        {!latest ? (
          <p className="text-sm text-slate-500">No calls with this number have been analysed by the AI yet.</p>
        ) : (
          <div className="space-y-4 text-sm">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Latest call ({formatDate(latest.startedAt, timeZone)})</p>
              <p className="mt-0.5 text-slate-800">{latest.ai!.summary ?? <None />}</p>
              <Link href={callHref(latest.id)} scroll={false} replace className="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline">
                Open the call →
              </Link>
            </div>
            {openFollowUp && (
              <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 ring-1 ring-inset ring-amber-200">
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  <AlertTriangle className="size-3.5" aria-hidden /> Follow-up still open
                </p>
                <p className="mt-0.5 text-xs">
                  The call on {formatDate(openFollowUp.startedAt, timeZone)} needed a follow-up and no answered call or booking has followed.
                  {openFollowUp.ai!.nextAction && <> Suggested: {openFollowUp.ai!.nextAction}</>}
                </p>
              </div>
            )}
            {intents.length > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Why they call</p>
                <p className="mt-1 flex flex-wrap gap-1.5">
                  {intents.map(([k, n]) => (
                    <span key={k} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                      {INTENTS[k as keyof typeof INTENTS] ?? k} · {n}
                    </span>
                  ))}
                </p>
              </div>
            )}
            {reasons.length > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Reasons not booked</p>
                <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                  {reasons.map(([k, n]) => (
                    <li key={k}>
                      {NOT_BOOKED_REASONS[k as keyof typeof NOT_BOOKED_REASONS] ?? k} <span className="text-slate-500">({n})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {latest.ai!.sentiment && (
              <p className="text-xs text-slate-600">
                Caller&apos;s mood on the latest call: <span className="font-medium capitalize text-slate-800">{latest.ai!.sentiment}</span>
              </p>
            )}
            <p className="text-[11px] text-slate-400">{fmt(analysed.length)} of {fmt(p.calls.length)} calls analysed.</p>
          </div>
        )}
      </Card>

      <Card title="Most discussed services" icon={Stethoscope}>
        {s.discussed.length === 0 ? (
          <p className="text-sm text-slate-500">No services found on this person&apos;s calls yet.</p>
        ) : (
          <ol className="space-y-2.5">
            {s.discussed.map((d) => (
              <li key={d.name}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate text-slate-800">
                    {d.name}
                    {d.offered === false && <span className="ml-1.5 rounded bg-rose-50 px-1 text-[10px] font-medium text-rose-700 ring-1 ring-inset ring-rose-200">Not offered</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-slate-500">
                    {d.count} call{d.count === 1 ? "" : "s"}
                  </span>
                </div>
                <span className="mt-1 block h-1.5 rounded-full bg-slate-100">
                  <span className="block h-full rounded-full" style={{ width: `${Math.max(4, (d.count / maxService) * 100)}%`, background: d.offered === false ? "var(--chart-negative)" : "var(--chart-service)" }} />
                </span>
              </li>
            ))}
          </ol>
        )}
        {!p.access.keywords && s.discussed.length > 0 && <p className="mt-3 text-[11px] text-slate-400">From the AI call analysis (services asked about).</p>}
      </Card>

      <Card title="Other clinics mentioned" icon={Hospital}>
        {!p.access.keywords ? (
          <p className="text-sm text-slate-500">Needs access to Keywords.</p>
        ) : p.competitors.length === 0 ? (
          <p className="text-sm text-slate-500">No other clinics named on this person&apos;s calls.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {p.competitors.map((c) => (
              <li key={c.name} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-slate-900">{c.name}</span>
                  <Tag tone={c.kind === "competitor" ? "rose" : "slate"}>{COMPETITOR_KINDS[c.kind as keyof typeof COMPETITOR_KINDS] ?? c.kind}</Tag>
                  <span className="ml-auto text-xs tabular-nums text-slate-500">
                    {c.calls} call{c.calls === 1 ? "" : "s"} · {formatDate(c.lastAt, timeZone)}
                  </span>
                </div>
                {c.context && <p className="mt-0.5 text-xs text-slate-600">{c.context}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ small pieces

function ActivityBars({ months, showCalls, showBookings }: { months: ReturnType<typeof monthlyActivity>; showCalls: boolean; showBookings: boolean }) {
  const max = Math.max(1, ...months.map((m) => Math.max(showCalls ? m.calls : 0, showBookings ? m.bookings : 0)));
  const any = months.some((m) => (showCalls && m.calls) || (showBookings && m.bookings));
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-slate-600">
        {showCalls && (
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: CALLS_COLOR }} aria-hidden /> Calls
          </span>
        )}
        {showBookings && (
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: BOOKINGS_COLOR }} aria-hidden /> Appointments
          </span>
        )}
      </div>
      {!any ? (
        <p className="py-10 text-center text-sm text-slate-500">No calls or appointments in the last 12 months.</p>
      ) : (
        <div className="grid h-40 grid-cols-12 items-end gap-1.5 border-b border-slate-200" role="img" aria-label="Calls and appointments per month">
          {months.map((m) => (
            <div key={m.month} className="flex h-full items-end justify-center gap-0.5" title={`${m.label}: ${showCalls ? `${m.calls} call${m.calls === 1 ? "" : "s"}` : ""}${showCalls && showBookings ? ", " : ""}${showBookings ? `${m.bookings} appointment${m.bookings === 1 ? "" : "s"}` : ""}`}>
              {showCalls && <span className="w-full max-w-3 rounded-t" style={{ height: `${(m.calls / max) * 100}%`, minHeight: m.calls ? 3 : 0, background: CALLS_COLOR }} />}
              {showBookings && <span className="w-full max-w-3 rounded-t" style={{ height: `${(m.bookings / max) * 100}%`, minHeight: m.bookings ? 3 : 0, background: BOOKINGS_COLOR }} />}
            </div>
          ))}
        </div>
      )}
      {any && (
        <div className="mt-1.5 grid grid-cols-12 gap-1.5 text-center text-[10px] text-slate-500">
          {months.map((m) => (
            <span key={m.month}>{m.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

function Outcome({ call: c }: { call: ProfileCall }) {
  const [label, cls] =
    c.outcome === "answered"
      ? [c.direction === "inbound" ? "Answered" : "Picked up", "bg-emerald-50 text-emerald-700 ring-emerald-200"]
      : c.outcome === "missed"
        ? [c.direction === "inbound" ? "Missed" : "Not picked up", c.direction === "inbound" ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-slate-50 text-slate-600 ring-slate-200"]
        : c.outcome === "voicemail"
          ? ["Voicemail", "bg-amber-50 text-amber-800 ring-amber-200"]
          : ["No result", "bg-slate-50 text-slate-600 ring-slate-200"];
  return (
    <span className={clsx("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", cls)}>
      {label}
      {isMissedOpportunity(c) && <span className="sr-only"> (missed opportunity)</span>}
    </span>
  );
}

function duration(sec: number | null) {
  if (!sec) return "—";
  const m = Math.floor(sec / 60);
  return m ? `${m}m ${sec % 60}s` : `${sec}s`;
}

type Tone = "brand" | "slate" | "amber" | "rose" | "emerald" | "sky";
const TAG: Record<Tone, string> = {
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
  slate: "bg-slate-50 text-slate-600 ring-slate-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  sky: "bg-sky-50 text-sky-700 ring-sky-200",
};
const VALUE: Partial<Record<Tone, string>> = { brand: "text-brand-700", amber: "text-amber-700", rose: "text-rose-700", emerald: "text-emerald-700", sky: "text-sky-700" };

function Tag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={clsx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", TAG[tone])}>{children}</span>;
}

function EngagementTag({ level, label, reason }: { level: "active" | "recent" | "lapsed" | "none"; label: string; reason: string }) {
  const tone: Tone = level === "active" ? "emerald" : level === "recent" ? "sky" : level === "lapsed" ? "amber" : "slate";
  return (
    <span title={`Engagement: ${reason}`}>
      <Tag tone={tone}>{label}</Tag>
    </span>
  );
}

function Kpi({ icon: Icon, label, value, note, tone, href, title }: { icon: LucideIcon; label: string; value: string; note: string; tone?: Tone; href?: string; title?: string }) {
  const body = (
    <>
      <p className="flex items-center gap-1.5 truncate text-xs font-medium text-slate-500" title={title ?? label}>
        <Icon className="size-3.5 shrink-0 text-slate-400" aria-hidden />
        {label}
      </p>
      <p className={clsx("mt-1 text-2xl font-semibold tracking-tight tabular-nums", (tone && VALUE[tone]) ?? "text-slate-900")}>{value}</p>
      <p className="mt-0.5 truncate text-xs text-slate-500" title={note}>
        {note}
      </p>
    </>
  );
  const cls = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm";
  return href ? (
    <a href={href} className={clsx(cls, "transition hover:border-brand-300 hover:shadow-md")}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-16 space-y-3">
      <div>
        <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight text-slate-900">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-slate-600">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Card({ title, icon: Icon, className, children }: { title: string; icon: LucideIcon; className?: string; children: ReactNode }) {
  return (
    <section className={clsx("min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm", className)}>
      <h3 className="flex items-center gap-2 border-b border-slate-100 px-5 py-3.5 text-sm font-semibold text-slate-900">
        <Icon className="size-4 text-slate-400" aria-hidden />
        {title}
      </h3>
      <div className="p-5">{children}</div>
    </section>
  );
}

function TableCard({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="max-h-[36rem] overflow-auto">
        <table className="min-w-full divide-y divide-slate-200 text-sm">{children}</table>
      </div>
    </div>
  );
}

function Field({ icon: Icon, label, note, children }: { icon: LucideIcon; label: string; note?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <Icon className="size-3.5 text-slate-400" aria-hidden />
        {label}
        {note && <span className="rounded bg-amber-50 px-1 text-[10px] text-amber-800 ring-1 ring-inset ring-amber-200">{note}</span>}
      </dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

function Row({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2" title={title}>
      <dt className="text-slate-600">{label}</dt>
      <dd className="text-right font-medium tabular-nums text-slate-900">{children}</dd>
    </div>
  );
}

function Empty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
      <Icon className="size-6 text-slate-300" aria-hidden />
      {text}
    </div>
  );
}

function None() {
  return <span className="text-slate-400">Not on file</span>;
}
