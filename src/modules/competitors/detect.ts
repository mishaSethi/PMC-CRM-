import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { competitorMentions, competitors, competitorScans } from "@/db/schema";
import { generateJson, XaiError } from "@/integrations/xai/client";
import { redact, sensitiveTexts } from "@/modules/transcripts/redact";
import { FROM_START_DATE } from "@/modules/transcripts/start-date";
import { COMPETITOR_JSON_SCHEMA, parseClinics, type CompetitorKind } from "./contract";

/**
 * Finds the other clinics named on a call (Keywords → Competitors). Grok reads
 * the transcript (payment details blanked out) and lists each clinic; the
 * answer is checked (see parseClinics) and saved once per clinic per call.
 * Shared by the CRM worker and the "Check for competitors" button, so no
 * "server-only" import. Sending is gated like AI analysis (generateJson checks
 * AI_ANALYSIS_ENABLED and the Grok approval).
 */

export const MAX_SCAN_ATTEMPTS = 4;
const PROMPT_VERSION = "competitors-v1";

/** Transcribed calls not yet checked (or a failed check due again), newest first. */
export async function callsNeedingCompetitorScan(limit: number): Promise<string[]> {
  const { rows } = await getDb().execute(sql`
    select t.call_id as id
    from call_transcripts t
    join calls c on c.id = t.call_id
    left join competitor_scans s on s.call_id = t.call_id
    where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0 and ${FROM_START_DATE}
      and (s.call_id is null or (s.status = 'failed' and s.attempts < ${MAX_SCAN_ATTEMPTS} and coalesce(s.next_attempt_at, now()) <= now()))
    order by c.started_at desc
    limit ${limit}
  `);
  return (rows as { id: string }[]).map((r) => r.id);
}

export async function competitorScanBacklog(): Promise<number> {
  const { rows } = await getDb().execute(sql`
    select count(*)::int as n
    from call_transcripts t
    left join competitor_scans s on s.call_id = t.call_id
    where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0 and ${FROM_START_DATE}
      and (s.call_id is null or (s.status = 'failed' and s.attempts < ${MAX_SCAN_ATTEMPTS}))
  `);
  return (rows[0] as { n: number }).n;
}

let contextCache: { at: number; sites: string[]; known: string[] } | null = null;

/** The clinic's own sites (never competitors) and the clinics already on file (so Grok reuses their names). Refreshed every 10 minutes. */
async function context() {
  if (contextCache && Date.now() - contextCache.at < 600_000) return contextCache;
  const db = getDb();
  const [sites, known] = await Promise.all([
    db.execute(sql`
      select distinct name from (
        select phone_line_name as name from calls where phone_line_name is not null and started_at >= now() - interval '180 days'
        union select location_name from semble_bookings where location_name is not null and starts_at >= now() - interval '365 days'
      ) l where name is not null order by name`),
    db.execute(sql`select name from competitors order by last_mentioned_at desc nulls last limit 300`),
  ]);
  contextCache = {
    at: Date.now(),
    sites: (sites.rows as { name: string }[]).map((r) => r.name),
    known: (known.rows as { name: string }[]).map((r) => r.name),
  };
  return contextCache;
}

const SYSTEM = (sites: string[], known: string[]) => `You read phone call transcripts from Private Medical Clinic (also called PMC), a private medical clinic in the UK.
List every clinic, hospital, surgery, pharmacy, laboratory or other healthcare provider that is NAMED on the call, other than Private Medical Clinic.

Rules:
- Private Medical Clinic / PMC is never listed, under any name. Its own sites (below) are never listed, nor a building PMC works from (e.g. staff saying "we have a room in X Dental Surgery" – X is where PMC is, not a competitor).
- Only proper names ("Nuffield Health", "Boots", "Lee Hill Surgery"). Not generic words such as "my GP", "the hospital", "a pharmacy", "NHS", "111", "A&E".
- The transcript is automatic speech-to-text: give the correct spelling in "name", but copy "mentioned_as" and "quote" exactly as transcribed.
- If a clinic in the known list is the same clinic, use that exact name.
- List each clinic once, even if named several times.
- Return an empty list when no other clinic is named. Never guess.

PMC SITES (never competitors):
${sites.map((s) => `- ${s}`).join("\n") || "- (none)"}

KNOWN CLINICS (reuse these names):
${known.map((s) => `- ${s}`).join("\n") || "- (none yet)"}`;

/** A clinic moved by hand between Competitors and Other clinics (competitors.kind_override) keeps that list; otherwise Grok's kind. */
export function clinicKind(found: CompetitorKind, override: string | null): CompetitorKind {
  if (override === "competitor") return "competitor";
  if (override === "other" && found === "competitor") return "other";
  return found;
}

export type ScanOutcome = { status: "completed" | "failed" | "skipped"; mentions: number; costUsd: number; error?: string };

/** Checks one call and saves what was found (replacing an earlier check of the same call). */
export async function scanCallForCompetitors(callId: string, opts: { source: "worker" | "manual" } = { source: "worker" }): Promise<ScanOutcome> {
  const db = getDb();
  const { rows } = await db.execute(sql`
    select c.started_at, c.direction, t.turns, t.entities, s.attempts
    from calls c
    join call_transcripts t on t.call_id = c.id and t.status = 'completed'
    left join competitor_scans s on s.call_id = c.id
    where c.id = ${callId}
  `);
  const r = rows[0] as
    | { started_at: string; direction: string; turns: { role: string; text: string }[] | null; entities: { type: string; text: string }[] | null; attempts: number | null }
    | undefined;
  if (!r?.turns?.length) return { status: "skipped", mentions: 0, costUsd: 0, error: "No transcript" };
  const startedAt = new Date(r.started_at);
  const attempts = opts.source === "manual" ? 1 : (r.attempts ?? 0) + 1;
  const secrets = sensitiveTexts(r.entities as never);
  const lines = r.turns.map((u) => ({ who: u.role === "staff" ? "Staff" : u.role === "caller" ? "Caller" : "Speaker", text: redact(u.text, secrets) }));
  const { sites, known } = await context();

  const saveScan = (values: Partial<typeof competitorScans.$inferInsert>) =>
    db
      .insert(competitorScans)
      .values({ callId, status: "completed", source: opts.source, attempts, promptVersion: PROMPT_VERSION, scannedAt: new Date(), ...values })
      .onConflictDoUpdate({
        target: competitorScans.callId,
        set: { status: sql`excluded.status`, source: sql`excluded.source`, model: sql`excluded.model`, promptVersion: sql`excluded.prompt_version`, mentions: sql`excluded.mentions`, inputTokens: sql`excluded.input_tokens`, outputTokens: sql`excluded.output_tokens`, costUsd: sql`excluded.cost_usd`, attempts: sql`excluded.attempts`, lastError: sql`excluded.last_error`, nextAttemptAt: sql`excluded.next_attempt_at`, scannedAt: sql`excluded.scanned_at` },
      });

  let answer: Awaited<ReturnType<typeof generateJson<unknown>>>;
  try {
    answer = await generateJson<unknown>({
      system: SYSTEM(sites, known),
      user: `Call: ${r.direction === "inbound" ? "incoming" : "outgoing"}\n\nTRANSCRIPT\n${lines.map((l) => `[${l.who}] ${l.text}`).join("\n")}`,
      schemaName: "clinics_mentioned",
      schema: COMPETITOR_JSON_SCHEMA as unknown as Record<string, unknown>,
      cacheKey: PROMPT_VERSION,
    });
  } catch (err) {
    // Not approved / switched off: stop without marking the call, so it is checked once allowed.
    if (!(err instanceof XaiError)) throw err;
    if (err.status === 401 || err.status === 403 || err.message.includes("XAI_API_KEY")) throw err;
    await saveScan({ status: "failed", lastError: err.message.slice(0, 500), nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", mentions: 0, costUsd: 0, error: err.message };
  }

  let found;
  try {
    found = parseClinics(answer.data, { transcript: lines.map((l) => l.text).join("\n"), pmcSites: sites });
  } catch {
    await saveScan({ status: "failed", model: answer.model, costUsd: answer.usage.costUsd, lastError: "Unexpected answer from Grok", nextAttemptAt: new Date(Date.now() + 30 * 60_000) });
    return { status: "failed", mentions: 0, costUsd: answer.usage.costUsd ?? 0, error: "Unexpected answer" };
  }

  await db.transaction(async (tx) => {
    await tx.delete(competitorMentions).where(sql`${competitorMentions.callId} = ${callId}`);
    for (const f of found) {
      const [c] = await tx
        .insert(competitors)
        .values({ name: f.name, nameKey: f.nameKey, firstMentionedAt: startedAt, lastMentionedAt: startedAt })
        .onConflictDoUpdate({
          target: competitors.nameKey,
          set: {
            firstMentionedAt: sql`least(${competitors.firstMentionedAt}, excluded.first_mentioned_at)`,
            lastMentionedAt: sql`greatest(${competitors.lastMentionedAt}, excluded.last_mentioned_at)`,
            updatedAt: new Date(),
          },
        })
        .returning({ id: competitors.id, kindOverride: competitors.kindOverride });
      await tx
        .insert(competitorMentions)
        .values({ competitorId: c!.id, callId, mentionedAs: f.mentionedAs, kind: clinicKind(f.kind, c!.kindOverride), saidBy: f.saidBy, context: f.context, quote: f.quote, callStartedAt: startedAt })
        .onConflictDoNothing();
    }
    await tx
      .insert(competitorScans)
      .values({
        callId,
        status: "completed",
        source: opts.source,
        model: answer.model,
        promptVersion: PROMPT_VERSION,
        mentions: found.length,
        inputTokens: answer.usage.inputTokens,
        outputTokens: answer.usage.outputTokens,
        costUsd: answer.usage.costUsd,
        attempts,
        scannedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: competitorScans.callId,
        set: { status: "completed", source: opts.source, model: answer.model, promptVersion: PROMPT_VERSION, mentions: found.length, inputTokens: answer.usage.inputTokens, outputTokens: answer.usage.outputTokens, costUsd: answer.usage.costUsd, attempts, lastError: null, nextAttemptAt: null, scannedAt: new Date() },
      });
  });
  if (found.length) contextCache = null; // new names join the known list
  return { status: "completed", mentions: found.length, costUsd: answer.usage.costUsd ?? 0 };
}
