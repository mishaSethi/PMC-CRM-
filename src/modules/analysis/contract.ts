import { z } from "zod";
import type { CallAnalysisResult } from "@/db/schema";

/**
 * What the AI is asked to return for each call, and the words the CRM uses
 * to show it. Shared by the worker, the server and the browser (no secrets).
 */

/** Why an answered call did not end in a booking. */
export const NOT_BOOKED_REASONS = {
  service_not_offered: "Service not offered",
  service_not_available: "No availability / waiting time",
  doctor_not_available: "Doctor or clinician not available",
  location_not_available: "Not offered at that location",
  location_too_far: "Location too far / inconvenient",
  price_too_high: "Price too high",
  no_suitable_time: "No suitable day or time",
  needs_to_think: "Wants to think / check with someone",
  will_call_back: "Caller will call back",
  information_only: "Only wanted information",
  insurance_or_nhs: "Insurance / NHS route",
  competitor: "Going elsewhere / competitor",
  not_eligible: "Not suitable / not eligible",
  call_handling: "Booking not offered / call handling",
  call_dropped: "Call cut off / technical",
  existing_booking_admin: "Admin about an existing booking",
  other: "Other",
} as const;
export type NotBookedReasonKey = keyof typeof NOT_BOOKED_REASONS;

export const BOOKING_OUTCOMES = {
  booked: "Booked",
  provisional: "Provisionally booked / on hold",
  callback_promised: "Clinic to call back",
  caller_will_call_back: "Caller to call back",
  not_booked: "Not booked",
  not_applicable: "No booking needed",
} as const;

/** The simple booking status shown in the Calls list. */
export const BOOKING_STATUS = {
  booked: "Booked",
  pending: "Pending",
  not_booked: "Not booked",
} as const;
export type BookingStatusKey = keyof typeof BOOKING_STATUS;

export const INTENTS = {
  book_appointment: "Book an appointment",
  price_enquiry: "Price enquiry",
  service_information: "Service information",
  reschedule_or_cancel: "Reschedule / cancel",
  results_or_reports: "Results / reports",
  paperwork_or_letter: "Paperwork / letter",
  prescription: "Prescription",
  complaint: "Complaint",
  follow_up: "Follow-up",
  other: "Other",
} as const;

export const CALLER_TYPES = {
  new_patient: "New patient",
  existing_patient: "Existing patient",
  relative_or_carer: "Relative / carer",
  business_or_employer: "Business / employer",
  healthcare_professional: "Healthcare professional",
  other: "Other",
  unknown: "Unknown",
} as const;

const SENTIMENT = ["positive", "neutral", "negative"] as const;
const LEVELS = ["high", "medium", "low", "none"] as const;

const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const nullableString = { type: ["string", "null"] };

/** JSON schema sent to the model (strict structured output). */
export const ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "summary",
    "caller_type",
    "intent",
    "service_requested",
    "location_requested",
    "booking_outcome",
    "booking_status",
    "not_booked_reasons",
    "opportunity",
    "follow_up",
    "sentiment",
    "staff_handling",
    "patient",
    "competitor_mentioned",
    "key_quotes",
  ],
  properties: {
    summary: { type: "string", description: "2–3 plain sentences: who called, what they wanted, what happened." },
    caller_type: { type: "string", enum: keys(CALLER_TYPES) },
    intent: { type: "string", enum: keys(INTENTS) },
    service_requested: { ...nullableString, description: "The clinic service discussed, using the exact name from the service list when one fits; null if none." },
    location_requested: { ...nullableString, description: "The clinic location the caller wanted, using the exact name from the location list when one fits; null if not said." },
    booking_outcome: { type: "string", enum: keys(BOOKING_OUTCOMES) },
    booking_status: {
      type: "string",
      enum: keys(BOOKING_STATUS),
      description:
        "booked = staff confirmed a specific appointment (day and time) on this call, or the call facts say a confirmed booking was found. " +
        "pending = an appointment was discussed (times offered, slot held, caller to confirm, clinic to call back to arrange) but NOT confirmed on the call. " +
        "not_booked = no appointment was made and none is pending (including calls that were not about an appointment).",
    },
    not_booked_reasons: {
      type: "array",
      description: "Why no booking was made, most important first. Empty when booked or no booking was needed.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["category", "detail"],
        properties: { category: { type: "string", enum: keys(NOT_BOOKED_REASONS) }, detail: { type: "string", description: "One short sentence in plain words." } },
      },
    },
    opportunity: {
      type: "object",
      additionalProperties: false,
      required: ["score", "level", "summary", "recommended_action"],
      properties: {
        score: { type: "integer", description: "0–100: how likely this caller would book with a good follow-up. 0 when booked, not a patient enquiry, or no booking possible." },
        level: { type: "string", enum: LEVELS },
        summary: { type: "string", description: "One sentence: the opportunity, e.g. 'Wants ADHD assessment for son, put off by price – offer payment options.'" },
        recommended_action: { type: "string", description: "The next step for the clinic, in a few words." },
      },
    },
    follow_up: {
      type: "object",
      additionalProperties: false,
      required: ["needed", "promised_by_staff", "due", "note"],
      properties: {
        needed: { type: "boolean" },
        promised_by_staff: { type: "boolean", description: "Staff promised to call or email back." },
        due: { ...nullableString, description: "When, if a time was agreed (as said, e.g. 'by 5pm today')." },
        note: nullableString,
      },
    },
    sentiment: {
      type: "object",
      additionalProperties: false,
      required: ["caller", "staff", "reason"],
      properties: { caller: { type: "string", enum: SENTIMENT }, staff: { type: "string", enum: SENTIMENT }, reason: { type: "string" } },
    },
    staff_handling: {
      type: "object",
      additionalProperties: false,
      required: ["score", "offered_booking", "took_contact_details", "notes"],
      properties: {
        score: { type: "integer", description: "0–10: how well the call was handled (greeting, listening, offering a booking, clear information)." },
        offered_booking: { type: "boolean" },
        took_contact_details: { type: "boolean" },
        notes: { type: "string", description: "One sentence: what went well or could be better." },
      },
    },
    patient: {
      type: "object",
      additionalProperties: false,
      description: "Only details actually said on the call. Never guess, complete or make up a detail: use null (or an empty list) when it was not said clearly.",
      required: ["name", "date_of_birth", "email", "caller_relation", "phone_number", "address", "other_details"],
      properties: {
        name: { ...nullableString, description: "The patient's full name as said on the call (not the staff member's). If only a first name was said, give just that. null if not said." },
        date_of_birth: { ...nullableString, description: "YYYY-MM-DD only if the full date of birth (day, month and year) was said, else null." },
        email: { ...nullableString, description: "Email address as spelled out on the call, else null." },
        caller_relation: { ...nullableString, description: "Who called if not the patient, e.g. 'mother', 'employer'. null if the caller is the patient." },
        phone_number: { ...nullableString, description: "A phone number the caller gave on the call (digits only, e.g. 07700900123), else null. Not the clinic's number." },
        address: { ...nullableString, description: "Address or postcode the caller gave, as said, else null." },
        other_details: {
          type: "array",
          items: { type: "string" },
          description: "Other personal details said on the call, each as 'Label: value', e.g. 'Age: 42', 'NHS number given', 'Insurer: Bupa', 'Employer: Tesco'. No medical details beyond the reason for the call. Empty if none.",
        },
      },
    },
    competitor_mentioned: { ...nullableString, description: "Another clinic or provider the caller mentioned, else null." },
    key_quotes: { type: "array", items: { type: "string" }, description: "Up to 3 short quotes from the caller that show the need or the objection." },
  },
} as const;

/** Checks the model's answer and turns it into the stored form. */
const answerSchema = z.object({
  summary: z.string(),
  caller_type: z.string(),
  intent: z.string(),
  service_requested: z.string().nullable(),
  location_requested: z.string().nullable(),
  booking_outcome: z.string(),
  booking_status: z.string(),
  not_booked_reasons: z.array(z.object({ category: z.string(), detail: z.string() })),
  opportunity: z.object({ score: z.number(), level: z.enum(LEVELS), summary: z.string(), recommended_action: z.string() }),
  follow_up: z.object({ needed: z.boolean(), promised_by_staff: z.boolean(), due: z.string().nullable(), note: z.string().nullable() }),
  sentiment: z.object({ caller: z.string(), staff: z.string(), reason: z.string() }),
  staff_handling: z.object({ score: z.number(), offered_booking: z.boolean(), took_contact_details: z.boolean(), notes: z.string() }),
  patient: z.object({
    name: z.string().nullable(),
    date_of_birth: z.string().nullable(),
    email: z.string().nullable(),
    caller_relation: z.string().nullable(),
    phone_number: z.string().nullable(),
    address: z.string().nullable(),
    other_details: z.array(z.string()),
  }),
  competitor_mentioned: z.string().nullable(),
  key_quotes: z.array(z.string()),
});

// ------------------------------------------------------------------ checks on extracted patient details
// The AI is told never to guess; these checks also drop anything that cannot be right,
// so a wrong value is never shown as if it came from the call.

/** Text the AI sometimes uses instead of null. */
const NOT_SAID = /^(unknown|not (said|given|mentioned|provided|stated)|n\/?a|none|null|-+|caller|patient|the caller|the patient)$/i;

function text(v: string | null | undefined, max = 200): string | null {
  const t = v?.replace(/\s+/g, " ").trim();
  return t && !NOT_SAID.test(t) ? t.slice(0, max) : null;
}

/** The patient's name: letters needed, and never the staff member who took the call. */
export function cleanName(v: string | null | undefined, staffName?: string | null): string | null {
  const t = text(v, 100);
  if (!t || !/\p{L}/u.test(t) || /\d/.test(t)) return null;
  if (staffName && t.toLowerCase() === staffName.replace(/\s+/g, " ").trim().toLowerCase()) return null;
  return t;
}

/** YYYY-MM-DD that is a real calendar date, from 1900 up to the day of the call. */
export function cleanDob(v: string | null | undefined, onOrBefore: Date = new Date()): string | null {
  const m = v?.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  if (y < 1900 || date.getTime() > onOrBefore.getTime()) return null;
  return m[0];
}

/** A UK or international phone number: 10–13 digits (a leading + is kept). */
export function cleanPhone(v: string | null | undefined): string | null {
  const t = v?.trim();
  if (!t) return null;
  const digits = t.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13) return null;
  return (t.startsWith("+") ? "+" : "") + digits;
}

export function cleanEmail(v: string | null | undefined): string | null {
  const t = v?.trim().toLowerCase();
  return t && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(t) && t.length <= 200 ? t : null;
}

/**
 * Booked / Pending / Not booked for a call. A confirmed Semble booking after the
 * call always counts as booked. Analyses from before booking_status existed are
 * read from their detailed outcome.
 */
export function callBookingStatus(r: { bookingStatus?: string | null; bookingOutcome?: string | null; intent?: string | null } | null, confirmedInSemble: boolean): BookingStatusKey | null {
  if (confirmedInSemble) return "booked";
  if (!r) return null;
  if (r.bookingStatus && Object.hasOwn(BOOKING_STATUS, r.bookingStatus)) return r.bookingStatus as BookingStatusKey;
  switch (r.bookingOutcome) {
    case "booked":
      return "booked";
    case "provisional":
      return "pending";
    case "callback_promised":
    case "caller_will_call_back":
      return r.intent === "book_appointment" ? "pending" : "not_booked";
    case "not_booked":
    case "not_applicable":
      return "not_booked";
    default:
      return null;
  }
}

export function parseAnswer(raw: unknown, call: { staffName?: string | null; startedAt?: Date } = {}): CallAnalysisResult {
  const a = answerSchema.parse(raw);
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));
  const bookingStatus = Object.hasOwn(BOOKING_STATUS, a.booking_status) ? a.booking_status : (callBookingStatus({ bookingOutcome: a.booking_outcome, intent: a.intent }, false) ?? "not_booked");
  return {
    summary: a.summary,
    callerType: a.caller_type,
    intent: a.intent,
    serviceRequested: a.service_requested,
    locationRequested: a.location_requested,
    // Keep the two booking answers consistent: a confirmed booking is "booked" in both.
    bookingOutcome: bookingStatus === "booked" ? "booked" : a.booking_outcome === "booked" ? (bookingStatus === "pending" ? "provisional" : "not_booked") : a.booking_outcome,
    bookingStatus,
    notBookedReasons: a.not_booked_reasons.filter((r) => Object.hasOwn(NOT_BOOKED_REASONS, r.category)),
    opportunity: { score: clamp(a.opportunity.score, 100), level: a.opportunity.level, summary: a.opportunity.summary, recommendedAction: a.opportunity.recommended_action },
    followUp: { needed: a.follow_up.needed, promisedByStaff: a.follow_up.promised_by_staff, due: a.follow_up.due, note: a.follow_up.note },
    sentiment: a.sentiment,
    staffHandling: { score: clamp(a.staff_handling.score, 10), offeredBooking: a.staff_handling.offered_booking, tookContactDetails: a.staff_handling.took_contact_details, notes: a.staff_handling.notes },
    patient: {
      name: cleanName(a.patient.name, call.staffName),
      dateOfBirth: cleanDob(a.patient.date_of_birth, call.startedAt),
      email: cleanEmail(a.patient.email),
      callerRelation: text(a.patient.caller_relation, 60),
      phoneNumber: cleanPhone(a.patient.phone_number),
      address: text(a.patient.address),
      otherDetails: [...new Set(a.patient.other_details.map((d) => text(d, 120)).filter((d): d is string => d !== null))].slice(0, 8),
    },
    competitorMentioned: a.competitor_mentioned,
    keyQuotes: a.key_quotes.slice(0, 3),
  };
}

/** Score → level shown in the CRM (the AI's own level is kept too). */
export function scoreLevel(score: number | null): "high" | "medium" | "low" | null {
  if (score === null) return null;
  return score >= 70 ? "high" : score >= 40 ? "medium" : "low";
}

/**
 * Missed opportunity priority, assigned automatically from the AI opportunity
 * score (same bands as scoreLevel). Score 0 means booked, not a patient enquiry
 * or no booking possible, so it is not an opportunity at all.
 */
export const OPPORTUNITY_LEVELS = {
  priority: { label: "Priority", min: 70, max: 100, description: "Very likely to book with a good follow-up – call back first" },
  medium: { label: "Medium", min: 40, max: 69, description: "Worth a follow-up when there is time" },
  low: { label: "Low", min: 1, max: 39, description: "Some chance of booking" },
} as const;
export type OpportunityLevel = keyof typeof OPPORTUNITY_LEVELS;
/** Lowest and highest score that counts as a missed opportunity at all. */
export const OPPORTUNITY_MIN_SCORE = OPPORTUNITY_LEVELS.low.min;
export const OPPORTUNITY_MAX_SCORE = OPPORTUNITY_LEVELS.priority.max;

export function parseOpportunityLevel(v: string | undefined): OpportunityLevel | undefined {
  return v && Object.hasOwn(OPPORTUNITY_LEVELS, v) ? (v as OpportunityLevel) : undefined;
}
