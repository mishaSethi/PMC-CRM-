import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { appSettings, callAppointmentChecks } from "@/db/schema";
import { generateJson, XaiError } from "@/integrations/xai/client";
import { todayIn } from "@/lib/dates";
import { redact, sensitiveTexts } from "@/modules/transcripts/redact";
import { FROM_START_DATE } from "@/modules/transcripts/start-date";
import { APPOINTMENT_JSON_SCHEMA, parseAppointments } from "./contract";

/**
 * Reads the appointment details said on a call (day, time, service, practitioner,
 * location) from its transcript, for the Call vs Semble booking check. Grok reads
 * the transcript (payment details blanked out); the answer is checked (see
 * parseAppointments) and saved, one row per call. Shared by the CRM worker and
 * the "Check booking details" button, so no "server-only" import. Sending is gated
 * like AI analysis (generateJson checks AI_ANALYSIS_ENABLED and the Grok approval).
 *
 * Only calls where an appointment came up are checked: the AI analysis says an
 * appointment was booked or is pending, the caller wanted to book, move or cancel
 * one, or a Semble booking followed the call.
 */

export const MAX_CHECK_ATTEMPTS = 4;
const PROMPT_VERSION = "appointments-v1";

const WANTED = sql`
  t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0
  and ${FROM_START_DATE}
  and (
    exists (select 1 from call_booking_matches m where m.call_id = t.call_id)
    or exists (
      select 1 from call_analyses a where a.call_id = t.call_id and a.status = 'completed'
        and (a.result->>'bookingStatus' in ('booked', 'pending') or a.result->>'intent' in ('book_appointment', 'reschedule_or_cancel'))
    )
  )`;

/** Calls to check (not checked yet, or a failed check due again), newest first. */
export async function callsNeedingAppointmentCheck(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select t.call_id as id
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join call_appointment_checks s on s.call_id = t.call_id
    where ${WANTED}
      and (s.call_id is null or (s.status = 'failed' and s.attempts < ${MAX_CHECK_ATTEMPTS} and coalesce(s.next_attempt_at, now()) <= now()))
    order by c.started_at desc
    limit ${limit}
  `);
  return (rows as { id: string }[]).map((r) => r.id);
}

export async function appointmentCheckBacklog(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from call_transcripts t
    left join call_appointment_checks s on s.call_id = t.call_id
    where ${WANTED} and (s.call_id is null or (s.status = 'failed' and s.attempts < ${MAX_CHECK_ATTEMPTS}))
  `);
  return (rows[0] as { n: number }).n;
}

const SYSTEM = (services: string[]) => `You read phone call transcripts from Private Medical Clinic (PMC), a private medical clinic in the UK.
List each appointment discussed on the call, with the details exactly as they were said.

Rules:
- Only what was said on the call. Never guess or fill in a value that was not said: use null.
- "date": YYYY-MM-DD only when the day is clear. Work out words like "tomorrow", "Thursday" or "next Tuesday" from the call date given. If the day is unclear (e.g. "sometime next week"), date = null but keep "date_as_said".
- "time": 24-hour HH:MM only when a specific time was said. The clinic is open in the daytime, so "half two" is 14:30. "Morning" or "after lunch" is not a specific time: time = null, keep "time_as_said".
- For an appointment that was moved, give the NEW day and time (status "rescheduled").
- If several times were offered and one was agreed, list only the agreed one (status "booked"). If none was agreed, list what the caller asked for (status "requested").
- "service": the treatment as said; use the exact name from the service list when it is clearly the same service.
- The transcript is automatic speech-to-text: copy "quote", "date_as_said" and "time_as_said" exactly as transcribed.
- Return an empty list when no specific appointment was discussed.

CLINIC SERVICES:
${services.map((s) => `- ${s}`).join("\n") || "- (none listed)"}`;

let servicesCache: { at: number; list: string[] } | null = null;

/** Semble appointment types booked in the last year, so Grok can use the clinic's own service names. Refreshed every 10 minutes. */
async function clinicServices(): Promise<string[]> {
  if (servicesCache && Date.now() - servicesCache.at < 600_000) return servicesCache.list;
  const { rows } = await getDb().execute(sql`
    select appointment_title as name from semble_bookings
    where appointment_title is not null and starts_at >= now() - interval '365 days'
    group by 1 order by count(*) desc limit 150`);
  servicesCache = { at: Date.now(), list: (rows as { name: string }[]).map((r) => r.name) };
  return servicesCache.list;
}

async function clinicTimeZone(): Promise<string> {
  const [row] = await getDb().select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, "general.timezone"));
  return typeof row?.value === "string" ? row.value : "Europe/London";
}

export type AppointmentCheckOutcome = { status: "completed" | "failed" | "skipped"; appointments: number; costUsd: number; error?: string };

/** Checks one call and saves what was found (replacing an earlier check of the same call). */
export async function checkCallAppointments(callId: string, opts: { source: "worker" | "manual" } = { source: "worker" }): Promise<AppointmentCheckOutcome> {
  const db = getDb();
  const { rows } = await db.execute(sql`
    select c.started_at, c.direction, t.turns, t.entities, s.attempts
    from calls c
    join call_transcripts t on t.call_id = c.id and t.status = 'completed'
    left join call_appointment_checks s on s.call_id = c.id
    where c.id = ${callId}
  `);
  const r = rows[0] as
    | { started_at: string; direction: string; turns: { role: string; text: string }[] | null; entities: { type: string; text: string }[] | null; attempts: number | null }
    | undefined;
  if (!r?.turns?.length) return { status: "skipped", appointments: 0, costUsd: 0, error: "No transcript" };
  const startedAt = new Date(r.started_at);
  const attempts = opts.source === "manual" ? 1 : (r.attempts ?? 0) + 1;
  const secrets = sensitiveTexts(r.entities as never);
  const lines = r.turns.map((u) => ({ who: u.role === "staff" ? "Staff" : u.role === "caller" ? "Caller" : "Speaker", text: redact(u.text, secrets) }));
  const [timeZone, services] = await Promise.all([clinicTimeZone(), clinicServices()]);
  const callDay = todayIn(timeZone, startedAt);
  const when = startedAt.toLocaleString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

  const save = (values: Partial<typeof callAppointmentChecks.$inferInsert>) =>
    db
      .insert(callAppointmentChecks)
      .values({ callId, status: "completed", source: opts.source, attempts, promptVersion: PROMPT_VERSION, checkedAt: new Date(), ...values })
      .onConflictDoUpdate({
        target: callAppointmentChecks.callId,
        set: {
          status: sql`excluded.status`,
          source: sql`excluded.source`,
          model: sql`excluded.model`,
          promptVersion: sql`excluded.prompt_version`,
          appointments: sql`excluded.appointments`,
          inputTokens: sql`excluded.input_tokens`,
          outputTokens: sql`excluded.output_tokens`,
          costUsd: sql`excluded.cost_usd`,
          attempts: sql`excluded.attempts`,
          lastError: sql`excluded.last_error`,
          nextAttemptAt: sql`excluded.next_attempt_at`,
          checkedAt: sql`excluded.checked_at`,
        },
      });

  let answer: Awaited<ReturnType<typeof generateJson<unknown>>>;
  try {
    answer = await generateJson<unknown>({
      system: SYSTEM(services),
      user: `Call date: ${when} (UK time, ${callDay})\nCall: ${r.direction === "inbound" ? "incoming" : "outgoing"}\n\nTRANSCRIPT\n${lines.map((l) => `[${l.who}] ${l.text}`).join("\n")}`,
      schemaName: "appointments_discussed",
      schema: APPOINTMENT_JSON_SCHEMA as unknown as Record<string, unknown>,
      cacheKey: PROMPT_VERSION,
    });
  } catch (err) {
    // Not approved / switched off: stop without marking the call, so it is checked once allowed.
    if (!(err instanceof XaiError)) throw err;
    if (err.status === 401 || err.status === 403 || err.message.includes("XAI_API_KEY")) throw err;
    await save({ status: "failed", lastError: err.message.slice(0, 500), nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", appointments: 0, costUsd: 0, error: err.message };
  }

  let found;
  try {
    found = parseAppointments(answer.data, { transcript: lines.map((l) => l.text).join("\n"), callDay });
  } catch {
    await save({ status: "failed", model: answer.model, costUsd: answer.usage.costUsd, lastError: "Unexpected answer from Grok", nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", appointments: 0, costUsd: answer.usage.costUsd ?? 0, error: "Unexpected answer" };
  }

  await save({
    status: "completed",
    model: answer.model,
    appointments: found,
    inputTokens: answer.usage.inputTokens,
    outputTokens: answer.usage.outputTokens,
    costUsd: answer.usage.costUsd,
    lastError: null,
    nextAttemptAt: null,
  });
  return { status: "completed", appointments: found.length, costUsd: answer.usage.costUsd ?? 0 };
}
