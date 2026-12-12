import "server-only";

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Bounds } from "@/lib/date-range";
import { getDb } from "@/db/client";
import { callAnalyses, callCoaching, calls, staffCoachingSummaries, users, userXelionAccounts, type CallCoachingNotes, type QualityCheckKey } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import { hasPermission, type Scope } from "@/lib/rbac/permissions";
import { scopeWhere, semblePatientMatches, type PatientMatch } from "@/modules/calls/service";
import { MAX_COACH_ATTEMPTS } from "./coach";
import { QUALITY_KEYS, type CoachingOutcome } from "./contract";

/**
 * Staff → Coaching. Who sees what follows the quality permissions:
 *   quality.review.all  - every staff member
 *   quality.review.team - the user's teams (and their own calls)
 *   quality.view.own    - only coaching on the user's own calls
 * Calls are tied to users through the Xelion account mapping (calls.assigned_user_id).
 */
export function coachingScope(user: CurrentUser): Scope | null {
  if (hasPermission(user.permissions, "quality.review.all")) return "all";
  if (hasPermission(user.permissions, "quality.review.team")) return "team";
  if (hasPermission(user.permissions, "quality.view.own")) return "own";
  return null;
}

/**
 * The patient on a coached call: the customer's number (incoming: the caller;
 * outgoing: the number dialled), the name said on the call (AI analysis), and
 * the Semble patient(s) with that number, only for users allowed to see Semble.
 */
export type CoachingPatient = { number: string | null; saidName: string | null; semble: PatientMatch | null };

const saidName = sql<string | null>`nullif(trim(${callAnalyses.result}->'patient'->>'name'), '')`;

async function patientsFor(
  user: CurrentUser,
  rows: { id: string; direction: "inbound" | "outbound"; fromNumber: string | null; toNumber: string | null; saidName: string | null }[],
): Promise<Map<string, CoachingPatient>> {
  const semble = hasPermission(user.permissions, "semble.read") ? await semblePatientMatches(rows) : null;
  return new Map(
    rows.map((r) => [r.id, { number: r.direction === "inbound" ? r.fromNumber : r.toNumber, saidName: r.saidName, semble: semble ? (semble.get(r.id) ?? null) : null }]),
  );
}

/** Same rule as the automatic coaching (see ./coach): transcribed and handled by a staff member, whatever its length. */
const COACHABLE_CALL = sql`exists (
  select 1 from call_transcripts t where t.call_id = ${calls.id} and t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
) and ${calls.xelionUserRef} is not null`;

const done = sql`${callCoaching.status} = 'completed'`;
const coached = sql`${callCoaching.status} = 'completed' and ${callCoaching.coachable}`;
const outcomeIs = (o: CoachingOutcome) => sql`${callCoaching.notes}->>'outcome' = ${o}`;
const hasMissed = sql`jsonb_typeof(${callCoaching.notes}->'missedOpportunity') = 'object'`;

function staffStats() {
  return {
    eligible: sql<number>`count(*)::int`,
    coached: sql<number>`count(*) filter (where ${coached})::int`,
    notCoachable: sql<number>`count(*) filter (where ${done} and not ${callCoaching.coachable})::int`,
    waiting: sql<number>`count(*) filter (where ${callCoaching.callId} is null or (${callCoaching.status} = 'failed' and ${callCoaching.attempts} < ${MAX_COACH_ATTEMPTS}))::int`,
    avgScore: sql<number | null>`round(avg(${callCoaching.score}) filter (where ${coached}), 1)::float`,
    booked: sql<number>`count(*) filter (where ${coached} and ${outcomeIs("booked")})::int`,
    interestedNotBooked: sql<number>`count(*) filter (where ${coached} and ${outcomeIs("interested_not_booked")})::int`,
    missedOpportunities: sql<number>`count(*) filter (where ${coached} and ${hasMissed})::int`,
    lowScore: sql<number>`count(*) filter (where ${coached} and ${callCoaching.score} <= 5)::int`,
    lastCallAt: sql<Date | null>`max(${calls.startedAt})`.mapWith(calls.startedAt),
  };
}

/** Calls in the period (the CRM-wide date range). */
const inPeriod = (b: Bounds) => and(b.start ? gte(calls.startedAt, b.start) : undefined, b.end ? lt(calls.startedAt, b.end) : undefined);

/** Coaching notes of one call (call details popup). Null when the user may not see coaching for it. */
export async function getCallCoaching(user: CurrentUser, callId: string) {
  const scope = coachingScope(user);
  if (!scope) return null;
  const db = getDb();
  const [row] = await db
    .select({
      eligible: sql<boolean>`(${COACHABLE_CALL})`,
      staffRef: calls.xelionUserRef,
      staffName: calls.xelionUserName,
      status: callCoaching.status,
      notes: callCoaching.notes,
      coachedAt: callCoaching.coachedAt,
      lastError: callCoaching.lastError,
      direction: calls.direction,
      fromNumber: calls.fromNumber,
      toNumber: calls.toNumber,
      saidName,
    })
    .from(calls)
    .leftJoin(callCoaching, eq(callCoaching.callId, calls.id))
    .leftJoin(callAnalyses, eq(callAnalyses.callId, calls.id))
    .where(and(eq(calls.id, callId), scopeWhere(user, scope)))
    .limit(1);
  if (!row || (!row.eligible && !row.status)) return null;
  const patient = (await patientsFor(user, [{ id: callId, direction: row.direction, fromNumber: row.fromNumber, toNumber: row.toNumber, saidName: row.saidName }])).get(callId)!;
  return { ...row, notes: row.notes as CallCoachingNotes | null, patient };
}

// ------------------------------------------------------------------ call quality

/** Quality on one call: the score, or why there is none. */
export type CallQuality =
  | { state: "scored"; score: number }
  /** Coached, but none of the checks applied. */
  | { state: "no_checks" }
  /** Not a conversation with a patient or enquirer (internal, supplier, wrong number…). */
  | { state: "not_coachable" }
  /** Waiting for the AI (not coached yet, or coached before the quality checks were added). */
  | { state: "pending" };

/**
 * Quality for the given calls, for users allowed to see coaching (and only on
 * calls in their coaching scope). Calls that are never scored (missed, too
 * short, no transcript) are left out of the map. Null without permission.
 */
export async function qualityForCalls(user: CurrentUser, ids: string[]): Promise<Map<string, CallQuality> | null> {
  const scope = coachingScope(user);
  if (!scope) return null;
  if (!ids.length) return new Map();
  const rows = await getDb()
    .select({ id: calls.id, eligible: sql<boolean>`(${COACHABLE_CALL})`, status: callCoaching.status, coachable: callCoaching.coachable, quality: callCoaching.qualityScore, hasChecks: sql<boolean>`${callCoaching.notes} ? 'quality'` })
    .from(calls)
    .leftJoin(callCoaching, eq(callCoaching.callId, calls.id))
    .where(and(inArray(calls.id, ids), scopeWhere(user, scope)));
  const out = new Map<string, CallQuality>();
  for (const r of rows) {
    if (r.status === "completed" && r.coachable === false) out.set(r.id, { state: "not_coachable" });
    else if (r.status === "completed" && r.quality !== null) out.set(r.id, { state: "scored", score: r.quality });
    else if (r.status === "completed" && r.hasChecks) out.set(r.id, { state: "no_checks" });
    else if (r.eligible) out.set(r.id, { state: "pending" });
  }
  return out;
}

/** How often each check was done: yes ÷ (yes + no) on the staff member's scored calls. */
export type QualityCheckRate = { key: QualityCheckKey; yes: number; no: number; na: number };

/**
 * One staff member's call quality over a period: average score, each check's
 * rate, missed opportunities from coaching, and the lowest-scoring calls.
 * Null when the user may not see this person's coaching.
 */
export async function staffQuality(user: CurrentUser, staffRef: string, start: Date | null, end: Date | null) {
  const scope = coachingScope(user);
  if (!scope) return null;
  const where = and(
    eq(calls.xelionUserRef, staffRef),
    eq(callCoaching.status, "completed"),
    start ? sql`${calls.startedAt} >= ${start}` : undefined,
    end ? sql`${calls.startedAt} < ${end}` : undefined,
    scopeWhere(user, scope),
  );
  const db = getDb();
  const checks = QUALITY_KEYS.map(
    (k) =>
      sql`json_build_object('key', ${k}::text,
        'yes', count(*) filter (where ${callCoaching.notes}->'quality'->${k}->>'result' = 'yes'),
        'no', count(*) filter (where ${callCoaching.notes}->'quality'->${k}->>'result' = 'no'),
        'na', count(*) filter (where ${callCoaching.notes}->'quality'->${k}->>'result' = 'na'))`,
  );
  const [[agg], lowest] = await Promise.all([
    db
      .select({
        coached: sql<number>`count(*) filter (where ${callCoaching.coachable})`.mapWith(Number),
        scored: sql<number>`count(${callCoaching.qualityScore})`.mapWith(Number),
        avg: sql<number | null>`round(avg(${callCoaching.qualityScore}))`.mapWith((v) => (v === null ? null : Number(v))),
        missedOpportunities: sql<number>`count(*) filter (where jsonb_typeof(${callCoaching.notes}->'missedOpportunity') = 'object')`.mapWith(Number),
        checks: sql<QualityCheckRate[]>`json_build_array(${sql.join(checks, sql`, `)})`,
      })
      .from(callCoaching)
      .innerJoin(calls, eq(calls.id, callCoaching.callId))
      .where(where),
    db
      .select({ id: calls.id, startedAt: calls.startedAt, score: callCoaching.qualityScore, summary: sql<string | null>`${callCoaching.notes}->>'summary'` })
      .from(callCoaching)
      .innerJoin(calls, eq(calls.id, callCoaching.callId))
      .where(and(where, sql`${callCoaching.qualityScore} < 100`))
      .orderBy(callCoaching.qualityScore, desc(calls.startedAt))
      .limit(5),
  ]);
  const pending = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(calls)
    .leftJoin(callCoaching, eq(callCoaching.callId, calls.id))
    .where(
      and(
        eq(calls.xelionUserRef, staffRef),
        COACHABLE_CALL,
        start ? sql`${calls.startedAt} >= ${start}` : undefined,
        end ? sql`${calls.startedAt} < ${end}` : undefined,
        scopeWhere(user, scope),
        sql`(${callCoaching.callId} is null or (${callCoaching.status} = 'completed' and ${callCoaching.coachable} and not (${callCoaching.notes} ? 'quality')))`,
      ),
    );
  return { ...agg!, checks: agg!.checks.map((c) => ({ ...c, yes: Number(c.yes), no: Number(c.no), na: Number(c.na) })), lowest, pending: pending[0]?.n ?? 0 };
}

// ------------------------------------------------------------------ coaching in All Calls

/** Coaching for one call in the All Calls list: the notes, or why there are none yet. */
export type CallCoachingCell =
  | { state: "coached"; notes: CallCoachingNotes; staffName: string | null }
  /** Transcribed and long enough, but not coached yet (or a failed attempt that will be retried). */
  | { state: "pending"; staffName: string | null }
  /** Handled by a staff member but cannot be coached (no usable transcript): why, in plain words. */
  | { state: "unavailable"; reason: string; staffName: string | null };

/**
 * Coaching notes for the given calls (All Calls), for users allowed to see coaching
 * and only on calls in their coaching scope. Calls that are never coached (missed,
 * no transcript) say why. Null without permission.
 */
export async function coachingForCalls(user: CurrentUser, ids: string[]): Promise<Map<string, CallCoachingCell> | null> {
  const scope = coachingScope(user);
  if (!scope) return null;
  if (!ids.length) return new Map();
  const rows = await getDb()
    .select({
      id: calls.id,
      eligible: sql<boolean>`(${COACHABLE_CALL})`,
      status: callCoaching.status,
      notes: callCoaching.notes,
      staffName: calls.xelionUserName,
      // Why a handled call has no coaching (see unavailableReason).
      handled: sql<boolean>`${calls.xelionUserRef} is not null`,
      durationSec: calls.durationSec,
      outcome: calls.outcome,
      recording: calls.recordingAvailable,
      transcript: sql<string | null>`(select t.status::text from call_transcripts t where t.call_id = ${calls.id})`,
      turns: sql<number | null>`(select jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) from call_transcripts t where t.call_id = ${calls.id})`,
      transcriptNote: sql<string | null>`(select t.last_error from call_transcripts t where t.call_id = ${calls.id})`,
      transcribedFrom: sql<string | null>`(select s.from_date::text from transcription_state s where s.id = 1)`,
      beforeStart: sql<boolean>`${calls.startedAt} < coalesce((select s.from_date from transcription_state s where s.id = 1), '-infinity'::date)`,
    })
    .from(calls)
    .leftJoin(callCoaching, eq(callCoaching.callId, calls.id))
    .where(and(inArray(calls.id, ids), scopeWhere(user, scope)));
  const out = new Map<string, CallCoachingCell>();
  for (const r of rows) {
    if (r.status === "completed" && r.notes) out.set(r.id, { state: "coached", notes: r.notes as CallCoachingNotes, staffName: r.staffName });
    else if (r.eligible) out.set(r.id, { state: "pending", staffName: r.staffName });
    // Every other call a staff member handled still shows its coaching icon, saying why there are no notes.
    else if (r.handled) out.set(r.id, { state: "unavailable", reason: unavailableReason(r), staffName: r.staffName });
  }
  return out;
}

/**
 * Why a call a staff member handled has no coaching notes. Coaching is written
 * from the transcript, so it follows the transcription rules (answered, recorded,
 * from the transcription start date); every transcribed call with any speech is coached.
 */
function unavailableReason(r: {
  durationSec: number | null;
  outcome: string;
  recording: boolean;
  transcript: string | null;
  turns: number | null;
  transcriptNote: string | null;
  transcribedFrom: string | null;
  beforeStart: boolean;
}): string {
  if (r.outcome !== "answered") return "the call was not answered, so there was no conversation to coach.";
  const xelionShort = r.transcriptNote?.startsWith("Xelion's recording is only") ? r.transcriptNote : null;
  if (r.transcript === "completed" && xelionShort) return `${xelionShort}, so there is no speech to coach from.`;
  if (r.transcript === "failed" && xelionShort) return `${xelionShort}; the CRM will fetch it again later and coach it if the full recording appears.`;
  if (r.transcript === "completed") return "nothing was said on the recording, so there is nothing to coach.";
  if (r.transcript === "failed" || r.transcript === "no_recording" || !r.recording)
    return "there is no recording (or it could not be transcribed), so there is no transcript to coach from.";
  if (r.beforeStart)
    return `the call was made before the transcription start date${r.transcribedFrom ? ` (${formatDay(r.transcribedFrom)})` : ""}, so it was not transcribed.`;
  return "waiting for the call to be transcribed; the notes follow automatically.";
}

/** "2026-12-01" → "1 Dec 2026". */
function formatDay(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Staff members (Xelion users) who handled calls the user may see, for the All Calls "Staff member" filter. */
export async function listCallStaff(user: CurrentUser, scope: Scope): Promise<{ ref: string; name: string }[]> {
  const rows = await getDb()
    .select({ ref: calls.xelionUserRef, name: sql<string | null>`max(${calls.xelionUserName})` })
    .from(calls)
    .where(and(sql`${calls.xelionUserRef} is not null`, scopeWhere(user, scope)))
    .groupBy(calls.xelionUserRef);
  return rows
    .map((r) => ({ ref: r.ref!, name: r.name ?? `Xelion user ${r.ref}` }))
    .sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
}

/**
 * One staff member's coaching overview for All Calls (?staff=): figures for the
 * period and their overall coaching summary. Null when the user may not see
 * coaching for this person, or they have no transcribed calls in the period.
 */
export async function getStaffCoachingSummary(user: CurrentUser, ref: string, b: Bounds) {
  const scope = coachingScope(user);
  if (!scope) return null;
  const db = getDb();
  const where = and(eq(calls.xelionUserRef, ref), COACHABLE_CALL, scopeWhere(user, scope), inPeriod(b));
  const [[stats], [summary]] = await Promise.all([
    db
      .select({ name: sql<string | null>`max(${calls.xelionUserName})`, crmUserName: sql<string | null>`max(${users.name})`, ...staffStats() })
      .from(calls)
      .leftJoin(callCoaching, eq(callCoaching.callId, calls.id))
      .leftJoin(userXelionAccounts, eq(userXelionAccounts.xelionUserRef, calls.xelionUserRef))
      .leftJoin(users, eq(users.id, userXelionAccounts.userId))
      .where(where),
    db.select().from(staffCoachingSummaries).where(eq(staffCoachingSummaries.staffRef, ref)),
  ]);
  if (!stats || stats.eligible === 0) return null;
  // Example calls named in the summary: only those this user may open.
  const exampleIds = new Set(
    summary?.summary ? [...summary.summary.strengths, ...summary.summary.weaknesses, ...summary.summary.recurring].flatMap((p) => p.examples.map((e) => e.callId)) : [],
  );
  const examples = exampleIds.size
    ? await db
        .select({ id: calls.id, startedAt: calls.startedAt })
        .from(calls)
        .where(and(inArray(calls.id, [...exampleIds]), scopeWhere(user, scope)))
    : [];
  return { ref, stats, summary: summary ?? null, exampleCalls: new Map(examples.map((e) => [e.id, e.startedAt])) };
}

export type StaffCoachingSummaryData = NonNullable<Awaited<ReturnType<typeof getStaffCoachingSummary>>>;
