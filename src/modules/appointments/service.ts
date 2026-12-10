import "server-only";

import { and, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { callAppointmentChecks, callBookingMatches, calls, callTranscripts, leadCalls, leads, sembleBookings } from "@/db/schema";
import type { CallAppointment } from "@/db/schema/appointments";
import type { CurrentUser } from "@/lib/auth/dal";
import { hasPermission, type Scope } from "@/lib/rbac/permissions";
import { callsScope, periodRange, scopeWhere, semblePatientMatches, type CallFilters } from "@/modules/calls/service";
import { compareAppointments, type AppointmentComparison, type Overall, type PatientSource, type SembleBookingDetail } from "./compare";

/**
 * Call vs Semble booking check: what was said on a call about an appointment
 * (from the transcript, see ./extract) next to the Semble booking it matches.
 *
 * The patient is found by Semble Patient ID first: the patient of the booking the
 * automatic booking check linked to the call, then the patient linked to the
 * call's lead, then (only if neither exists) the Semble patients with the caller's
 * exact phone number (at most 3). Their bookings are read from the CRM's copy of
 * Semble, so this always shows Semble's current state. Read-only: nothing is
 * written to Semble.
 */

type CallBase = { id: string; startedAt: Date; direction: "inbound" | "outbound"; fromNumber: string | null; toNumber: string | null };

export type CallComparison = {
  callId: string;
  checkStatus: "completed" | "failed";
  checkedAt: Date;
  lastError: string | null;
  /** The patients whose bookings were searched, and how they were found. */
  patients: { id: string; source: PatientSource }[];
  comparisons: AppointmentComparison[];
};

/** Bookings considered for a call: from 2 days before it to ~13 months after, made no later than 14 days after the call. */
const BEFORE_MS = 2 * 86_400_000;
const AFTER_MS = 400 * 86_400_000;
const MADE_BY_MS = 14 * 86_400_000;

export async function compareCalls(base: CallBase[], timeZone: string): Promise<Map<string, CallComparison>> {
  const out = new Map<string, CallComparison>();
  if (!base.length) return out;
  const db = getDb();
  const ids = base.map((c) => c.id);

  const [checks, matches, leadPatients, phoneMatches] = await Promise.all([
    db.select().from(callAppointmentChecks).where(inArray(callAppointmentChecks.callId, ids)),
    db.select({ callId: callBookingMatches.callId, bookingId: callBookingMatches.bookingSembleId, patientId: callBookingMatches.patientSembleId }).from(callBookingMatches).where(inArray(callBookingMatches.callId, ids)),
    db
      .select({ callId: leadCalls.callId, patientId: leads.patientSembleId })
      .from(leadCalls)
      .innerJoin(leads, eq(leads.id, leadCalls.leadId))
      .where(and(inArray(leadCalls.callId, ids), sql`${leads.patientSembleId} is not null`)),
    semblePatientMatches(base),
  ]);
  const checkOf = new Map(checks.map((c) => [c.callId, c]));
  const matchOf = new Map(matches.map((m) => [m.callId, m]));
  const leadOf = new Map(leadPatients.map((l) => [l.callId, l.patientId!]));

  // Patients per call, by Patient ID first; phone numbers only when no Patient ID is linked.
  const patientsOf = new Map<string, { id: string; source: PatientSource }[]>();
  for (const c of base) {
    const list: { id: string; source: PatientSource }[] = [];
    const add = (id: string | null | undefined, source: PatientSource) => {
      if (id && !list.some((p) => p.id === id)) list.push({ id, source });
    };
    add(matchOf.get(c.id)?.patientId, "booking_match");
    add(leadOf.get(c.id), "lead");
    if (!list.length) {
      const m = phoneMatches.get(c.id);
      if (m?.status === "found") for (const p of m.patients) add(p.id, "phone");
    }
    patientsOf.set(c.id, list);
  }

  const allPatients = [...new Set([...patientsOf.values()].flat().map((p) => p.id))];
  const minStart = Math.min(...base.map((c) => c.startedAt.getTime()));
  const maxStart = Math.max(...base.map((c) => c.startedAt.getTime()));
  const bookings: SembleBookingDetail[] = allPatients.length
    ? await db
        .select({
          sembleId: sembleBookings.sembleId,
          patientSembleId: sembleBookings.patientSembleId,
          patientName: sembleBookings.patientName,
          startsAt: sembleBookings.startsAt,
          endsAt: sembleBookings.endsAt,
          status: sembleBookings.status,
          deleted: sembleBookings.deleted,
          cancellationReason: sembleBookings.cancellationReason,
          doctorName: sembleBookings.doctorName,
          locationName: sembleBookings.locationName,
          appointmentTitle: sembleBookings.appointmentTitle,
          appointmentDurationMin: sembleBookings.appointmentDurationMin,
          appointmentPrice: sembleBookings.appointmentPrice,
          reference: sembleBookings.reference,
          billed: sembleBookings.billed,
          sembleCreatedAt: sembleBookings.sembleCreatedAt,
          sembleUpdatedAt: sembleBookings.sembleUpdatedAt,
          onlineBookingPaymentStatus: sembleBookings.onlineBookingPaymentStatus,
          cancellationNoticeHours: sembleBookings.cancellationNoticeHours,
        })
        .from(sembleBookings)
        .where(
          and(
            inArray(sembleBookings.patientSembleId, allPatients),
            gte(sembleBookings.startsAt, new Date(minStart - BEFORE_MS)),
            lt(sembleBookings.startsAt, new Date(maxStart + AFTER_MS)),
          ),
        )
    : [];
  const bookingsOf = new Map<string, SembleBookingDetail[]>();
  for (const b of bookings) {
    const list = bookingsOf.get(b.patientSembleId!) ?? [];
    list.push(b);
    bookingsOf.set(b.patientSembleId!, list);
  }

  for (const c of base) {
    const check = checkOf.get(c.id);
    if (!check) continue;
    const t = c.startedAt.getTime();
    const patients = patientsOf.get(c.id) ?? [];
    const candidates = patients.flatMap((p) =>
      (bookingsOf.get(p.id) ?? [])
        .filter((b) => b.startsAt.getTime() >= t - BEFORE_MS && b.startsAt.getTime() < t + AFTER_MS && (!b.sembleCreatedAt || b.sembleCreatedAt.getTime() <= t + MADE_BY_MS))
        .map((booking) => ({ booking, source: p.source })),
    );
    out.set(c.id, {
      callId: c.id,
      checkStatus: check.status === "failed" ? "failed" : "completed",
      checkedAt: check.checkedAt,
      lastError: check.lastError,
      patients,
      comparisons: compareAppointments(check.appointments as CallAppointment[], candidates, {
        callStart: c.startedAt,
        linkedBookingId: matchOf.get(c.id)?.bookingId ?? null,
        timeZone,
      }),
    });
  }
  return out;
}

/** The booking check for one call (call details popup). Null when the user may not see it. */
export async function getCallBookingComparison(user: CurrentUser, callId: string, timeZone: string) {
  const scope = callsScope(user);
  if (!scope || !hasPermission(user.permissions, "semble.read")) return null;
  const db = getDb();
  const [row] = await db
    .select({ id: calls.id, startedAt: calls.startedAt, direction: calls.direction, fromNumber: calls.fromNumber, toNumber: calls.toNumber, transcript: callTranscripts.status })
    .from(calls)
    .leftJoin(callTranscripts, eq(callTranscripts.callId, calls.id))
    .where(and(eq(calls.id, callId), scopeWhere(user, scope)))
    .limit(1);
  if (!row) return null;
  const result = (await compareCalls([row], timeZone)).get(callId) ?? null;
  return { transcribed: row.transcript === "completed", result };
}

// ------------------------------------------------------------------ Semble → Call vs Booking page

export const VERDICTS = {
  differs: "Different in Semble",
  check: "Please check",
  match: "Matches Semble",
  not_found: "No booking found in Semble",
} as const satisfies Record<Overall, string>;
export type VerdictFilter = keyof typeof VERDICTS;

export type ComparisonFilters = Pick<CallFilters, "period" | "from" | "to"> & { verdict?: VerdictFilter; page: number };
export const COMPARISON_PAGE_SIZE = 50;

/**
 * Every checked call in the period with at least one appointment discussed, one
 * row per appointment, newest call first, optionally only one verdict.
 */
export async function listBookingComparisons(user: CurrentUser, scope: Scope, f: ComparisonFilters, timeZone: string) {
  const { start, end } = periodRange(f, timeZone);
  const where: (SQL | undefined)[] = [scopeWhere(user, scope), sql`jsonb_array_length(${callAppointmentChecks.appointments}) > 0`];
  if (start) where.push(gte(calls.startedAt, start));
  if (end) where.push(lt(calls.startedAt, end));
  const base = await getDb()
    .select({
      id: calls.id,
      startedAt: calls.startedAt,
      direction: calls.direction,
      fromNumber: calls.fromNumber,
      fromName: calls.fromName,
      toNumber: calls.toNumber,
      toName: calls.toName,
      xelionUserName: calls.xelionUserName,
      phoneLineName: calls.phoneLineName,
    })
    .from(callAppointmentChecks)
    .innerJoin(calls, eq(calls.id, callAppointmentChecks.callId))
    .where(and(...where))
    .orderBy(desc(calls.startedAt))
    .limit(3000);
  const compared = await compareCalls(base, timeZone);
  const rows = base.flatMap((c) =>
    (compared.get(c.id)?.comparisons ?? []).map((cmp, i) => ({ key: `${c.id}:${i}`, call: c, patients: compared.get(c.id)!.patients, ...cmp })),
  );
  const counts = Object.fromEntries(Object.keys(VERDICTS).map((k) => [k, rows.filter((r) => r.overall === k).length])) as Record<VerdictFilter, number>;
  const shown = f.verdict ? rows.filter((r) => r.overall === f.verdict) : rows;
  const page = shown.slice((f.page - 1) * COMPARISON_PAGE_SIZE, f.page * COMPARISON_PAGE_SIZE);
  return { rows: page, total: shown.length, all: rows.length, counts, capped: base.length === 3000 };
}

export type ComparisonRow = Awaited<ReturnType<typeof listBookingComparisons>>["rows"][number];
