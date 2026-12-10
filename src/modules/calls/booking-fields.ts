import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { callBookingMatches, sembleBookings, semblePatients } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import { hasPermission } from "@/lib/rbac/permissions";

/**
 * The Semble booking linked to a call by the automatic booking check (matched
 * by the caller's number to a Semble patient, then that Patient ID's booking
 * made after the call): Booking Source, Appointment Price and the rest of the
 * booking. Read from the CRM's copy of Semble, so every sync (including changes
 * to existing bookings) shows here. Null when the user may not see Semble data;
 * { booking: null } when the call has no matched booking.
 */
export async function getCallBookingFields(user: CurrentUser, callId: string) {
  if (!hasPermission(user.permissions, "semble.read")) return null;
  const [row] = await getDb()
    .select({
      bookingId: callBookingMatches.bookingSembleId,
      patientId: callBookingMatches.patientSembleId,
      patientName: semblePatients.fullName,
      bookingPatientName: sembleBookings.patientName,
      appointment: sembleBookings.appointmentTitle,
      startsAt: sembleBookings.startsAt,
      endsAt: sembleBookings.endsAt,
      durationMin: sembleBookings.appointmentDurationMin,
      price: sembleBookings.appointmentPrice,
      doctorName: sembleBookings.doctorName,
      locationName: sembleBookings.locationName,
      status: sembleBookings.status,
      deleted: sembleBookings.deleted,
      cancellationReason: sembleBookings.cancellationReason,
      reference: sembleBookings.reference,
      billed: sembleBookings.billed,
      sembleCreatedAt: sembleBookings.sembleCreatedAt,
      sembleUpdatedAt: sembleBookings.sembleUpdatedAt,
      onlineBookingPaymentStatus: sembleBookings.onlineBookingPaymentStatus,
      cancellationNoticeHours: sembleBookings.cancellationNoticeHours,
    })
    .from(callBookingMatches)
    .leftJoin(sembleBookings, eq(sembleBookings.sembleId, callBookingMatches.bookingSembleId))
    .leftJoin(semblePatients, eq(semblePatients.sembleId, callBookingMatches.patientSembleId))
    .where(eq(callBookingMatches.callId, callId))
    .limit(1);
  return { booking: row ?? null };
}

export type CallBooking = NonNullable<NonNullable<Awaited<ReturnType<typeof getCallBookingFields>>>["booking"]>;
