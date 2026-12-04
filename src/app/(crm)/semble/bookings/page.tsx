import clsx from "clsx";
import { CalendarCheck } from "lucide-react";
import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AccessDenied, PanelSkeleton } from "@/components/settings/panel";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import {
  BOOKING_PERIODS,
  BOOKING_STATES,
  listBookings,
  PAGE_SIZE,
  parseBookingFilters,
  patientName,
  type BookingFilters,
} from "@/modules/semble/service";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Semble Bookings" };

export default function Page({ searchParams }: PageProps<"/semble/bookings">) {
  return (
    <>
      <PageHeader
        title="Semble Bookings"
        description="Read-only copy of patient bookings in Semble. The CRM never creates, moves or cancels bookings; do that in Semble itself."
        icon={CalendarCheck}
      />
      <Suspense fallback={<PanelSkeleton rows={8} />}>
        <BookingsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const STATUS_STYLE: Record<string, string> = {
  confirmed: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  processing: "bg-sky-50 text-sky-700 ring-sky-200",
  failed: "bg-rose-50 text-rose-700 ring-rose-200",
  cancelled: "bg-slate-100 text-slate-600 ring-slate-200",
};

async function BookingsSection({ searchParams }: { searchParams: PageProps<"/semble/bookings">["searchParams"] }) {
  const user = await requireUser();
  // Cache Components: this section reads the current time ("in 3 min", upcoming bookings), so render it per request.
  await io();
  if (!can(user, "semble.read")) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const tz = settings["general.timezone"];
  const f = parseBookingFilters(sp);
  const [{ rows, total }, forPatient] = await Promise.all([listBookings(f, tz), f.patient ? patientName(f.patient) : null]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (extra: Partial<BookingFilters>) => {
    const p = new URLSearchParams();
    const v = { period: f.period, state: f.state, patient: f.patient, q: f.q, ...extra };
    for (const [k, val] of Object.entries(v)) if (val !== undefined && val !== "" && !(k === "page" && val === 1)) p.set(k, String(val));
    return `/semble/bookings?${p}`;
  };

  return (
    <div className="space-y-6">
      {f.patient && (
        <p className="rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 ring-1 ring-inset ring-brand-100">
          Showing bookings for <strong>{forPatient ?? "patient " + f.patient}</strong>.{" "}
          <Link href={href({ patient: undefined, period: "upcoming", page: 1 })} className="font-semibold underline">
            Show all patients
          </Link>
        </p>
      )}
      <form method="get" action="/semble/bookings" className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {f.patient && <input type="hidden" name="patient" value={f.patient} />}
        <label className="min-w-56 flex-1">
          <span className="block text-xs font-medium text-slate-600">Search patient, clinician, appointment, location</span>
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
          <span className="block text-xs font-medium text-slate-600">Bookings</span>
          <select name="state" defaultValue={f.state} className={clsx(inputClass, "mt-1")}>
            {Object.entries(BOOKING_STATES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass("primary")}>
          Apply
        </button>
        <Link href="/semble/bookings" className={buttonClass("secondary")}>
          Reset
        </Link>
      </form>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-semibold text-slate-900">No bookings found</p>
            <p className="mt-1 text-sm text-slate-600">Try another period or clear the filters. If nothing has been imported yet, start the import in Settings → Semble integration.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date &amp; time</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Appointment</th>
                  <th className="px-4 py-3">Clinician</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((b) => {
                  const status = b.deleted ? "cancelled" : (b.status ?? "confirmed");
                  return (
                    <tr key={b.sembleId} className={clsx("align-top hover:bg-slate-50/60", b.deleted && "text-slate-500")}>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatDateTime(b.startsAt, tz)}</td>
                      <td className="px-4 py-3">
                        {b.patientSembleId ? (
                          <Link href={href({ patient: b.patientSembleId, period: "all", page: 1 })} className="font-medium text-slate-900 hover:text-brand-700">
                            {b.patientName ?? "Unknown patient"}
                          </Link>
                        ) : (
                          <span className="font-medium">{b.patientName ?? "—"}</span>
                        )}
                        {b.patientPhones?.[0] && <p className="text-xs tabular-nums text-slate-500">{b.patientPhones[0].number}</p>}
                      </td>
                      <td className="px-4 py-3">
                        {b.appointmentTitle ?? "—"}
                        {b.appointmentDurationMin !== null && <p className="text-xs text-slate-500">{b.appointmentDurationMin} min</p>}
                      </td>
                      <td className="px-4 py-3">{b.doctorName ?? "—"}</td>
                      <td className="px-4 py-3">{b.locationName ?? "—"}</td>
                      <td className="px-4 py-3">
                        <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset", STATUS_STYLE[status] ?? STATUS_STYLE.cancelled)}>{status}</span>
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
    </div>
  );
}
