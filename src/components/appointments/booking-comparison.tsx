import clsx from "clsx";
import { AlertTriangle, CheckCircle2, HelpCircle, MinusCircle, SearchX } from "lucide-react";
import { PatientId } from "@/components/semble/patient-id";
import { APPOINTMENT_STATUSES } from "@/modules/appointments/contract";
import { bookingStatusLabel, type AppointmentComparison, type Overall, type PatientSource, type Verdict } from "@/modules/appointments/compare";
import { SembleProfileLink } from "@/components/semble/semble-profile-link";
import { BookingSourceBadge } from "@/components/semble/booking-source-badge";

/**
 * One appointment: what was said on the call next to the Semble booking it
 * matches, detail by detail, then the full Semble booking.
 */

export const OVERALL: Record<Overall, { label: string; className: string; icon: typeof CheckCircle2 }> = {
  match: { label: "Matches Semble", className: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: CheckCircle2 },
  differs: { label: "Different in Semble", className: "bg-rose-50 text-rose-800 ring-rose-200", icon: AlertTriangle },
  check: { label: "Please check", className: "bg-amber-50 text-amber-800 ring-amber-200", icon: HelpCircle },
  not_found: { label: "No booking found in Semble", className: "bg-slate-100 text-slate-700 ring-slate-200", icon: SearchX },
};

const VERDICT: Record<Verdict, { label: string; className: string }> = {
  match: { label: "Matches", className: "text-emerald-700" },
  differs: { label: "Different", className: "font-semibold text-rose-700" },
  check: { label: "Check", className: "font-medium text-amber-700" },
  not_said: { label: "Not said on the call", className: "text-slate-400" },
  not_in_semble: { label: "Not recorded in Semble", className: "text-slate-500" },
  info: { label: "", className: "text-slate-400" },
};

const SOURCE: Record<PatientSource, string> = {
  booking_match: "Patient ID of the Semble booking linked to this call",
  lead: "Patient ID linked to this call's lead",
  phone: "Semble patient with the caller's phone number",
};

export function OverallBadge({ overall, differences }: { overall: Overall; differences?: string[] }) {
  const o = OVERALL[overall];
  const Icon = o.icon;
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", o.className)}>
      <Icon className="size-3.5" aria-hidden />
      {o.label}
      {overall === "differs" && differences?.length ? `: ${differences.map((d) => d.replace("Appointment ", "").replace(" / treatment", "")).join(", ").toLowerCase()}` : ""}
    </span>
  );
}

function money(v: number | null): string | null {
  return v === null ? null : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(v);
}

function at(d: Date | null, timeZone: string, withDay = true): string | null {
  if (!d) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    ...(withDay ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function BookingComparison({ c, timeZone }: { c: AppointmentComparison; timeZone: string }) {
  const b = c.booking;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <OverallBadge overall={c.overall} differences={c.differences} />
        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{APPOINTMENT_STATUSES[c.said.status]}</span>
        {c.overall === "not_found" && (
          <span className="text-xs text-slate-500">
            {c.said.status === "requested"
              ? "Not confirmed on the call, and no matching booking was made in Semble."
              : "No Semble booking for this patient matches what was said."}
          </span>
        )}
      </div>

      {/* Side by side */}
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Detail</th>
              <th className="px-3 py-2">Said on the call</th>
              <th className="px-3 py-2">In Semble</th>
              <th className="px-3 py-2">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {c.fields.map((f) => {
              const v = VERDICT[f.verdict];
              return (
                <tr key={f.key} className={clsx(f.verdict === "differs" && "bg-rose-50/60", f.verdict === "check" && "bg-amber-50/60")}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">{f.label}</td>
                  <td className="px-3 py-2 text-slate-900">{f.said ?? <span className="text-slate-400">—</span>}</td>
                  <td className="px-3 py-2 text-slate-900">{f.semble ?? <span className="text-slate-400">—</span>}</td>
                  <td className="px-3 py-2 text-xs">
                    {v.label && (
                      <span className={clsx("inline-flex items-center gap-1", v.className)}>
                        {f.verdict === "match" && <CheckCircle2 className="size-3.5" aria-hidden />}
                        {f.verdict === "differs" && <AlertTriangle className="size-3.5" aria-hidden />}
                        {f.verdict === "not_said" && <MinusCircle className="size-3.5" aria-hidden />}
                        {v.label}
                      </span>
                    )}
                    {f.note && <p className="mt-0.5 text-slate-500">{f.note}</p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {c.said.quote && <p className="text-xs italic text-slate-500">On the call: “{c.said.quote}”</p>}

      {/* The full Semble booking */}
      {b && (
        <details className="group rounded-xl border border-slate-200 bg-slate-50/60 p-3" open>
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Semble booking details</summary>
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Item label="Patient name">{b.patientName}</Item>
            <Item label="Patient ID">{b.patientSembleId ? <PatientId id={b.patientSembleId} label={false} /> : null}</Item>
            <Item label="Semble profile">
              <SembleProfileLink patientId={b.patientSembleId} />
            </Item>
            <Item label="Appointment date">{new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(b.startsAt)}</Item>
            <Item label="Appointment time">
              {at(b.startsAt, timeZone, false)}
              {b.endsAt ? `–${at(b.endsAt, timeZone, false)}` : ""}
            </Item>
            <Item label="Service / treatment">{b.appointmentTitle}</Item>
            <Item label="Duration">{b.appointmentDurationMin !== null ? `${b.appointmentDurationMin} minutes` : null}</Item>
            <Item label="Practitioner">{b.doctorName}</Item>
            <Item label="Location (Semble)">{b.locationName}</Item>
            <Item label="Booking status">{bookingStatusLabel(b)}</Item>
            <Item label="Booking source">
              <BookingSourceBadge booking={b} showUnknown />
            </Item>
            {b.cancellationReason && <Item label="Cancellation reason">{b.cancellationReason}</Item>}
            <Item label="Price">{money(b.appointmentPrice)}</Item>
            <Item label="Billed">{b.billed === null ? null : b.billed ? "Yes" : "No"}</Item>
            <Item label="Reference">{b.reference}</Item>
            <Item label="Booked in Semble">{at(b.sembleCreatedAt, timeZone)}</Item>
            <Item label="Last changed in Semble">{at(b.sembleUpdatedAt, timeZone)}</Item>
            <Item label="Semble booking ID">
              <span className="font-mono text-xs">{b.sembleId}</span>
            </Item>
          </dl>
          <p className="mt-3 text-xs text-slate-500">
            Found through: {c.patientSource ? SOURCE[c.patientSource] : "—"}
            {c.linkedBooking ? " · This is the booking the automatic booking check linked to the call." : ""}
          </p>
        </details>
      )}
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-slate-900">{empty ? <span className="text-slate-400">Not recorded</span> : children}</dd>
    </div>
  );
}
