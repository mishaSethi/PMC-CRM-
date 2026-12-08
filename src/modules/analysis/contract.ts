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
      required: ["name", "date_of_birth", "email", "caller_relation"],
      properties: {
        name: { ...nullableString, description: "The patient's full name as said on the call (not the staff member's). null if not said." },
        date_of_birth: { ...nullableString, description: "YYYY-MM-DD if a full date of birth was said, else null." },
        email: nullableString,
        caller_relation: { ...nullableString, description: "Who called if not the patient, e.g. 'mother', 'employer'." },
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
  not_booked_reasons: z.array(z.object({ category: z.string(), detail: z.string() })),
  opportunity: z.object({ score: z.number(), level: z.enum(LEVELS), summary: z.string(), recommended_action: z.string() }),
  follow_up: z.object({ needed: z.boolean(), promised_by_staff: z.boolean(), due: z.string().nullable(), note: z.string().nullable() }),
  sentiment: z.object({ caller: z.string(), staff: z.string(), reason: z.string() }),
  staff_handling: z.object({ score: z.number(), offered_booking: z.boolean(), took_contact_details: z.boolean(), notes: z.string() }),
  patient: z.object({ name: z.string().nullable(), date_of_birth: z.string().nullable(), email: z.string().nullable(), caller_relation: z.string().nullable() }),
  competitor_mentioned: z.string().nullable(),
  key_quotes: z.array(z.string()),
});

export function parseAnswer(raw: unknown): CallAnalysisResult {
  const a = answerSchema.parse(raw);
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));
  const dob = a.patient.date_of_birth && /^\d{4}-\d{2}-\d{2}$/.test(a.patient.date_of_birth) ? a.patient.date_of_birth : null;
  return {
    summary: a.summary,
    callerType: a.caller_type,
    intent: a.intent,
    serviceRequested: a.service_requested,
    locationRequested: a.location_requested,
    bookingOutcome: a.booking_outcome,
    notBookedReasons: a.not_booked_reasons.filter((r) => r.category in NOT_BOOKED_REASONS),
    opportunity: { score: clamp(a.opportunity.score, 100), level: a.opportunity.level, summary: a.opportunity.summary, recommendedAction: a.opportunity.recommended_action },
    followUp: { needed: a.follow_up.needed, promisedByStaff: a.follow_up.promised_by_staff, due: a.follow_up.due, note: a.follow_up.note },
    sentiment: a.sentiment,
    staffHandling: { score: clamp(a.staff_handling.score, 10), offeredBooking: a.staff_handling.offered_booking, tookContactDetails: a.staff_handling.took_contact_details, notes: a.staff_handling.notes },
    patient: { name: a.patient.name, dateOfBirth: dob, email: a.patient.email, callerRelation: a.patient.caller_relation },
    competitorMentioned: a.competitor_mentioned,
    keyQuotes: a.key_quotes.slice(0, 3),
  };
}

/** Score → level shown in the CRM (the AI's own level is kept too). */
export function scoreLevel(score: number | null): "high" | "medium" | "low" | null {
  if (score === null) return null;
  return score >= 70 ? "high" : score >= 40 ? "medium" : "low";
}
