import clsx from "clsx";
import { CalendarCheck } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { bookingStatus, withParams } from "@/components/semble/format";
import { DialogLoading, PatientDialog } from "@/components/semble/patient-dialog";
import { PatientId } from "@/components/semble/patient-id";
import { AccessDenied } from "@/components/settings/panel";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import {
  BOOKING_PERIODS,
  BOOKING_STATES,
  bookingCounts,
  bookingFilterOptions,
  listBookings,
  PAGE_SIZE,
  parseBookingFilters,
  patientName,
  type BookingFilters,
  type BookingState,
} from "@/modules/semble/service";
import { searchAction } from "@/modules/search-tokens/actions";
import { resolveSearch } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { PageLoader } from "@/components/ui/page-loader";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { PhoneNumber } from "@/components/calls/click-to-call";
import { rangeDays } from "@/lib/date-range";
import { storedRange } from "@/lib/date-range-server";
import { todayIn } from "@/lib/dates";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";

export const metadata: Metadata = { title: "Semble Bookings" };

export default function Page({ searchParams }: PageProps<"/semble/bookings">) {
  return (
    <>
      <PageHeader
        title="Semble Bookings"
        description="Read-only copy of patient bookings in Semble. Click a patient's name to see their details. The CRM never creates, moves or cancels bookings; do that in Semble itself."
        icon={CalendarCheck}
      />
      <Suspense fallback={<PageLoader />}>
        <BookingsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** The filter values as URL parameters (undefined = not set). */
function params(f: BookingFilters, s: string | undefined, view?: string): Record<string, string | undefined> {
  return {
    period: f.period,
    from: f.period === "custom" ? f.from : undefined,
    to: f.period === "custom" ? f.to : undefined,
    state: f.state === "active" ? undefined : f.state,
    clinician: f.clinician,
    location: f.location,
    source: f.source,
    patient: f.patient,
    // The search text itself is never in the URL, only its code.
    s,
    page: String(f.page),
    view,
  };
}

const TILES: { state: BookingState; label: string; tone: string }[] = [
  { state: "active", label: "All except cancelled", tone: "text-slate-900" },
  { state: "confirmed", label: "Confirmed", tone: "text-emerald-700" },
  { state: "awaiting", label: "Awaiting payment", tone: "text-amber-700" },
  { state: "cancelled", label: "Cancelled", tone: "text-slate-600" },
];

async function BookingsSection({ searchParams }: { searchParams: PageProps<"/semble/bookings">["searchParams"] }) {
  const user = await requireUser();
  // Cache Components: this section reads the current time (upcoming, today, …), so render it per request.
  await io();
  if (!can(user, "semble.read")) return <AccessDenied />;
  const [raw, settings] = await Promise.all([searchParams, getSettings()]);
  const { sp, s } = await resolveSearch(user.id, "/semble/bookings", raw);
  const tz = settings["general.timezone"];
  // Appointment dates follow the CRM-wide date range when this page is opened without its own
  // dates or period (Upcoming, Next 7 days … stay available here, as bookings are often ahead).
  const today = todayIn(tz);
  const own = Boolean(sp.period || sp.from || sp.to || sp.patient);
  const shared = own ? null : await storedRange();
  const sharedDays = shared ? rangeDays(shared, today) : null;
  const f = parseBookingFilters(
    shared && sharedDays ? { ...sp, ...(shared.period === "all" ? { period: "all" } : { period: "custom", from: sharedDays.from ?? undefined, to: sharedDays.to ?? undefined }) } : sp,
  );
  const view = (Array.isArray(sp.view) ? sp.view[0] : sp.view)?.slice(0, 100) || undefined;
  const [{ rows, total }, counts, options, forPatient] = await Promise.all([
    listBookings(f, tz),
    bookingCounts(f, tz),
    bookingFilterOptions(),
    f.patient ? patientName(f.patient) : null,
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = params(f, s, view);
  const href = (changes: Record<string, string | number | undefined>) => withParams("/semble/bookings", current, changes);

  return (
    <div className="space-y-6">
      {f.patient && (
        <p className="rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 ring-1 ring-inset ring-brand-100">
          Showing bookings for{" "}
          <Link href={href({ view: f.patient })} scroll={false} className="font-semibold underline">
            {forPatient ?? `patient ${f.patient}`}
          </Link>
          .{" "}
          <Link href={href({ patient: undefined, period: "upcoming", page: 1 })} className="font-semibold underline">
            Show all patients
          </Link>
        </p>
      )}

      {/* Status tiles – click to filter */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TILES.map((t) => (
          <Link
            key={t.state}
            href={href({ state: t.state === "active" ? undefined : t.state, page: 1, view: undefined })}
            className={clsx(
              "rounded-2xl border bg-white p-4 shadow-sm transition hover:border-brand-300",
              f.state === t.state ? "border-brand-500 ring-2 ring-brand-200" : "border-slate-200",
            )}
          >
            <p className="text-xs font-medium text-slate-500">{t.label}</p>
            <p className={clsx("mt-1 text-2xl font-semibold tabular-nums", t.tone)}>{counts[t.state].toLocaleString("en-GB")}</p>
          </Link>
        ))}
      </div>

      <form action={searchAction} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <input type="hidden" name="_path" value="/semble/bookings" />
        {f.patient && <input type="hidden" name="patient" value={f.patient} />}
        <label className="min-w-56 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search patient, appointment, reference</span>
          <input name="q" defaultValue={f.q} className={clsx(inputClass, "mt-1")} />
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">When</span>
          <select name="period" defaultValue={f.period} className={clsx(inputClass, "mt-1")}>
            {Object.entries(BOOKING_PERIODS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">From</span>
          <input type="date" name="from" defaultValue={f.from} className={clsx(inputClass, "mt-1")} title="Used with “Custom dates…”" />
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">To</span>
          <input type="date" name="to" defaultValue={f.to} className={clsx(inputClass, "mt-1")} title="Used with “Custom dates…”" />
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Status</span>
          <select name="state" defaultValue={f.state} className={clsx(inputClass, "mt-1")}>
            {Object.entries(BOOKING_STATES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Clinician</span>
          <select name="clinician" defaultValue={f.clinician ?? ""} className={clsx(inputClass, "mt-1 max-w-48")}>
            <option value="">All</option>
            {options.clinicians.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Location</span>
          <select name="location" defaultValue={f.location ?? ""} className={clsx(inputClass, "mt-1 max-w-48")}>
            <option value="">All</option>
            {options.locations.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-xs font-medium text-slate-600">Booking source</span>
          <select name="source" defaultValue={f.source ?? ""} className={clsx(inputClass, "mt-1 max-w-40")}>
            <option value="">All</option>
            <option value="online">Online</option>
            <option value="calendar">Calendar</option>
          </select>
        </label>
        <button type="submit" className={buttonClass("primary")}>
          Apply
        </button>
        <Link href="/semble/bookings" className={buttonClass("secondary")}>
          Reset
        </Link>
        <p className="w-full text-xs text-slate-500">To pick your own dates, choose “Custom dates…” under When and fill in From and/or To.</p>
      </form>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-semibold text-slate-900">No bookings found</p>
            <p className="mt-1 text-sm text-slate-600">Try another period or status, or clear the filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date &amp; time</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Appointment</th>
                  <th className="px-4 py-3">Clinician</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3" title="How the booking was made in Semble: Online (online booking) or Calendar (added by staff)">
                    Booking source
                  </th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((b) => {
                  const s = bookingStatus(b);
                  return (
                    <tr key={b.sembleId} className={clsx("align-top hover:bg-slate-50/60", b.deleted && "text-slate-500")}>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatDateTime(b.startsAt, tz)}</td>
                      <td className="px-4 py-3">
                        {b.patientSembleId ? (
                          <>
                            <Link href={href({ view: b.patientSembleId })} scroll={false} className="font-medium text-brand-700 hover:underline">
                              {b.patientName ?? "Unknown patient"}
                            </Link>
                            <PatientId id={b.patientSembleId} className="mt-0.5 flex max-w-60" />
                            <SembleProfileLink patientId={b.patientSembleId} />
                          </>
                        ) : (
                          <span className="font-medium">{b.patientName ?? "—"}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                        {b.patientPhones && b.patientPhones.length > 0
                          ? b.patientPhones.map((ph, i) => (
                              <p key={i}>
                                <PhoneNumber number={ph.number} label={ukNumber(ph.number)} />
                                {ph.type && <span className="ml-1.5 text-xs text-slate-400">{ph.type}</span>}
                              </p>
                            ))
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        {b.appointmentTitle ?? "—"}
                        {b.appointmentDurationMin !== null && <p className="text-xs text-slate-500">{b.appointmentDurationMin} min</p>}
                      </td>
                      <td className="px-4 py-3">{b.doctorName ?? "—"}</td>
                      <td className="px-4 py-3">{b.locationName ?? "—"}</td>
                      <td className="px-4 py-3">
                        <BookingSourceBadge booking={b} showUnknown />
                      </td>
                      <td className="px-4 py-3">
                        <span className={clsx("whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", s.className)}>{s.label}</span>
                        {b.deleted && b.cancellationReason && <p className="mt-1 text-xs text-slate-500">{b.cancellationReason}</p>}
                        {b.reference && <p className="mt-1 text-xs text-slate-500">Ref {b.reference}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            <span>
              {((f.page - 1) * PAGE_SIZE + 1).toLocaleString("en-GB")}–{Math.min(f.page * PAGE_SIZE, total).toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} bookings
            </span>
            <div className="flex gap-2">
              {f.page > 1 && (
                <Link href={href({ page: f.page - 1, view: undefined })} className={buttonClass("secondary")}>
                  Previous
                </Link>
              )}
              {f.page < pages && (
                <Link href={href({ page: f.page + 1, view: undefined })} className={buttonClass("secondary")}>
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </section>

      {view && (
        <Suspense fallback={<DialogLoading />}>
          <PatientDialog sembleId={view} user={user} timeZone={tz} closeHref={href({ view: undefined })} />
        </Suspense>
      )}
    </div>
  );
}
