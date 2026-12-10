import "server-only";

import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { resolveScope } from "@/lib/rbac/permissions";
import { callsScope, scopeWhere, semblePatientsForCalls } from "@/modules/calls/service";
import { STAGES } from "@/modules/leads/service";
import type { CompetitorKind } from "./contract";

/** Reading competitor mentions (Keywords → Competitors and the call popup). Calls follow the user's call access (own / team / all). */

export const MENTIONS_PAGE_SIZE = 50;

const KINDS = ["competitor", "own_gp", "caller_organisation", "other"] as const;

export type CallCompetitor = {
  mentionId: string;
  competitorId: string;
  name: string;
  mentionedAs: string;
  kind: CompetitorKind;
  saidBy: string | null;
  context: string | null;
  quote: string | null;
};

/** The other clinics named on one call, and whether the call has been checked yet. */
export async function getCallCompetitors(callId: string): Promise<{ checked: boolean; failed: boolean; mentions: CallCompetitor[] }> {
  const db = getDb();
  const [scan, mentions] = await Promise.all([
    db.execute(sql`select status from competitor_scans where call_id = ${callId}`),
    db.execute(sql`
      select m.id as "mentionId", c.id as "competitorId", c.name, m.mentioned_as as "mentionedAs", m.kind, m.said_by as "saidBy", m.context, m.quote
      from competitor_mentions m join competitors c on c.id = m.competitor_id
      where m.call_id = ${callId}
      order by (m.kind = 'competitor') desc, c.name`),
  ]);
  const status = (scan.rows[0] as { status: string } | undefined)?.status;
  return { checked: status === "completed", failed: status === "failed", mentions: mentions.rows as CallCompetitor[] };
}

const whereCalls = (user: CurrentUser) => {
  const scope = callsScope(user);
  if (!scope) return null;
  return scopeWhere(user, scope) ?? sql`true`;
};

export type CompetitorSummary = { id: string; name: string; total: number; competitor: number; calls: number; lastAt: Date | null };

/** Every clinic named on calls the user can see, most mentioned first. Null when the user cannot see calls. */
export async function listCompetitors(user: CurrentUser, days: number | null = null): Promise<CompetitorSummary[] | null> {
  const where = whereCalls(user);
  if (!where) return null;
  const since = days ? sql` and m.call_started_at >= now() - make_interval(days => ${days})` : sql``;
  const { rows } = await getDb().execute(sql`
    select co.id, co.name, count(*)::int as total, count(*) filter (where m.kind = 'competitor')::int as competitor,
      count(distinct m.call_id)::int as calls, max(m.call_started_at) as "lastAt"
    from competitor_mentions m
    join competitors co on co.id = m.competitor_id
    join calls on calls.id = m.call_id
    where ${where}${since}
    group by co.id, co.name
    order by competitor desc, total desc, co.name`);
  return (rows as (Omit<CompetitorSummary, "lastAt"> & { lastAt: string | null })[]).map((r) => ({ ...r, lastAt: r.lastAt ? new Date(r.lastAt) : null }));
}

export type MentionFilters = {
  competitor?: string;
  kind?: CompetitorKind;
  /** Days back (MENTION_PERIODS); null = all time. */
  days: number | null;
  page: number;
};

/** Period choices on the Competitors page (days back; null = all time). */
export const MENTION_PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: null, label: "All time" },
] as const;

export function parseMentionFilters(sp: Record<string, string | string[] | undefined>): MentionFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const competitor = one("competitor");
  const kind = one("kind");
  const page = Number(one("page"));
  const days = one("days");
  return {
    days: days === "all" ? null : (MENTION_PERIODS.find((p) => String(p.days) === days)?.days ?? 30),
    competitor: competitor && /^[0-9a-f-]{36}$/i.test(competitor) ? competitor : undefined,
    kind: (KINDS as readonly string[]).includes(kind ?? "") ? (kind as CompetitorKind) : undefined,
    page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
  };
}

export type MentionRow = {
  id: string;
  competitorId: string;
  competitorName: string;
  mentionedAs: string;
  kind: CompetitorKind;
  saidBy: string | null;
  context: string | null;
  quote: string | null;
  callId: string;
  startedAt: Date;
  direction: "inbound" | "outbound";
  phone: string | null;
  outcome: string;
  handledBy: string | null;
  location: string | null;
  /** Best available name: AI analysis, lead, Semble patient, then the name shown in Xelion. */
  patientName: string | null;
  patientNameSource: "call" | "lead" | "semble" | "phone" | null;
  dob: string | null;
  leadId: string | null;
  leadStage: string | null;
};

/** Mentions, newest first, with the caller's details. Null when the user cannot see calls. */
export async function listMentions(user: CurrentUser, f: MentionFilters): Promise<{ rows: MentionRow[]; total: number } | null> {
  const where = whereCalls(user);
  if (!where) return null;
  const conditions = [where];
  if (f.competitor) conditions.push(sql`m.competitor_id = ${f.competitor}`);
  if (f.kind) conditions.push(sql`m.kind = ${f.kind}`);
  if (f.days) conditions.push(sql`m.call_started_at >= now() - make_interval(days => ${f.days})`);
  const filter = sql.join(conditions, sql` and `);
  const db = getDb();
  const [list, count] = await Promise.all([
    db.execute(sql`
      select m.id, co.id as "competitorId", co.name as "competitorName", m.mentioned_as as "mentionedAs", m.kind, m.said_by as "saidBy", m.context, m.quote,
        calls.id as "callId", calls.started_at as "startedAt", calls.direction, calls.outcome, calls.xelion_user_name as "handledBy", calls.phone_line_name as location,
        calls.from_number, calls.to_number, calls.from_name, calls.to_name,
        nullif(a.result->'patient'->>'name', '') as ai_name, nullif(a.result->'patient'->>'dateOfBirth', '') as ai_dob,
        l.id as lead_id, l.name as lead_name, l.dob::text as lead_dob, l.stage as lead_stage
      from competitor_mentions m
      join competitors co on co.id = m.competitor_id
      join calls on calls.id = m.call_id
      left join call_analyses a on a.call_id = calls.id and a.status = 'completed'
      left join lateral (
        select id, name, dob, stage from leads
        where phone_tail = right(regexp_replace(coalesce(case when calls.direction = 'inbound' then calls.from_number else calls.to_number end, ''), '[^0-9]', '', 'g'), 10)
        order by (stage not in ('won', 'lost')) desc, updated_at desc
        limit 1
      ) l on true
      where ${filter}
      order by m.call_started_at desc, co.name
      limit ${MENTIONS_PAGE_SIZE} offset ${(f.page - 1) * MENTIONS_PAGE_SIZE}`),
    db.execute(sql`
      select count(*)::int as n from competitor_mentions m join calls on calls.id = m.call_id where ${filter}`),
  ]);

  type Raw = Record<string, unknown> & { callId: string; direction: "inbound" | "outbound"; from_number: string | null; to_number: string | null; from_name: string | null; to_name: string | null };
  const raw = list.rows as Raw[];
  // Semble patients with the caller's number (only for users allowed to see Semble data; exactly one match).
  const semble = can(user, "semble.read")
    ? await semblePatientsForCalls(raw.map((r) => ({ id: r.callId, direction: r.direction, fromNumber: r.from_number, toNumber: r.to_number })))
    : new Map<string, { id: string; name: string }[]>();
  const leadsVisible = resolveScope(user.permissions, "leads.read") !== null;
  const stageLabel = new Map<string, string>(STAGES.map((s) => [s.key, s.label]));

  const rows = raw.map((r): MentionRow => {
    const inbound = r.direction === "inbound";
    const sembleOne = semble.get(r.callId);
    const sembleName = sembleOne?.length === 1 ? sembleOne[0]!.name : null;
    // The phone system often shows the number itself as the name; only a name with letters counts.
    const rawPhoneName = (inbound ? r.from_name : r.to_name) as string | null;
    const phoneName = rawPhoneName && /\p{L}/u.test(rawPhoneName) ? rawPhoneName : null;
    const candidates: [string | null, MentionRow["patientNameSource"]][] = [
      [r.ai_name as string | null, "call"],
      [leadsVisible ? (r.lead_name as string | null) : null, "lead"],
      [sembleName, "semble"],
      [phoneName, "phone"],
    ];
    const [patientName, patientNameSource] = candidates.find(([v]) => v && v.trim()) ?? [null, null];
    return {
      id: r.id as string,
      competitorId: r.competitorId as string,
      competitorName: r.competitorName as string,
      mentionedAs: r.mentionedAs as string,
      kind: r.kind as CompetitorKind,
      saidBy: r.saidBy as string | null,
      context: r.context as string | null,
      quote: r.quote as string | null,
      callId: r.callId,
      startedAt: new Date(r.startedAt as string),
      direction: r.direction,
      phone: inbound ? r.from_number : r.to_number,
      outcome: r.outcome as string,
      handledBy: r.handledBy as string | null,
      location: r.location as string | null,
      patientName,
      patientNameSource,
      dob: (r.ai_dob as string | null) ?? (leadsVisible ? (r.lead_dob as string | null) : null),
      leadId: leadsVisible ? (r.lead_id as string | null) : null,
      leadStage: leadsVisible && r.lead_stage ? (stageLabel.get(r.lead_stage as string) ?? null) : null,
    };
  });
  return { rows, total: (count.rows[0] as { n: number }).n };
}

/** The scan coverage shown on the page: how many transcribed calls have been checked. */
export async function competitorCoverage(): Promise<{ checked: number; waiting: number }> {
  const { rows } = await getDb().execute(sql`
    select count(*) filter (where s.status = 'completed')::int as checked,
      count(*) filter (where s.call_id is null or s.status = 'failed')::int as waiting
    from call_transcripts t left join competitor_scans s on s.call_id = t.call_id
    where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 1`);
  return rows[0] as { checked: number; waiting: number };
}

export type ClinicCount = { key: string; competitorId: string; name: string; kind: CompetitorKind; mentions: number };

/**
 * Keywords → Competitors chart and lists: how many calls named each clinic in
 * the period, split into competitors and the other clinics named (the caller's
 * own GP / NHS, their workplace, other). A clinic counts once per call (one row
 * per call and clinic, see competitor_mentions), on the calls the user can see.
 * Null when the user cannot see calls.
 */
export async function competitorMentionStats(user: CurrentUser, days: number | null): Promise<{ competitors: ClinicCount[]; others: ClinicCount[] } | null> {
  const where = whereCalls(user);
  if (!where) return null;
  const since = days ? sql`m.call_started_at >= now() - make_interval(days => ${days})` : sql`true`;
  const { rows } = await getDb().execute(sql`
    select co.id as competitor_id, co.name, (m.kind = 'competitor') as is_competitor,
      -- for other clinics, the role it was named in most often (own GP, workplace, other)
      mode() within group (order by m.kind) as kind, count(*)::int as mentions
    from competitor_mentions m
    join competitors co on co.id = m.competitor_id
    join calls on calls.id = m.call_id
    where ${where} and ${since}
    group by co.id, co.name, (m.kind = 'competitor')
    order by mentions desc, co.name`);
  const all = (rows as { competitor_id: string; name: string; is_competitor: boolean; kind: CompetitorKind; mentions: number }[]).map((r) => ({
    key: `${r.is_competitor ? "c" : "o"}:${r.competitor_id}`,
    competitorId: r.competitor_id,
    name: r.name,
    kind: r.kind,
    mentions: Number(r.mentions),
    isCompetitor: r.is_competitor,
  }));
  const strip = (c: (typeof all)[number]): ClinicCount => ({ key: c.key, competitorId: c.competitorId, name: c.name, kind: c.kind, mentions: c.mentions });
  return { competitors: all.filter((c) => c.isCompetitor).map(strip), others: all.filter((c) => !c.isCompetitor).map(strip) };
}
