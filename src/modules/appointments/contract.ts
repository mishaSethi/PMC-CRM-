import { z } from "zod";
import type { CallAppointment } from "@/db/schema/appointments";

/**
 * What Grok returns for "which appointments were discussed on this call", and
 * the checks applied before anything is saved. Nothing is filled in that was
 * not said: a value Grok cannot tie to the transcript is dropped (set to null).
 */

export const APPOINTMENT_STATUSES = {
  booked: "Booked on the call",
  requested: "Requested, not confirmed",
  rescheduled: "Moved on the call",
  cancelled: "Cancelled on the call",
  existing: "Existing booking discussed",
} as const satisfies Record<CallAppointment["status"], string>;

const nullableString = { type: ["string", "null"] } as const;

export const APPOINTMENT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["appointments"],
  properties: {
    appointments: {
      type: "array",
      description: "Each appointment discussed on the call. Empty when no specific appointment was discussed.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["status", "patient_name", "date", "date_as_said", "time", "time_as_said", "service", "practitioner", "location", "quote"],
        properties: {
          status: {
            type: "string",
            enum: Object.keys(APPOINTMENT_STATUSES),
            description:
              "booked = staff confirmed this appointment on the call. requested = the caller asked for it or staff offered it, but it was NOT confirmed. " +
              "rescheduled = an existing appointment was moved to this new day/time (give the NEW day/time). cancelled = an appointment was cancelled. " +
              "existing = an appointment already booked before the call was talked about (e.g. checking the time).",
          },
          patient_name: { ...nullableString, description: "The patient the appointment is for, as said on the call; null if not said." },
          date: { ...nullableString, description: "YYYY-MM-DD, only if the day is clear from what was said (use the call date for words like 'tomorrow' or 'next Tuesday'); else null." },
          date_as_said: { ...nullableString, description: "The day exactly as said, e.g. 'next Tuesday' or 'the 14th'; null if no day was said." },
          time: { ...nullableString, description: "HH:MM 24-hour, only if a specific time was said; else null." },
          time_as_said: { ...nullableString, description: "The time exactly as said, e.g. 'half two'; null if no time was said." },
          service: { ...nullableString, description: "The service or treatment as said, e.g. 'ear wax removal'; null if not said." },
          practitioner: { ...nullableString, description: "The doctor/practitioner named for the appointment; null if not named." },
          location: { ...nullableString, description: "The clinic location named for the appointment; null if not named." },
          quote: { ...nullableString, description: "The words from the transcript where the appointment was agreed or discussed, copied exactly (one or two lines)." },
        },
      },
    },
  },
} as const;

const AnswerSchema = z.object({
  appointments: z.array(
    z.object({
      status: z.string(),
      patient_name: z.string().nullable(),
      date: z.string().nullable(),
      date_as_said: z.string().nullable(),
      time: z.string().nullable(),
      time_as_said: z.string().nullable(),
      service: z.string().nullable(),
      practitioner: z.string().nullable(),
      location: z.string().nullable(),
      quote: z.string().nullable(),
    }),
  ),
});

const PLACEHOLDER = /^(n\/?a|none|null|unknown|not (said|stated|mentioned|given)|-|—)$/i;

function clean(v: string | null, max = 200): string | null {
  const t = v?.replace(/\s+/g, " ").trim();
  if (!t || PLACEHOLDER.test(t)) return null;
  return t.slice(0, max);
}

/** YYYY-MM-DD that is a real day, from the day before the call up to ~13 months after it. */
export function cleanAppointmentDate(v: string | null, callDay: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v?.trim() ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  const call = new Date(`${callDay}T00:00:00Z`).getTime();
  const days = (date.getTime() - call) / 86_400_000;
  return days >= -1 && days <= 400 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** HH:MM 24-hour. */
export function cleanAppointmentTime(v: string | null): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v?.trim() ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Checks Grok's answer. `transcript` is the text Grok was given (to check quotes),
 * `callDay` the call's date (YYYY-MM-DD, clinic time). A date or time is kept only
 * if the words it came from were said; an appointment with nothing usable is dropped.
 */
export function parseAppointments(raw: unknown, { transcript, callDay }: { transcript: string; callDay: string }): CallAppointment[] {
  const a = AnswerSchema.parse(raw);
  const said = squash(transcript);
  const wasSaid = (s: string | null) => Boolean(s && squash(s) && said.includes(squash(s)));
  const out: CallAppointment[] = [];
  const seen = new Set<string>();
  for (const x of a.appointments) {
    if (!Object.hasOwn(APPOINTMENT_STATUSES, x.status)) continue;
    const dateAsSaid = clean(x.date_as_said, 80);
    const timeAsSaid = clean(x.time_as_said, 80);
    // A day/time must come from words actually on the call (speech-to-text is copied as is).
    const date = dateAsSaid ? cleanAppointmentDate(x.date, callDay) : null;
    const time = timeAsSaid ? cleanAppointmentTime(x.time) : null;
    const quote = clean(x.quote, 400);
    const item: CallAppointment = {
      status: x.status as CallAppointment["status"],
      patientName: clean(x.patient_name, 120),
      date,
      dateAsSaid,
      time,
      timeAsSaid,
      service: clean(x.service, 160),
      practitioner: clean(x.practitioner, 120),
      location: clean(x.location, 120),
      quote: quote && wasSaid(quote) ? quote : null,
    };
    if (!item.date && !item.dateAsSaid && !item.time && !item.service) continue;
    // The same appointment listed twice is saved once.
    const key = [item.status, item.date ?? item.dateAsSaid, item.time ?? item.timeAsSaid, item.service].join("|").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.slice(0, 6);
}
