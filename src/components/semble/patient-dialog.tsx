import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, CalendarCheck, Mail, MapPin, Phone, UserRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { CurrentUser } from "@/lib/auth/dal";
import { todayIn } from "@/lib/dates";
import { formatDate, formatDateTime } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import { pathWith, tokenFor } from "@/modules/search-tokens/service";
import { getPatientDetail, type PatientDetail } from "@/modules/semble/service";
import { DialogShell } from "./dialog-shell";
import { PatientId } from "./patient-id";
import { ageOn, bookingStatus, formatDob } from "./format";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "@/components/calls/click-to-call";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";

/** The patient popup: everything the CRM holds about one Semble patient (read-only). */
export async function PatientDialog({ sembleId, user, timeZone, closeHref }: { sembleId: string; user: CurrentUser; timeZone: string; closeHref: string }) {
  const detail = await getPatientDetail(sembleId, user);
  if (!detail) {
    return (
      <DialogShell title="Patient not found" closeHref={closeHref}>
        <div className="p-8 text-center">
          <p className="text-base font-semibold text-slate-900">Patient not found</p>
          <p className="mt-1 text-sm text-slate-600">This patient is not in the CRM&apos;s copy of Semble (yet). It may still be importing.</p>
        </div>
      </DialogShell>
    );
  }
  const { patient: p, stats, upcoming, recent, clinicians, calls } = detail;
  const name = [p.title, p.fullName].filter(Boolean).join(" ") || "Unnamed patient";
  const age = ageOn(p.dob, todayIn(timeZone));
  // "See all calls" searches by the phone number through a code, so the number is not in the URL.
  const callsCode = calls && calls.total > 0 && p.phones[0] ? await tokenFor(user.id, p.phones[0].number) : undefined;
  const address = [p.addressLine, p.city, p.postcode, p.country].filter(Boolean).join(", ");

  return (
    <DialogShell title={name} closeHref={closeHref}>
      {/* Header */}
      <div className="flex items-start gap-4 border-b border-slate-100 px-6 pb-5 pt-6 pr-14">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100">
          <UserRound className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold text-slate-900">{name}</h2>
          <PatientId id={p.sembleId} className="mt-0.5" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SembleProfileLink patientId={p.sembleId} button />
            <Link href={`/patients/profile?p=${encodeURIComponent(p.sembleId)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-700">
              <UserRound className="size-3.5" aria-hidden />
              Open full profile
            </Link>
          </div>
          <p className="mt-0.5 text-sm text-slate-600">
            {[p.dob ? `Born ${formatDob(p.dob)}${age !== null ? ` (age ${age})` : ""}` : null, p.gender].filter(Boolean).join(" · ") || "No date of birth in Semble"}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {p.status && <Tag tone="slate">Semble status: {p.status}</Tag>}
            {p.archived && <Tag tone="amber">Archived in Semble</Tag>}
            {p.deceased && <Tag tone="slate">Deceased</Tag>}
            {stats.upcoming > 0 && <Tag tone="green">Has an upcoming booking</Tag>}
          </div>
        </div>
      </div>

      <div className="space-y-6 px-6 py-5">
        {/* Contact */}
        <Section title="Contact details">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Item icon={Phone} label="Phone">
              {p.phones.length === 0
                ? "—"
                : p.phones.map((ph, i) => (
                    <p key={i}>
                      <PhoneNumber number={ph.number} label={ukNumber(ph.number)} className="font-medium" />
                      {ph.type && <span className="ml-1.5 text-xs text-slate-500">{ph.type}</span>}
                    </p>
                  ))}
            </Item>
            <Item icon={Mail} label="Email">
              {p.email ? (
                <a href={`mailto:${p.email}`} className="break-all font-medium text-brand-700 hover:underline">
                  {p.email}
                </a>
              ) : (
                "—"
              )}
            </Item>
            <Item icon={MapPin} label="Address" wide>
              {address || "—"}
            </Item>
          </dl>
        </Section>

        {/* Booking summary */}
        <Section title="Bookings at a glance">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Num label="Upcoming" value={stats.upcoming} tone="green" />
            <Num label="Attended / past" value={stats.attended} />
            <Num label="Cancelled" value={stats.cancelled} tone={stats.cancelled ? "rose" : undefined} />
            <Num label="Total (not cancelled)" value={stats.total} />
          </div>
          <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            <Line label="Next appointment">{upcoming[0] ? formatDateTime(upcoming[0].startsAt, timeZone) : "None booked"}</Line>
            <Line label="Last visit">{stats.lastVisit ? formatDate(stats.lastVisit, timeZone) : "—"}</Line>
            <Line label="First visit">{stats.firstVisit ? formatDate(stats.firstVisit, timeZone) : "—"}</Line>
            <Line label="Usually sees">{clinicians.length ? clinicians.map((c) => `${c.name} (${c.n})`).join(", ") : "—"}</Line>
          </dl>
        </Section>

        <BookingList title="Upcoming bookings" rows={upcoming.slice(0, RECENT_BOOKINGS)} timeZone={timeZone} empty="No upcoming bookings." />
        <BookingList title="Recent past bookings" rows={recent.slice(0, RECENT_BOOKINGS)} timeZone={timeZone} empty="No past bookings." />
        {stats.total + stats.cancelled > Math.min(upcoming.length, RECENT_BOOKINGS) + Math.min(recent.length, RECENT_BOOKINGS) && (
          <Link
            href={`/semble/bookings?patient=${encodeURIComponent(p.sembleId)}&period=all&state=all`}
            className="-mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:text-brand-800 hover:underline"
          >
            <CalendarCheck className="size-4" aria-hidden />
            See all {(stats.total + stats.cancelled).toLocaleString("en-GB")} bookings for this patient
          </Link>
        )}

        {/* Calls */}
        {calls && (
          <Section title="Calls with this patient">
            {calls.total === 0 ? (
              <p className="text-sm text-slate-500">{p.phones.length ? "No calls found from or to this patient's phone numbers." : "No phone number in Semble, so calls cannot be matched."}</p>
            ) : (
              <>
                <p className="text-sm text-slate-700">
                  {calls.total.toLocaleString("en-GB")} call{calls.total === 1 ? "" : "s"} matched by phone number.{" "}
                  {p.phones[0] && (
                    <Link href={pathWith("/dashboard", { period: "all", s: callsCode })} className="font-medium text-brand-700 hover:underline">
                      See all calls
                    </Link>
                  )}
                </p>
                <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
                  {calls.recent.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                      {c.direction === "inbound" ? (
                        <ArrowDownLeft className="size-4 text-brand-600" aria-label="Incoming" />
                      ) : (
                        <ArrowUpRight className="size-4 text-sky-600" aria-label="Outgoing" />
                      )}
                      <span className="tabular-nums text-slate-800">{formatDateTime(c.startedAt, timeZone)}</span>
                      <span className="capitalize text-slate-600">{c.direction === "outbound" ? "outgoing" : c.outcome}</span>
                      {c.durationSec !== null && c.durationSec > 0 && <span className="text-slate-500">{Math.floor(c.durationSec / 60)}m {String(c.durationSec % 60).padStart(2, "0")}s</span>}
                      {c.handledBy && <span className="text-slate-500">· {c.handledBy}</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Section>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-slate-100 bg-slate-50/70 px-6 py-4 text-xs text-slate-500">
        <span>
          Semble Patient ID {p.sembleId}
          {p.sembleUpdatedAt && <> · updated in Semble {formatDate(p.sembleUpdatedAt, timeZone)}</>} · copied {formatDateTime(p.lastSyncedAt, timeZone)}
        </span>
        <Link href={`/semble/bookings?patient=${encodeURIComponent(p.sembleId)}&period=all&state=all`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800">
          <CalendarCheck className="size-4" aria-hidden />
          All bookings for this patient
        </Link>
      </div>
      <p className="sr-only">Read-only: change patient details in Semble itself.</p>
    </DialogShell>
  );
}

// ------------------------------------------------------------------ small pieces

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

function Tag({ tone, children }: { tone: "slate" | "amber" | "green"; children: ReactNode }) {
  return (
    <span
      className={clsx(
        "rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        tone === "slate" && "bg-slate-50 text-slate-600 ring-slate-200",
        tone === "amber" && "bg-amber-50 text-amber-800 ring-amber-200",
        tone === "green" && "bg-emerald-50 text-emerald-700 ring-emerald-200",
      )}
    >
      {children}
    </span>
  );
}

function Item({ icon: Icon, label, wide, children }: { icon: typeof Phone; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={clsx("flex gap-2.5", wide && "sm:col-span-2")}>
      <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
      <div className="min-w-0">
        <dt className="text-xs text-slate-500">{label}</dt>
        <dd className="text-slate-900">{children}</dd>
      </div>
    </div>
  );
}

function Num({ label, value, tone }: { label: string; value: number; tone?: "green" | "rose" }) {
  return (
    <div className="rounded-xl border border-slate-200 px-3 py-2.5">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={clsx("mt-0.5 text-xl font-semibold tabular-nums", tone === "green" ? "text-emerald-700" : tone === "rose" ? "text-rose-700" : "text-slate-900")}>
        {value.toLocaleString("en-GB")}
      </p>
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-slate-500">{label}:</dt>
      <dd className="text-slate-900">{children}</dd>
    </div>
  );
}

/** How many upcoming / past bookings the popup shows; the rest are on the bookings page. */
const RECENT_BOOKINGS = 3;

function BookingList({ title, rows, timeZone, empty }: { title: string; rows: PatientDetail["upcoming"]; timeZone: string; empty: string }) {
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
          {rows.map((b) => {
            const s = bookingStatus(b);
            return (
              <li key={b.sembleId} className={clsx("flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 py-2.5", b.deleted && "text-slate-500")}>
                <div className="min-w-0">
                  <p className="font-medium tabular-nums text-slate-900">{formatDateTime(b.startsAt, timeZone)}</p>
                  <p className="text-slate-600">
                    {[b.appointmentTitle, b.doctorName, b.locationName].filter(Boolean).join(" · ") || "—"}
                    {b.appointmentDurationMin !== null && <span className="text-slate-400"> · {b.appointmentDurationMin} min</span>}
                  </p>
                  {b.deleted && b.cancellationReason && <p className="text-xs text-slate-500">Reason: {b.cancellationReason}</p>}
                </div>
                <span className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <BookingSourceBadge booking={b} />
                  <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", s.className)}>{s.label}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** Placeholder shown while the patient popup loads. */
export function DialogLoading() {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-8 dark:bg-black/60">
      <div className="w-full max-w-3xl animate-pulse rounded-2xl bg-white p-8 shadow-2xl">
        <div className="h-6 w-1/3 rounded bg-slate-200" />
        <div className="mt-3 h-4 w-1/2 rounded bg-slate-100" />
        <div className="mt-8 h-24 rounded bg-slate-100" />
      </div>
    </div>
  );
}
