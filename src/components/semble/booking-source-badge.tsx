import clsx from "clsx";
import { CalendarDays, Globe } from "lucide-react";
import { BOOKING_SOURCES, bookingSource } from "@/lib/booking-source";
import { getEnv } from "@/lib/env";

/**
 * Booking Source chip: "Online" (Semble online booking) or "Calendar" (added
 * in the Semble calendar), read from Semble's own booking fields (see
 * src/lib/booking-source.ts). When Semble gives no way to tell, it says so
 * (`showUnknown`) or shows nothing; it never guesses.
 */
export function BookingSourceBadge({
  booking,
  showUnknown = false,
  unknownText = "Source not recorded",
  className,
}: {
  booking: { onlineBookingPaymentStatus: string | null; cancellationNoticeHours: number | null };
  showUnknown?: boolean;
  /** Text shown when the source cannot be told (with showUnknown). */
  unknownText?: string;
  className?: string;
}) {
  const source = bookingSource(booking, getEnv().SEMBLE_PORTAL_CANCEL_NOTICE_HOURS);
  if (!source)
    return showUnknown ? (
      <span className={clsx("text-xs text-slate-400", className)} title="Semble did not send the details that show how this booking was made.">
        {unknownText}
      </span>
    ) : null;
  const Icon = source === "online" ? Globe : CalendarDays;
  return (
    <span
      title={source === "online" ? "Booked online by the patient (Semble online booking)" : "Added by staff in the Semble calendar"}
      className={clsx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        source === "online" ? "bg-sky-50 text-sky-800 ring-sky-200" : "bg-slate-50 text-slate-700 ring-slate-200",
        className,
      )}
    >
      <Icon className="size-3" aria-hidden />
      {BOOKING_SOURCES[source]}
    </span>
  );
}
