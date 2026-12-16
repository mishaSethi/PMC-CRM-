import { z } from "zod";
import type { CallCoachingNotes, CoachingMomentType, QualityCheckKey, QualityChecks, QualityResult, StaffCoachingSummary } from "@/db/schema/coaching";

/**
 * What Grok returns for staff coaching, and the checks applied before anything
 * is saved. Coaching must rest on the actual call: a quote of what the staff
 * member or caller said is kept only if those words are in that person's side
 * of the transcript; otherwise it is dropped (null).
 */

export const MOMENT_TYPES = {
  missed_booking: "Missed booking",
  missed_service: "Missed service / treatment",
  objection: "Concern or objection",
  information: "Information given",
  rapport: "Rapport and tone",
  closing: "Closing the call",
  follow_up: "Follow-up",
  other: "Other",
} as const satisfies Record<CoachingMomentType, string>;

export const OUTCOMES = {
  booked: "Booked",
  interested_not_booked: "Interested, not booked",
  not_interested: "Not interested",
  information_only: "Information only",
  existing_patient_admin: "Existing patient / admin",
  other: "Other",
} as const;
export type CoachingOutcome = keyof typeof OUTCOMES;

const str = { type: "string" } as const;
const nullableString = { type: ["string", "null"] } as const;

/**
 * The call-quality checks the clinic scores every coached call on. `rule` is
 * what Grok is told (and what the CRM shows when you hover a check).
 */
export const QUALITY_CHECKS = {
  pricing: {
    label: "Pricing given proactively",
    question: "Did they offer the price without being asked twice?",
    rule:
      "yes = the staff member gave the price unprompted, or the first time the caller asked. no = the caller had to ask more than once, or the price of the service being enquired about was never given. not_applicable = price was not relevant (existing patient admin, results, changing a booking, not an enquiry about a paid service).",
  },
  booking: {
    label: "Booking attempted",
    question: "Did they actually try to book an appointment?",
    rule:
      "yes = the staff member offered or tried to book an appointment (offered a date or time, checked availability, asked to book, or made the booking). no = a booking was possible but they did not try. not_applicable = no booking was possible or relevant (admin, results, supplier, the caller already had the booking they needed).",
  },
  objection: {
    label: "Objection handled",
    question: "When the caller hesitated over price, timing or distance, did they respond well?",
    rule:
      "Only when the caller hesitated or objected over price, timing or distance/location. yes = the staff member responded helpfully (explained value, offered another time, location or payment option, reassured). no = they ignored it, gave up or answered poorly. not_applicable = the caller raised no such hesitation.",
  },
  alternative: {
    label: "Alternative offered if unavailable",
    question: "If the slot, clinician or location wasn't available, did they suggest another option?",
    rule:
      "Only when a slot, clinician, service or location the caller wanted was not available. yes = they suggested another option. no = they did not. not_applicable = nothing the caller wanted was unavailable.",
  },
  tone: {
    label: "Professional tone",
    question: "Were they polite, clear and confident?",
    rule: "yes = polite, clear and confident throughout. no = rude, unclear, hesitant or unprofessional at any point. Always yes or no on a coachable call.",
  },
} as const satisfies Record<QualityCheckKey, { label: string; question: string; rule: string }>;

export const QUALITY_KEYS = Object.keys(QUALITY_CHECKS) as QualityCheckKey[];

/** 0–100: the share of the checks that applied which were done (not-applicable checks are left out). Null when none applied. */
export function qualityScore(checks: QualityChecks | null | undefined): number | null {
  if (!checks) return null;
  const applied = QUALITY_KEYS.map((k) => checks[k]?.result).filter((r) => r === "yes" || r === "no");
  if (!applied.length) return null;
  return Math.round((applied.filter((r) => r === "yes").length / applied.length) * 100);
}

const qualityCheckSchema = (k: QualityCheckKey) => ({
  type: "object",
  additionalProperties: false,
  description: `${QUALITY_CHECKS[k].question} ${QUALITY_CHECKS[k].rule}`,
  required: ["result", "reason"],
  properties: {
    result: { type: "string", enum: ["yes", "no", "not_applicable"] },
    reason: { ...nullableString, description: "Why, from what was said on the call. Max 15 words." },
  },
});

/** Word limits: notes are meant to be read at a glance. */
export const LIMITS = { summary: 35, line: 22, quote: 25, couldSay: 30 } as const;

export const CALL_COACHING_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["coachable", "not_coachable_reason", "summary", "outcome", "caller_interest", "score", "went_well", "improve", "moments", "missed_opportunity", "tip", "quality_checks"],
  properties: {
    quality_checks: {
      type: "object",
      additionalProperties: false,
      description: "The clinic's five call-quality checks, judged only from this transcript. When not coachable, set every result to not_applicable.",
      required: [...Object.keys(QUALITY_CHECKS)],
      properties: Object.fromEntries((Object.keys(QUALITY_CHECKS) as QualityCheckKey[]).map((k) => [k, qualityCheckSchema(k)])),
    },
    coachable: { type: "boolean", description: "True for every call with anything on the recording, however short, whoever was on the line, also when nobody answered or the staff member said nothing (coach what they did or could have done). False only when the transcript holds no words at all." },
    not_coachable_reason: { ...nullableString, description: "A few words; null when coachable." },
    summary: { ...str, description: `What happened on the call, plainly. Max ${LIMITS.summary} words.` },
    outcome: { type: "string", enum: Object.keys(OUTCOMES) },
    caller_interest: { ...nullableString, description: "What the caller was interested in, max 6 words; null if none." },
    score: { type: ["integer", "null"], description: "1-10: how well the call was handled. Null when not coachable." },
    went_well: { ...nullableString, description: `One thing done well. Max ${LIMITS.line} words.` },
    improve: {
      ...nullableString,
      description: `The most important thing that could have been handled better, plainly (what, not the words to say). Max ${LIMITS.line} words. Null if the call was handled well.`,
    },
    moments: {
      type: "array",
      description: "0-2 moments that most needed a better response, in call order. Empty if the call was handled well.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "caller_said", "staff_said", "could_say"],
        properties: {
          type: { type: "string", enum: Object.keys(MOMENT_TYPES) },
          caller_said: { ...nullableString, description: `The caller's key words just before, copied exactly. Max ${LIMITS.quote} words.` },
          staff_said: { ...nullableString, description: `The key words the staff member said, copied exactly. Max ${LIMITS.quote} words. Null if they said nothing.` },
          could_say: { ...str, description: `What they could say instead: one natural sentence. Max ${LIMITS.couldSay} words.` },
        },
      },
    },
    missed_opportunity: {
      type: "object",
      description: "A booking or service the caller showed interest in that was not taken up. Both fields null if none.",
      additionalProperties: false,
      required: ["what", "caller_said"],
      properties: {
        what: { ...nullableString, description: `Max ${LIMITS.line} words.` },
        caller_said: { ...nullableString, description: `The caller's words showing the interest, copied exactly. Max ${LIMITS.quote} words.` },
      },
    },
    tip: { ...nullableString, description: `One practical tip for next time. Max ${LIMITS.line} words.` },
  },
} as const;

const CallAnswer = z.object({
  coachable: z.boolean(),
  not_coachable_reason: z.string().nullable(),
  summary: z.string(),
  outcome: z.string(),
  caller_interest: z.string().nullable(),
  score: z.number().nullable(),
  went_well: z.string().nullable(),
  improve: z.string().nullable().optional(),
  moments: z.array(z.object({ type: z.string(), caller_said: z.string().nullable(), staff_said: z.string().nullable(), could_say: z.string() })),
  missed_opportunity: z.object({ what: z.string().nullable(), caller_said: z.string().nullable() }).nullable(),
  tip: z.string().nullable(),
  quality_checks: z.record(z.string(), z.object({ result: z.string(), reason: z.string().nullable() })).optional(),
});

function parseQuality(raw: Record<string, { result: string; reason: string | null }> | undefined): QualityChecks | null {
  if (!raw) return null;
  const out = {} as QualityChecks;
  for (const k of QUALITY_KEYS) {
    const c = raw[k];
    const result: QualityResult = c?.result === "yes" ? "yes" : c?.result === "no" ? "no" : "na";
    out[k] = { result, reason: clip(c?.reason, 20) };
  }
  // A check Grok left out counts as not applicable, so it never lowers the score.
  return out;
}

const PLACEHOLDER = /^(n\/?a|none|null|unknown|not (said|stated|mentioned|given)|-|—)$/i;

function clean(v: string | null | undefined, max = 600): string | null {
  const t = v?.replace(/\s+/g, " ").trim();
  if (!t || PLACEHOLDER.test(t)) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Cuts text to at most `words` words (a safety net: the prompt already asks for short text). */
export function clip(v: string | null | undefined, words: number): string | null {
  const t = clean(v, 2000);
  if (!t) return null;
  const w = t.split(" ");
  return w.length > words ? `${w.slice(0, words).join(" ").replace(/[,;:.]$/, "")}…` : t;
}

/** Lower case, letters and digits only: speech-to-text punctuation differs from how Grok copies it. */
export const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A quote is kept only when its words appear in that side of the conversation. Grok may shorten it with "...": each part must be there. */
export function quoteIn(quote: string | null | undefined, side: string): string | null {
  const q = clean(quote, 400);
  if (!q) return null;
  const parts = q
    .split(/\.\.\.|…/)
    .map(squash)
    .filter((p) => p.length > 0);
  if (!parts.length || parts.every((p) => p.length < 3)) return null;
  if (!parts.every((p) => side.includes(p))) return null;
  return clip(q, LIMITS.quote + 5);
}

export type TranscriptSides = { staff: string; caller: string; all: string };

/** Checks Grok's answer for one call. `sides` is the transcript as given to Grok, squashed, per speaker. */
export function parseCallCoaching(raw: unknown, sides: TranscriptSides): CallCoachingNotes {
  const a = CallAnswer.parse(raw);
  const outcome = Object.hasOwn(OUTCOMES, a.outcome) ? a.outcome : "other";
  // When roles could not be told apart, a quote is checked against the whole call.
  const staffSide = sides.staff || sides.all;
  const callerSide = sides.caller || sides.all;
  const summary = clip(a.summary, LIMITS.summary + 10) ?? "";
  if (!a.coachable)
    return {
      coachable: false,
      notCoachableReason: clip(a.not_coachable_reason, 15) ?? "Not a conversation that can be coached.",
      summary,
      outcome,
      callerInterest: null,
      score: null,
      wentWell: null,
      improve: null,
      moments: [],
      missedOpportunity: null,
      tip: null,
      quality: null,
    };
  const missedSaid = a.missed_opportunity ? quoteIn(a.missed_opportunity.caller_said, callerSide) : null;
  const missedWhat = clip(a.missed_opportunity?.what, LIMITS.line + 5);
  return {
    coachable: true,
    notCoachableReason: null,
    summary,
    outcome,
    callerInterest: clip(a.caller_interest, 8),
    score: a.score !== null ? Math.min(10, Math.max(1, Math.round(a.score))) : null,
    wentWell: clip(a.went_well, LIMITS.line + 5),
    improve: clip(a.improve, LIMITS.line + 5),
    moments: a.moments
      .slice(0, 2)
      .map((m) => ({
        type: (Object.hasOwn(MOMENT_TYPES, m.type) ? m.type : "other") as CoachingMomentType,
        callerSaid: quoteIn(m.caller_said, callerSide),
        staffSaid: quoteIn(m.staff_said, staffSide),
        couldSay: clip(m.could_say, LIMITS.couldSay + 5) ?? "",
      }))
      .filter((m) => m.couldSay),
    // A missed opportunity needs the caller's own words showing the interest.
    missedOpportunity: missedWhat && missedSaid ? { what: missedWhat, callerSaid: missedSaid } : null,
    tip: clip(a.tip, LIMITS.line + 5),
    quality: parseQuality(a.quality_checks),
  };
}

// ------------------------------------------------------------------ overall summary per staff member

const pointSchema = {
  type: "object",
  additionalProperties: false,
  required: ["point", "detail", "examples"],
  properties: {
    point: str,
    detail: { ...str, description: "One short sentence, max 20 words." },
    examples: {
      type: "array",
      description: "One call showing it.",
      items: { type: "object", additionalProperties: false, required: ["call", "quote"], properties: { call: { ...str, description: "Call reference, e.g. C4" }, quote: nullableString } },
    },
  },
} as const;

export const SUMMARY_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["overview", "strengths", "weaknesses", "recurring", "focus"],
  properties: {
    overview: { ...str, description: "Two short sentences, max 40 words: how this person handles calls overall." },
    strengths: { type: "array", description: "Up to 3 strengths seen across calls.", items: pointSchema },
    weaknesses: { type: "array", description: "Up to 3 weaknesses seen across calls.", items: pointSchema },
    recurring: {
      type: "array",
      description: "Up to 3 areas to improve that came up on more than one call, most frequent first.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["area", "calls", "advice", "suggested_phrase", "examples"],
        properties: {
          area: { ...str, description: "Max 8 words." },
          calls: { type: "integer", description: "On how many of the given calls this came up." },
          advice: { ...str, description: "One short sentence, max 20 words." },
          suggested_phrase: { ...nullableString, description: "One sentence the staff member could say next time, max 25 words." },
          examples: pointSchema.properties.examples,
        },
      },
    },
    focus: { type: "array", items: str, description: "The 3 most useful things to work on next, max 15 words each." },
  },
} as const;

const Examples = z.array(z.object({ call: z.string(), quote: z.string().nullable() }));
const Point = z.object({ point: z.string(), detail: z.string(), examples: Examples });
const SummaryAnswer = z.object({
  overview: z.string(),
  strengths: z.array(Point),
  weaknesses: z.array(Point),
  recurring: z.array(z.object({ area: z.string(), calls: z.number(), advice: z.string(), suggested_phrase: z.string().nullable(), examples: Examples })),
  focus: z.array(z.string()),
});

/**
 * Checks the overall summary. `refs` maps the call references given to Grok
 * (C1, C2 …) to call ids and the quotes in that call's notes; an example is
 * kept only for a real reference, and its quote only if it is in those notes.
 */
export function parseStaffSummary(raw: unknown, refs: Map<string, { callId: string; text: string }>): StaffCoachingSummary {
  const a = SummaryAnswer.parse(raw);
  const examples = (list: z.infer<typeof Examples>) => {
    const out: { callId: string; quote: string | null }[] = [];
    for (const e of list) {
      const ref = refs.get(e.call.trim().toUpperCase());
      if (!ref || out.some((o) => o.callId === ref.callId)) continue;
      out.push({ callId: ref.callId, quote: quoteIn(e.quote, ref.text) });
    }
    return out.slice(0, 1);
  };
  const points = (list: z.infer<typeof Point>[]) =>
    list
      .slice(0, 3)
      .map((p) => ({ point: clip(p.point, 12) ?? "", detail: clip(p.detail, 28) ?? "", examples: examples(p.examples) }))
      .filter((p) => p.point);
  return {
    overview: clip(a.overview, 55) ?? "",
    strengths: points(a.strengths),
    weaknesses: points(a.weaknesses),
    recurring: a.recurring
      .slice(0, 3)
      .map((r) => ({
        area: clip(r.area, 12) ?? "",
        calls: Math.max(0, Math.min(refs.size, Math.round(r.calls))),
        advice: clip(r.advice, 28) ?? "",
        suggestedPhrase: clip(r.suggested_phrase, 32),
        examples: examples(r.examples),
      }))
      .filter((r) => r.area && r.advice),
    focus: a.focus.map((f) => clip(f, 20)).filter((f): f is string => f !== null).slice(0, 3),
  };
}
