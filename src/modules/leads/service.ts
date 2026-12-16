import "server-only";

import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { leadActivities, leads, teamMembers, teams, users } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import { resolveScope, type Scope } from "@/lib/rbac/permissions";
import { callsScope, scopeWhere } from "@/modules/calls/service";

/** Read side of the Leads module (board, list, detail page). */

export const STAGES = [
  { key: "new", label: "New", hint: "Missed call, not followed up yet" },
  { key: "attempted", label: "Attempted", hint: "Rang back, no answer" },
  { key: "contacted", label: "Contacted", hint: "Spoke to the caller" },
  { key: "follow_up", label: "Follow-up", hint: "Agreed to contact again" },
  { key: "won", label: "Won", hint: "Booked in Semble" },
  { key: "lost", label: "Lost", hint: "Not going to book" },
] as const;
export type StageKey = (typeof STAGES)[number]["key"];
export const STAGE_KEYS = STAGES.map((s) => s.key) as StageKey[];
export const stageLabel = (k: string) => STAGES.find((s) => s.key === k)?.label ?? k;

export function leadsScopeFor(user: CurrentUser): Scope | null {
  return resolveScope(user.permissions, "leads.read");
}

/** own: my leads and unassigned ones; team: also my team members' leads; all: every lead. */
export function leadScopeWhere(user: CurrentUser, scope: Scope): SQL | undefined {
  if (scope === "all") return undefined;
  if (scope === "own") return or(eq(leads.ownerId, user.id), isNull(leads.ownerId));
  const managedTeams = getDb()
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    // A deactivated team no longer gives its managers access.
    .innerJoin(teams, and(eq(teams.id, teamMembers.teamId), eq(teams.isActive, true)))
    .where(and(eq(teamMembers.userId, user.id), eq(teamMembers.memberRole, "manager")));
  const teamUsers = getDb().select({ userId: teamMembers.userId }).from(teamMembers).where(inArray(teamMembers.teamId, managedTeams));
  return or(eq(leads.ownerId, user.id), isNull(leads.ownerId), inArray(leads.ownerId, teamUsers));
}

export type LeadFilters = {
  q?: string;
  owner?: "me" | "unassigned" | string;
  stage?: StageKey;
  view: "board" | "list";
  page: number;
  /** The CRM-wide date range: leads whose caller rang (or was rung) in it. Null = open-ended. */
  start?: Date | null;
  end?: Date | null;
};

export function parseLeadFilters(sp: Record<string, string | string[] | undefined>): LeadFilters {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 100) || undefined;
  };
  const stage = one("stage");
  return {
    q: one("q"),
    owner: one("owner"),
    stage: STAGE_KEYS.includes(stage as StageKey) ? (stage as StageKey) : undefined,
    view: one("view") === "list" ? "list" : "board",
    page: Math.min(100_000, Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1)),
  };
}

function filterWhere(user: CurrentUser, scope: Scope, f: LeadFilters): SQL | undefined {
  const parts: (SQL | undefined)[] = [leadScopeWhere(user, scope)];
  if (f.q) {
    const digits = f.q.replace(/\D/g, "");
    // % and _ typed in the search box are literal characters, not wildcards.
    const like = `%${f.q.replace(/[\\%_]/g, "\\$&")}%`;
    parts.push(
      or(
        sql`${leads.name} ilike ${like}`,
        sql`${leads.email} ilike ${like}`,
        sql`${leads.serviceInterest} ilike ${like}`,
        digits.length >= 4 ? sql`${leads.phoneTail} like ${`%${digits.replace(/^(44|0)/, "")}%`}` : undefined,
      ),
    );
  }
  if (f.owner === "me") parts.push(eq(leads.ownerId, user.id));
  else if (f.owner === "unassigned") parts.push(isNull(leads.ownerId));
  else if (f.owner) parts.push(eq(leads.ownerId, f.owner));
  if (f.stage) parts.push(eq(leads.stage, f.stage));
  // A call with this caller in the period (calls.customer_key is the same last-10-digits number as leads.phone_tail).
  if (f.start || f.end)
    parts.push(
      sql`exists (select 1 from calls c where c.customer_key = ${leads.phoneTail}${f.start ? sql` and c.started_at >= ${f.start}` : sql``}${f.end ? sql` and c.started_at < ${f.end}` : sql``})`,
    );
  return and(...parts.filter(Boolean));
}

const cardFields = {
  id: leads.id,
  phone: leads.phone,
  name: leads.name,
  detailsSource: leads.detailsSource,
  stage: leads.stage,
  ownerId: leads.ownerId,
  ownerName: users.name,
  serviceInterest: leads.serviceInterest,
  locationInterest: leads.locationInterest,
  bookedService: leads.bookedService,
  bookedLocation: leads.bookedLocation,
  opportunityScore: leads.opportunityScore,
  aiSummary: leads.aiSummary,
  missedCount: leads.missedCount,
  firstCallAt: leads.firstCallAt,
  lastCallAt: leads.lastCallAt,
  lastMissedAt: leads.lastMissedAt,
  contactedAt: leads.contactedAt,
  followUpAt: leads.followUpAt,
  lostReason: leads.lostReason,
  stageChangedAt: leads.stageChangedAt,
  patientSembleId: leads.patientSembleId,
};

export type LeadCard = Awaited<ReturnType<typeof listLeadsList>>["rows"][number];

export const BOARD_LIMIT = 40;
export const LIST_PAGE_SIZE = 50;

/** Board: the newest cards of each stage, with the total per stage. */
export async function listLeadsBoard(user: CurrentUser, scope: Scope, f: LeadFilters) {
  const where = filterWhere(user, scope, { ...f, stage: undefined });
  const db = getDb();
  const [counts, ...columns] = await Promise.all([
    db.select({ stage: leads.stage, n: sql<number>`count(*)`.mapWith(Number) }).from(leads).where(where).groupBy(leads.stage),
    ...STAGE_KEYS.map((stage) =>
      db
        .select(cardFields)
        .from(leads)
        .leftJoin(users, eq(users.id, leads.ownerId))
        .where(and(where, eq(leads.stage, stage)))
        // Open stages: the most urgent (oldest missed call without contact) first is less useful than newest; newest first.
        .orderBy(desc(stage === "won" || stage === "lost" ? leads.stageChangedAt : leads.lastCallAt))
        .limit(BOARD_LIMIT),
    ),
  ]);
  const total = new Map(counts.map((c) => [c.stage, c.n]));
  return STAGES.map((s, i) => ({ ...s, total: total.get(s.key) ?? 0, cards: columns[i]! }));
}

export async function listLeadsList(user: CurrentUser, scope: Scope, f: LeadFilters) {
  const where = filterWhere(user, scope, f);
  const db = getDb();
  const [rows, [{ total }]] = await Promise.all([
    db
      .select(cardFields)
      .from(leads)
      .leftJoin(users, eq(users.id, leads.ownerId))
      .where(where)
      .orderBy(desc(leads.lastCallAt))
      .limit(LIST_PAGE_SIZE)
      .offset((f.page - 1) * LIST_PAGE_SIZE),
    db.select({ total: sql<number>`count(*)`.mapWith(Number) }).from(leads).where(where),
  ]);
  return { rows, total };
}

/** Active CRM users, for the owner filter and the assign list. */
export async function listAssignableUsers() {
  return getDb().select({ id: users.id, name: users.name }).from(users).where(eq(users.isActive, true)).orderBy(asc(users.name));
}

export async function getLeadForUser(user: CurrentUser, id: string) {
  const scope = leadsScopeFor(user);
  if (!scope || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const [row] = await getDb()
    .select({ ...cardFields, dob: leads.dob, email: leads.email, phoneTail: leads.phoneTail, source: leads.source, bookedFor: leads.bookedFor, patientSembleId: leads.patientSembleId, nextAction: leads.nextAction, createdAt: leads.createdAt, closedAt: leads.closedAt, stageSetManually: leads.stageSetManually })
    .from(leads)
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(and(eq(leads.id, id), leadScopeWhere(user, scope)));
  return row ?? null;
}

export type LeadDetail = NonNullable<Awaited<ReturnType<typeof getLeadForUser>>>;

/**
 * Every call with the lead's number (both directions), newest first, with its
 * transcript / AI analysis status and – for missed calls – what happened next:
 * the first call-back by the clinic, or the caller ringing again.
 *
 * Only calls the user may see under calls.read are listed, plus calls nobody
 * handled (missed calls, which a lead is worked from); another person's
 * conversation, AI summary and score stay hidden, as on All Calls. The
 * "what happened next" look-up still sees every call, so a call-back by a
 * colleague is not reported as missing.
 */
export async function leadCallHistory(user: CurrentUser, phoneTail: string) {
  const scope = callsScope(user);
  const scoped = scope && scopeWhere(user, scope);
  const visible =
    scope === "all"
      ? sql`true`
      : scoped
        ? sql`(c.xelion_user_ref is null or exists (select 1 from calls where calls.id = c.id and ${scoped}))`
        : sql`c.xelion_user_ref is null`;
  const { rows } = await getDb().execute(sql`
    with c as (
      select c.*,
        case when c.direction = 'inbound' then right(regexp_replace(coalesce(c.from_number, ''), '[^0-9]', '', 'g'), 10)
             else right(regexp_replace(coalesce(c.to_number, ''), '[^0-9]', '', 'g'), 10) end as tail
      from calls c
      where (c.direction = 'inbound' and right(regexp_replace(coalesce(c.from_number, ''), '[^0-9]', '', 'g'), 10) = ${phoneTail})
         or (c.direction = 'outbound' and right(regexp_replace(coalesce(c.to_number, ''), '[^0-9]', '', 'g'), 10) = ${phoneTail})
    )
    select c.id, c.started_at, c.direction, c.outcome, c.duration_sec, c.xelion_user_name, c.phone_line_name, c.recording_available,
      t.status as transcript_status,
      a.summary as ai_summary, a.opportunity_score, a.booking_outcome, a.primary_reason,
      m.call_id is not null as booked,
      nx.started_at as next_at, nx.direction as next_direction, nx.outcome as next_outcome, nx.xelion_user_name as next_user
    from c
    left join call_transcripts t on t.call_id = c.id
    left join call_analyses a on a.call_id = c.id and a.status = 'completed'
    left join call_booking_matches m on m.call_id = c.id
    left join lateral (
      select n.started_at, n.direction, n.outcome, n.xelion_user_name from c n
      where c.direction = 'inbound' and c.outcome in ('missed', 'voicemail') and n.started_at > c.started_at
        and (n.direction = 'outbound' or n.outcome = 'answered')
      order by n.started_at limit 1
    ) nx on true
    where ${visible}
    order by c.started_at desc
    limit 200
  `);
  return (rows as Record<string, unknown>[]).map((r) => ({
    ...r,
    started_at: new Date(r.started_at as string),
    next_at: r.next_at ? new Date(r.next_at as string) : null,
  })) as {
    id: string;
    started_at: Date;
    direction: "inbound" | "outbound";
    outcome: string;
    duration_sec: number | null;
    xelion_user_name: string | null;
    phone_line_name: string | null;
    recording_available: boolean;
    transcript_status: string | null;
    ai_summary: string | null;
    opportunity_score: number | null;
    booking_outcome: string | null;
    primary_reason: string | null;
    booked: boolean;
    next_at: Date | null;
    next_direction: string | null;
    next_outcome: string | null;
    next_user: string | null;
  }[];
}

/** The caller's open lead (or else their latest one), for the call popup. */
export async function leadForNumber(number: string | null) {
  const tail = (number ?? "").replace(/\D/g, "").slice(-10);
  if (tail.length !== 10) return null;
  const [row] = await getDb()
    .select({ id: leads.id, stage: leads.stage })
    .from(leads)
    .where(eq(leads.phoneTail, tail))
    .orderBy(sql`${leads.stage} in ('won', 'lost')`, desc(leads.lastCallAt))
    .limit(1);
  return row ? { ...row, stageLabel: stageLabel(row.stage) } : null;
}

export async function leadActivityLog(leadId: string) {
  return getDb()
    .select({ id: leadActivities.id, kind: leadActivities.kind, text: leadActivities.text, createdAt: leadActivities.createdAt, callId: leadActivities.callId, userName: users.name })
    .from(leadActivities)
    .leftJoin(users, eq(users.id, leadActivities.userId))
    .where(eq(leadActivities.leadId, leadId))
    .orderBy(desc(leadActivities.createdAt), desc(leadActivities.id))
    .limit(200);
}
