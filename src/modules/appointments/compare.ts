import type { CallAppointment } from "@/db/schema/appointments";

/**
 * Compares what was said on a call about an appointment with the Semble booking
 * that matches it. Pure functions (no database), so the rules can be tested.
 *
 * Nothing is assumed: a detail that was not said is "Not said on the call", and
 * is never counted as a match or a difference.
 */

/** A Semble booking as stored in the CRM's read-only copy of Semble. */
export type SembleBookingDetail = {
  sembleId: string;
  patientSembleId: string | null;
  patientName: string | null;
  startsAt: Date;
  endsAt: Date | null;
  status: string | null;
  deleted: boolean;
  cancellationReason: string | null;
  doctorName: string | null;
  locationName: string | null;
  appointmentTitle: string | null;
  appointmentDurationMin: number | null;
  onlineBookingPaymentStatus: string | null;
  cancellationNoticeHours: number | null;
  appointmentPrice: number | null;
  reference: string | null;
  billed: boolean | null;
  sembleCreatedAt: Date | null;
  sembleUpdatedAt: Date | null;
};

/** How the patient (and so their bookings) was found. */
export type PatientSource = "booking_match" | "lead" | "phone";

export type Verdict = "match" | "differs" | "check" | "not_said" | "not_in_semble" | "info";

export type FieldRow = { key: "patient" | "date" | "time" | "service" | "practitioner" | "location" | "status"; label: string; said: string | null; semble: string | null; verdict: Verdict; note?: string };

export type Overall = "match" | "differs" | "check" | "not_found";

export type AppointmentComparison = {
  said: CallAppointment;
  booking: SembleBookingDetail | null;
  /** How the booking's patient was found for this call. */
  patientSource: PatientSource | null;
  /** True when this is the booking the automatic booking check linked to the call. */
  linkedBooking: boolean;
  fields: FieldRow[];
  overall: Overall;
  /** Labels of the details that differ, e.g. ["Date", "Time"]. */
  differences: string[];
};

// ------------------------------------------------------------------ text helpers

const STOP = new Set(["a", "an", "the", "for", "with", "and", "of", "my", "your", "to", "in", "at", "on", "free", "appointment", "appointments", "booking", "session", "please", "mins", "min", "minutes"]);
const SYNONYMS: Record<string, string> = { tel: "telephone", phone: "telephone", call: "telephone", calls: "telephone", telephone: "telephone", gp: "gp", doctor: "gp", dr: "gp", vaccine: "vaccination", vaccination: "vaccination", jab: "vaccination", injection: "vaccination", followup: "follow", bloods: "blood", tests: "test", scan: "scan", scans: "scan", ultrasound: "scan" };

function words(s: string | null | undefined): string[] {
  if (!s) return [];
  return s
    .toLowerCase()
    .replace(/£\s?\d+(\.\d+)?/g, " ")
    .replace(/follow[\s-]*up/g, "follow")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => SYNONYMS[w] ?? w.replace(/s$/, ""));
}

/** Share of the shorter description's words found in the other (0–1). */
export function serviceSimilarity(a: string | null, b: string | null): number {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / Math.min(A.size, B.size);
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j]!;
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length]!;
}

const nameWords = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/\b(dr|mr|mrs|ms|miss|prof|doctor)\b\.?/g, " ")
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1);

/**
 * Whether two names are the same person's name, allowing for speech-to-text
 * spelling ("Kieran" / "Ciaran", "Haralambini" / "Charalambides"):
 * "same" (identical words), "similar" (a word alike enough), or "different".
 */
export function nameSimilarity(a: string | null, b: string | null): "same" | "similar" | "different" | null {
  const A = nameWords(a);
  const B = nameWords(b);
  if (!A.length || !B.length) return null;
  if (A.join(" ") === B.join(" ")) return "same";
  for (const x of A)
    for (const y of B) {
      if (x === y) return "similar";
      const longest = Math.max(x.length, y.length);
      if (longest >= 4 && 1 - levenshtein(x, y) / longest >= 0.6) return "similar";
    }
  return "different";
}

// ------------------------------------------------------------------ date/time

function parts(d: Date, timeZone: string): { day: string; time: string } {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => f.find((p) => p.type === t)?.value ?? "";
  return { day: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` };
}

/** "7:30" with no am/pm said could be 07:30 or 19:30. */
function timeIsAmbiguous(asSaid: string | null): boolean {
  if (!asSaid) return false;
  const s = asSaid.toLowerCase();
  if (/\b(am|pm|a\.m|p\.m|morning|afternoon|evening|night|noon|midday)\b/.test(s)) return false;
  const h = /(\d{1,2})/.exec(s);
  return !h || Number(h[1]) <= 12;
}

export function compareTime(said: string | null, asSaid: string | null, booked: string): { verdict: "match" | "differs"; note?: string } {
  if (said === booked) return { verdict: "match" };
  if (said && timeIsAmbiguous(asSaid)) {
    const [h1, m1] = said.split(":").map(Number);
    const [h2, m2] = booked.split(":").map(Number);
    if (m1 === m2 && h1! % 12 === h2! % 12) return { verdict: "match", note: `Said "${asSaid}" without am/pm; booked for ${booked}.` };
  }
  return { verdict: "differs" };
}

const dayLabel = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${day}T00:00:00Z`));

export function bookingStatusLabel(b: Pick<SembleBookingDetail, "status" | "deleted">): string {
  if (b.deleted) return "Cancelled / removed in Semble";
  switch (b.status) {
    case "confirmed":
      return "Confirmed";
    case "pending":
      return "Pending";
    case "processing":
      return "Processing";
    case "failed":
      return "Failed";
    default:
      return b.status ?? "Unknown";
  }
}

// ------------------------------------------------------------------ matching

type Candidate = { booking: SembleBookingDetail; source: PatientSource };

function score(a: CallAppointment, c: Candidate, ctx: { callStart: Date; linkedBookingId: string | null; timeZone: string }): number | null {
  const b = c.booking;
  const at = parts(b.startsAt, ctx.timeZone);
  const linked = b.sembleId === ctx.linkedBookingId;
  const sameDay = a.date !== null && a.date === at.day;
  const sameTime = a.time !== null && compareTime(a.time, a.timeAsSaid, at.time).verdict === "match";
  const windowEnd = ctx.callStart.getTime() + 7 * 86_400_000;
  const inWindow = (d: Date | null) => d !== null && d.getTime() >= ctx.callStart.getTime() - 10 * 60_000 && d.getTime() <= windowEnd;
  const createdAfter = inWindow(b.sembleCreatedAt);
  const changedAfter = inWindow(b.sembleUpdatedAt);
  const svc = serviceSimilarity(a.service, b.appointmentTitle) >= 0.5;
  const name = nameSimilarity(a.patientName, b.patientName);

  // A booking can only be "the" booking for what was said if something ties them together.
  const tied =
    sameDay ||
    linked ||
    (createdAfter && (a.status === "booked" || a.status === "requested")) ||
    (changedAfter && (a.status === "rescheduled" || a.status === "cancelled")) ||
    (a.status === "existing" && a.date === null && svc && b.startsAt.getTime() >= ctx.callStart.getTime());
  if (!tied) return null;
  // A day was said and the booking is on another day: only the linked booking can still match (and will show the difference).
  if (a.date !== null && !sameDay && !linked && !createdAfter && !changedAfter) return null;

  let s = 0;
  if (sameDay) s += 5;
  if (sameTime) s += sameDay ? 3 : 1;
  if (linked) s += a.status === "booked" ? 4 : 1;
  if (createdAfter && (a.status === "booked" || a.status === "requested")) s += 2;
  if (changedAfter && (a.status === "rescheduled" || a.status === "cancelled")) s += 2;
  if (svc) s += 2;
  if (name === "same" || name === "similar") s += 1;
  if (name === "different") s -= 3;
  if (a.status === "cancelled" && b.deleted) s += 2;
  if (a.status !== "cancelled" && b.deleted) s -= 1;
  if (c.source === "booking_match") s += 1;
  return s >= 3 ? s : null;
}

/**
 * Pairs each appointment said on the call with at most one Semble booking (the
 * best fit), and each booking with at most one appointment, then compares them.
 */
export function compareAppointments(
  said: CallAppointment[],
  candidates: Candidate[],
  ctx: { callStart: Date; linkedBookingId: string | null; timeZone: string },
): AppointmentComparison[] {
  const pairs: { i: number; j: number; s: number }[] = [];
  said.forEach((a, i) =>
    candidates.forEach((c, j) => {
      const s = score(a, c, ctx);
      if (s !== null) pairs.push({ i, j, s });
    }),
  );
  pairs.sort((x, y) => y.s - x.s || candidates[x.j]!.booking.startsAt.getTime() - candidates[y.j]!.booking.startsAt.getTime());
  const forSaid = new Map<number, number>();
  const used = new Set<number>();
  for (const p of pairs) {
    if (forSaid.has(p.i) || used.has(p.j)) continue;
    forSaid.set(p.i, p.j);
    used.add(p.j);
  }
  return said.map((a, i) => {
    const c = forSaid.has(i) ? candidates[forSaid.get(i)!]! : null;
    return compareOne(a, c, ctx);
  });
}

function compareOne(a: CallAppointment, c: Candidate | null, ctx: { linkedBookingId: string | null; timeZone: string }): AppointmentComparison {
  const b = c?.booking ?? null;
  const at = b ? parts(b.startsAt, ctx.timeZone) : null;
  const fields: FieldRow[] = [];

  // Patient
  const name = nameSimilarity(a.patientName, b?.patientName ?? null);
  fields.push({
    key: "patient",
    label: "Patient name",
    said: a.patientName,
    semble: b?.patientName ?? null,
    verdict: !a.patientName ? "not_said" : !b ? "info" : name === "different" ? "differs" : "match",
    note: name === "similar" ? "Spelled differently: speech-to-text often misspells names." : undefined,
  });

  // Date
  fields.push({
    key: "date",
    label: "Appointment date",
    said: a.date ? `${dayLabel(a.date)}${a.dateAsSaid ? ` ("${a.dateAsSaid}")` : ""}` : a.dateAsSaid ? `"${a.dateAsSaid}"` : null,
    semble: at ? dayLabel(at.day) : null,
    verdict: !a.date ? "not_said" : !at ? "info" : a.date === at.day ? "match" : "differs",
    note: !a.date && a.dateAsSaid ? "The exact day was not clear from the call." : undefined,
  });

  // Time
  const time = a.time && at ? compareTime(a.time, a.timeAsSaid, at.time) : null;
  fields.push({
    key: "time",
    label: "Appointment time",
    said: a.time ? `${a.time}${a.timeAsSaid && a.timeAsSaid !== a.time ? ` ("${a.timeAsSaid}")` : ""}` : a.timeAsSaid ? `"${a.timeAsSaid}"` : null,
    semble: at ? at.time : null,
    verdict: !a.time ? "not_said" : !time ? "info" : time.verdict,
    note: time?.note ?? (!a.time && a.timeAsSaid ? "No exact time was said." : undefined),
  });

  // Service
  const svc = serviceSimilarity(a.service, b?.appointmentTitle ?? null);
  fields.push({
    key: "service",
    label: "Service / treatment",
    said: a.service,
    semble: b?.appointmentTitle ?? null,
    verdict: !a.service ? "not_said" : !b ? "info" : !b.appointmentTitle ? "not_in_semble" : svc >= 0.5 ? "match" : svc > 0 ? "check" : "differs",
    note: a.service && b?.appointmentTitle && svc > 0 && svc < 0.5 ? "Partly the same wording: please check." : undefined,
  });

  // Practitioner
  const doc = nameSimilarity(a.practitioner, b?.doctorName ?? null);
  fields.push({
    key: "practitioner",
    label: "Practitioner",
    said: a.practitioner,
    semble: b?.doctorName ?? null,
    verdict: !a.practitioner ? "not_said" : !b ? "info" : !b.doctorName ? "not_in_semble" : doc === "different" ? "differs" : "match",
  });

  // Location: Semble's "location" on this account is the booking type (Clinic / Calls / Admin), not the site, so it is shown, not compared.
  fields.push({
    key: "location",
    label: "Clinic location",
    said: a.location,
    semble: b?.locationName ?? null,
    verdict: !a.location ? "not_said" : "info",
    note: b?.locationName ? "Semble records the booking type here (e.g. Clinic, Calls), so it is shown for reference, not compared." : undefined,
  });

  // Status
  let statusVerdict: Verdict = "info";
  let statusNote: string | undefined;
  if (b) {
    if (a.status === "cancelled") statusVerdict = b.deleted ? "match" : "differs";
    else if (a.status === "booked" || a.status === "rescheduled" || a.status === "existing") {
      statusVerdict = b.deleted ? "differs" : b.status === "confirmed" ? "match" : "check";
      if (b.deleted) statusNote = "Agreed on the call, but the booking is cancelled or removed in Semble.";
    } else if (a.status === "requested") {
      statusVerdict = "info";
      statusNote = b.deleted ? "Requested on the call; the booking was later cancelled in Semble." : "Requested on the call; Semble has this booking.";
    }
  }
  fields.push({ key: "status", label: "Booking status", said: STATUS_SAID[a.status], semble: b ? bookingStatusLabel(b) : null, verdict: statusVerdict, note: statusNote });

  const differences = fields.filter((f) => f.verdict === "differs").map((f) => f.label);
  const overall: Overall = !b ? "not_found" : differences.length ? "differs" : fields.some((f) => f.verdict === "check") ? "check" : "match";
  return { said: a, booking: b, patientSource: c?.source ?? null, linkedBooking: b !== null && b.sembleId === ctx.linkedBookingId, fields, overall, differences };
}

const STATUS_SAID: Record<CallAppointment["status"], string> = {
  booked: "Booked on the call",
  requested: "Requested, not confirmed on the call",
  rescheduled: "Moved to this day/time on the call",
  cancelled: "Cancelled on the call",
  existing: "Existing booking discussed",
};
