import { PatientId } from "@/components/semble/patient-id";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { ScrollIntoView } from "@/components/ui/scroll-into-view";
import { bookingSourceReason } from "@/lib/booking-source";
import { getEnv } from "@/lib/env";
import { formatDateTime, formatGbp } from "@/lib/format";
import { bookingStatusLabel } from "@/modules/appointments/compare";
import type { CallBooking } from "@/modules/calls/booking-fields";

/** Call popup: the Semble booking linked to the call, in full, with how its Booking Source was worked out. */
export function CallBookingDetails({ b, timeZone }: { b: CallBooking; timeZone: string }) {
  const time = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(d) : null);
  return (
    <section id="booking-details" className="scroll-mt-4 rounded-2xl border border-slate-200 p-4">
      <ScrollIntoView id="booking-details" />
      <h3 className="text-sm font-semibold text-slate-900">Semble booking details</h3>
      <p className="text-xs text-slate-500">The Semble booking linked to this call (same patient, booked after the call). From the CRM&apos;s copy of Semble, updated every few minutes.</p>
      {!b.startsAt ? (
        <p className="mt-3 text-sm text-slate-500">This booking is no longer in the CRM&apos;s copy of Semble. Not Available.</p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <Item label="Patient">
              {b.patientName ?? b.bookingPatientName}
              {b.patientId && (
                <span className="mt-0.5 flex flex-wrap items-center gap-x-3">
                  <PatientId id={b.patientId} label={false} />
                  <SembleProfileLink patientId={b.patientId} />
                </span>
              )}
            </Item>
            <Item label="Appointment">
              {formatDateTime(b.startsAt, timeZone)}
              {b.endsAt ? `–${time(b.endsAt)}` : ""}
            </Item>
            <Item label="Service / treatment">{b.appointment}</Item>
            <Item label="Appointment price">{formatGbp(b.price)}</Item>
            <Item label="Duration">{b.durationMin !== null ? `${b.durationMin} minutes` : null}</Item>
            <Item label="Practitioner">{b.doctorName}</Item>
            <Item label="Location (Semble)">{b.locationName}</Item>
            <Item label="Booking status">{bookingStatusLabel({ status: b.status, deleted: b.deleted ?? false })}</Item>
            {b.cancellationReason && <Item label="Cancellation reason">{b.cancellationReason}</Item>}
            <Item label="Billed">{b.billed === null ? null : b.billed ? "Yes" : "No"}</Item>
            <Item label="Reference">{b.reference}</Item>
            <Item label="Booked in Semble">{b.sembleCreatedAt ? formatDateTime(b.sembleCreatedAt, timeZone) : null}</Item>
            <Item label="Last changed in Semble">{b.sembleUpdatedAt ? formatDateTime(b.sembleUpdatedAt, timeZone) : null}</Item>
            <Item label="Semble booking ID">
              <span className="font-mono text-xs">{b.bookingId}</span>
            </Item>
          </dl>
          <div className="mt-4 rounded-xl bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
              Booking source <BookingSourceBadge booking={b} showUnknown unknownText="Not Available" />
            </p>
            <p className="mt-1 text-xs text-slate-600">{bookingSourceReason(b, getEnv().SEMBLE_PORTAL_CANCEL_NOTICE_HOURS)}</p>
          </div>
        </>
      )}
    </section>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-slate-900">{empty ? <span className="text-slate-400">Not Available</span> : children}</dd>
    </div>
  );
}
