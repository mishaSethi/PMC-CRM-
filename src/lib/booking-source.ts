/**
 * Booking Source: how a Semble booking was made, "Online" (Semble online
 * booking) or "Calendar" (added by staff in the Semble calendar).
 *
 * Semble's Booking has no "source" field, so the source is read from two
 * fields whose meaning Semble documents (docs.semble.io, Booking object):
 *   - onlineBookingPaymentStatus: "the payment status for online bookings".
 *     Set → the booking was made online.
 *   - patientPortalCancellationNoticeHours: "the cancellation notice of the
 *     Online Booking configuration that created the booking, otherwise the
 *     patient portal setting". Different from the patient portal setting →
 *     an Online Booking configuration created it (online). Equal to it, with no
 *     online payment status → made in the calendar.
 * When Semble did not send these fields, the source is unknown (null): nothing
 * is assumed.
 */

export type BookingSource = "online" | "calendar";

export const BOOKING_SOURCES: Record<BookingSource, string> = { online: "Online", calendar: "Calendar" };

export function bookingSource(
  b: { onlineBookingPaymentStatus: string | null; cancellationNoticeHours: number | null },
  portalNoticeHours: number,
): BookingSource | null {
  if (b.onlineBookingPaymentStatus) return "online";
  if (b.cancellationNoticeHours === null) return null;
  return b.cancellationNoticeHours === portalNoticeHours ? "calendar" : "online";
}

/** Why the booking has this source, in plain words, from the same Semble fields. */
export function bookingSourceReason(
  b: { onlineBookingPaymentStatus: string | null; cancellationNoticeHours: number | null },
  portalNoticeHours: number,
): string {
  if (b.onlineBookingPaymentStatus)
    return `Semble records an online booking payment status for it ("${b.onlineBookingPaymentStatus}"), which Semble only gives online bookings.`;
  if (b.cancellationNoticeHours === null) return "Semble did not send the details that show how this booking was made.";
  if (b.cancellationNoticeHours === portalNoticeHours)
    return `No online booking payment, and its cancellation notice (${b.cancellationNoticeHours} h) is the patient portal setting, so it was not made through online booking: it was added in the Semble calendar.`;
  return `Its cancellation notice (${b.cancellationNoticeHours} h) comes from an Online Booking set-up in Semble, not the patient portal setting (${portalNoticeHours} h), so it was made through online booking.`;
}
