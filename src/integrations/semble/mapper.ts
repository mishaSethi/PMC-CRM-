import type { SemblePhone } from "@/db/schema/semble";
import type { SembleApiBooking, SembleApiPatient } from "./types";

/** Converts Semble records to CRM rows. Pure functions, no I/O. */

export class UnreadableRecordError extends Error {
  constructor(id: string | undefined, reason: string) {
    super(`Semble record ${id ?? "(no id)"} skipped: ${reason}`);
    this.name = "UnreadableRecordError";
  }
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export function parseSembleTime(v: unknown): Date | null {
  const s = text(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Semble dates of birth come as "YYYY-MM-DD" or a full ISO timestamp; keep the calendar date only.
 * Impossible dates (typing mistakes in Semble such as year 0000, or 31 February) become null.
 */
export function parseSembleDate(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [+m[1]!, +m[2]!, +m[3]!];
  if (y < 1850 || y > new Date().getUTCFullYear() + 1) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/**
 * Digits of a phone number in UK national form without the leading 0, so
 * "+44 7700 900123", "07700900123" and "447700900123" all become "7700900123".
 */
export function phoneDigits(n: string): string {
  let d = n.replace(/\D/g, "");
  if (d.startsWith("0044")) d = d.slice(4);
  else if (d.startsWith("44") && d.length >= 12) d = d.slice(2);
  return d.replace(/^0+/, "");
}

export type MappedPatient = {
  sembleId: string;
  title: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  dob: string | null;
  gender: string | null;
  email: string | null;
  phones: SemblePhone[];
  phoneSearch: string;
  addressLine: string | null;
  city: string | null;
  postcode: string | null;
  country: string | null;
  status: string | null;
  archived: boolean;
  deceased: boolean;
  sembleCreatedAt: Date | null;
  sembleUpdatedAt: Date | null;
};

export function mapPatient(p: SembleApiPatient): MappedPatient {
  const id = text(p.id);
  if (!id) throw new UnreadableRecordError(undefined, "no id");
  const phones: SemblePhone[] = (p.phones ?? [])
    .map((ph) => ({ type: text(ph?.phoneType), number: text(ph?.phoneNumber) }))
    .filter((ph): ph is SemblePhone => ph.number !== null);
  const firstName = text(p.firstName);
  const lastName = text(p.lastName);
  return {
    sembleId: id,
    title: text(p.title),
    firstName,
    lastName,
    fullName: text(p.fullName) ?? ([firstName, lastName].filter(Boolean).join(" ") || null),
    dob: parseSembleDate(p.dob),
    gender: text(p.gender) ?? text(p.sex),
    email: text(p.email)?.toLowerCase() ?? null,
    phones,
    phoneSearch: [...new Set(phones.map((ph) => phoneDigits(ph.number)).filter(Boolean))].join(" "),
    addressLine: text(p.address?.address),
    city: text(p.address?.city),
    postcode: text(p.address?.postcode)?.toUpperCase() ?? null,
    country: text(p.address?.country),
    status: text(p.status),
    archived: p.archived === true,
    deceased: p.deceased === true,
    sembleCreatedAt: parseSembleTime(p.createdAt),
    sembleUpdatedAt: parseSembleTime(p.updatedAt),
  };
}

export type MappedBooking = {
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
  appointmentPrice: number | null;
  reference: string | null;
  billed: boolean | null;
  sembleCreatedAt: Date | null;
  sembleUpdatedAt: Date | null;
  onlineBookingPaymentStatus: string | null;
  cancellationNoticeHours: number | null;
};

export function mapBooking(b: SembleApiBooking): MappedBooking {
  const id = text(b.id);
  if (!id) throw new UnreadableRecordError(undefined, "no id");
  const startsAt = parseSembleTime(b.start);
  if (!startsAt) throw new UnreadableRecordError(id, "missing or unreadable start time");
  const name = [text(b.patient?.firstName), text(b.patient?.lastName)].filter(Boolean).join(" ");
  const duration = b.appointment?.duration;
  const price = b.appointment?.price;
  return {
    sembleId: id,
    patientSembleId: text(b.patientId) ?? text(b.patient?.id),
    patientName: name || null,
    startsAt,
    endsAt: parseSembleTime(b.end),
    status: text(b.status),
    deleted: b.deleted === true,
    cancellationReason: text(b.cancellationReason),
    doctorName: text(b.doctorName),
    locationName: text(b.location?.name),
    appointmentTitle: text(b.appointment?.title),
    appointmentDurationMin: typeof duration === "number" && Number.isFinite(duration) ? Math.round(duration) : null,
    appointmentPrice: typeof price === "number" && Number.isFinite(price) ? price : null,
    reference: text(b.reference),
    billed: bool(b.billed),
    sembleCreatedAt: parseSembleTime(b.createdAt),
    sembleUpdatedAt: parseSembleTime(b.updatedAt),
    onlineBookingPaymentStatus: text(b.onlineBookingPaymentStatus),
    cancellationNoticeHours: typeof b.patientPortalCancellationNoticeHours === "number" && Number.isInteger(b.patientPortalCancellationNoticeHours) ? b.patientPortalCancellationNoticeHours : null,
  };
}
