import { addDays, daysBetween, parseDay, todayIn } from "@/lib/dates";
import type { NotBookedReasonKey } from "@/modules/analysis/contract";

/**
 * Rules shared by the external analytics API (/api/analytics/*): dates, clinics,
 * parameters and response shapes. Pure (no database, no secrets) so it is unit-tested.
 * Endpoints: src/app/api/analytics/*; queries: ./queries.ts; requests: ./http.ts.
 */

/** Days and hours are UK clinic time, whatever the server's own time zone. */
export const API_TIME_ZONE = "Europe/London";
/** Default range when `from` is left out: the 30 days ending on `to`. */
export const DEFAULT_RANGE_DAYS = 30;
/** Longest range one request may ask for. */
export const MAX_RANGE_DAYS = 366;

/**
 * Clinic = the Xelion phone line a call came in on (or went out from). Lines not
 * listed here (staff lines such as "Merima" or "Laiba") count only in "All".
 * Several lines can report as one clinic (Manchester Clinic Room → Manchester).
 */
export const CLINIC_LINES: Readonly<Record<string, string>> = {
  London: "London",
  Birmingham: "Birmingham",
  Derby: "Derby",
  Newcastle: "Newcastle",
  Oxford: "Oxford",
  Leicester: "Leicester",
  Manchester: "Manchester",
  "Manchester Clinic Room": "Manchester",
  "Sutton Coldfield": "Sutton Coldfield",
  Overflow: "Overflow",
  "Medical Travel Company": "Medical Travel Company",
};

/** The clinic names the API reports, in a fixed order. */
export const CLINICS: readonly string[] = [...new Set(Object.values(CLINIC_LINES))];
export const ALL = "All";

export type ApiQuery = {
  /** First day, inclusive (YYYY-MM-DD, UK). */
  from: string;
  /** Last day, inclusive. */
  to: string;
  /** One clinic only (plus "All"), or every clinic. */
  clinic: string | null;
};

export type QueryResult = { ok: true; query: ApiQuery } | { ok: false; message: string };

/** Reads and checks from / to / clinic. Unknown parameters are ignored. */
export function parseQuery(params: URLSearchParams, now = new Date()): QueryResult {
  const rawTo = params.get("to");
  const rawFrom = params.get("from");
  const to = rawTo === null ? todayIn(API_TIME_ZONE, now) : parseDay(rawTo);
  if (!to) return { ok: false, message: "Invalid parameter: to must be a real date in the form YYYY-MM-DD" };
  const from = rawFrom === null ? addDays(to, -(DEFAULT_RANGE_DAYS - 1)) : parseDay(rawFrom);
  if (!from) return { ok: false, message: "Invalid parameter: from must be a real date in the form YYYY-MM-DD" };
  if (from > to) return { ok: false, message: "Invalid parameter: from must not be after to" };
  if (daysBetween(from, to) > MAX_RANGE_DAYS) return { ok: false, message: `Invalid parameter: the range can be at most ${MAX_RANGE_DAYS} days` };

  const rawClinic = params.get("clinic");
  let clinic: string | null = null;
  if (rawClinic !== null && rawClinic.trim() !== "" && rawClinic.trim().toLowerCase() !== ALL.toLowerCase()) {
    clinic = CLINICS.find((c) => c.toLowerCase() === rawClinic.trim().toLowerCase()) ?? null;
    if (!clinic) return { ok: false, message: `Invalid parameter: clinic must be one of ${CLINICS.join(", ")}` };
  }
  return { ok: true, query: { from, to, clinic } };
}

/** Every day from `from` to `to`, inclusive. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The clinic rows a response holds: "All" first, then one clinic or all of them. */
export function clinicsFor(q: ApiQuery): string[] {
  return [ALL, ...(q.clinic ? [q.clinic] : CLINICS)];
}

/* ------------------------------------------------------------ calls daily */

export const DAILY_FIELDS = ["total", "incoming", "outgoing", "answered", "missed", "noPickup", "voicemail", "noResult", "booked"] as const;
export type DailyCounts = Record<(typeof DAILY_FIELDS)[number], number>;
export type DailyRow = { day: string; clinic: string } & DailyCounts;

const zeroDaily = (): DailyCounts => Object.fromEntries(DAILY_FIELDS.map((f) => [f, 0])) as DailyCounts;

/** One row per day × clinic, newest day first, zeros where nothing happened. */
export function fillDaily(q: ApiQuery, found: DailyRow[]): DailyRow[] {
  const byKey = new Map(found.map((r) => [`${r.day}|${r.clinic}`, r]));
  const clinics = clinicsFor(q);
  return eachDay(q.from, q.to)
    .reverse()
    .flatMap((day) => clinics.map((clinic) => byKey.get(`${day}|${clinic}`) ?? { day, clinic, ...zeroDaily() }));
}

/* ----------------------------------------------------------- calls hourly */

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const HOURLY_FIELDS = ["incoming", "answered", "missed", "voicemail", "booked"] as const;
export type HourlyCounts = Record<(typeof HOURLY_FIELDS)[number], number>;
export type HourlyRow = { clinic: string; dayOfWeek: number; dayName: string; hour: number } & HourlyCounts;

/** All 168 weekday × hour slots per clinic (Sunday 00:00 first), zeros where nothing happened. */
export function fillHourly(q: ApiQuery, found: HourlyRow[]): HourlyRow[] {
  const byKey = new Map(found.map((r) => [`${r.clinic}|${r.dayOfWeek}|${r.hour}`, r]));
  const out: HourlyRow[] = [];
  for (const clinic of clinicsFor(q))
    for (let dow = 0; dow < 7; dow++)
      for (let hour = 0; hour < 24; hour++)
        out.push(
          byKey.get(`${clinic}|${dow}|${hour}`) ?? { clinic, dayOfWeek: dow, dayName: DAY_NAMES[dow]!, hour, incoming: 0, answered: 0, missed: 0, voicemail: 0, booked: 0 },
        );
  return out;
}

/* --------------------------------------------------------------- keywords */

/** API names for the CRM's keyword kinds. */
export const KEYWORD_KINDS = { offered: "offered", not_offered: "unoffered", competitor: "competitor" } as const;
export type KeywordKind = (typeof KEYWORD_KINDS)[keyof typeof KEYWORD_KINDS];

export function parseKeywordKind(params: URLSearchParams): { ok: true; kind: KeywordKind | null } | { ok: false; message: string } {
  const v = params.get("kind");
  if (v === null || v.trim() === "") return { ok: true, kind: null };
  const kinds = Object.values(KEYWORD_KINDS) as string[];
  return kinds.includes(v.trim()) ? { ok: true, kind: v.trim() as KeywordKind } : { ok: false, message: `Invalid parameter: kind must be one of ${kinds.join(", ")}` };
}

/* ------------------------------------------------------------ attribution */

/** Lead sources the API will report once call tracking exists. Today every call is "unknown". */
export const LEAD_SOURCES = ["google_ads", "organic", "direct", "referral", "unknown"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export type AttributionRow = {
  day: string;
  clinic: string;
  leadSource: LeadSource;
  incoming: number;
  answered: number;
  missed: number;
  voicemail: number;
  /** Incoming calls followed by a confirmed Semble booking for the caller within 7 days. */
  booked: number;
  /** Distinct bookings first linked to a call in this row (a booking counts once, on its first call). */
  bookings: number;
  /** Bookings Semble marks as billed. */
  billedBookings: number;
  /** Sum of the Semble list price of those bookings (what the appointment costs, not what was paid). */
  bookedListPriceGbp: number;
  /** Not available: the CRM has no invoice or payment data. */
  invoicedRevenueGbp: null;
};

/** What is missing before attribution is complete (returned in meta so callers can see it). */
export const ATTRIBUTION_MISSING = [
  {
    field: "leadSource",
    requirement:
      "Call source tracking: tracking phone numbers per channel (Google Ads, website, Google Business Profile) or Google Ads call extensions with dynamic number insertion, ringing through Xelion so each call's dialled number identifies its channel, plus a table mapping each tracking number to a source.",
  },
  {
    field: "invoicedRevenueGbp",
    requirement: "Invoice or payment data from Semble (read-only), if Semble's API provides it, with the clinic's approval to import financial data.",
  },
] as const;

/** One row per day × clinic (lead source "unknown"), newest day first, zeros where nothing happened. */
export function fillAttribution(q: ApiQuery, found: AttributionRow[]): AttributionRow[] {
  const byKey = new Map(found.map((r) => [`${r.day}|${r.clinic}`, r]));
  const clinics = clinicsFor(q);
  return eachDay(q.from, q.to)
    .reverse()
    .flatMap((day) =>
      clinics.map(
        (clinic) =>
          byKey.get(`${day}|${clinic}`) ?? {
            day,
            clinic,
            leadSource: "unknown" as const,
            incoming: 0,
            answered: 0,
            missed: 0,
            voicemail: 0,
            booked: 0,
            bookings: 0,
            billedBookings: 0,
            bookedListPriceGbp: 0,
            invoicedRevenueGbp: null,
          },
      ),
    );
}

/* ---------------------------------------------------------- opportunities */

export type ReasonBucket = "ops" | "unoffered" | "price_location" | "other";

/** Groups the AI's not-booked reasons for the client's reporting. Any reason not listed is "other". */
export const REASON_BUCKETS: Readonly<Record<NotBookedReasonKey, ReasonBucket>> = {
  will_call_back: "ops",
  needs_to_think: "ops",
  no_suitable_time: "ops",
  doctor_not_available: "ops",
  call_handling: "ops",
  call_dropped: "ops",
  service_not_offered: "unoffered",
  service_not_available: "unoffered",
  price_too_high: "price_location",
  location_not_available: "price_location",
  location_too_far: "price_location",
  insurance_or_nhs: "price_location",
  information_only: "other",
  competitor: "other",
  not_eligible: "other",
  existing_booking_admin: "other",
  other: "other",
};

export function bucketOf(reason: string): ReasonBucket {
  return (REASON_BUCKETS as Record<string, ReasonBucket>)[reason] ?? "other";
}
