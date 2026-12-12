import "server-only";
import { asc, sql } from "drizzle-orm";
import type { Bounds } from "@/lib/date-range";
import { getDb } from "@/db/client";
import { services } from "@/db/schema";
import { can, type CurrentUser } from "@/lib/auth/dal";
import { resolveScope } from "@/lib/rbac/permissions";
import { callsScope, scopeWhere, semblePatientsForCalls } from "@/modules/calls/service";
import { STAGES } from "@/modules/leads/service";

export type ServiceGroup = { id: string; name: string; items: { id: string; name: string }[] };

/** The clinic's service categories, each with its services, in display order. */
export async function listServices(): Promise<ServiceGroup[]> {
  const rows = await getDb()
    .select({ id: services.id, parentId: services.parentId, name: services.name })
    .from(services)
    .orderBy(asc(services.sortOrder), asc(services.name));
  const groups = new Map<string, ServiceGroup>();
  for (const r of rows) if (!r.parentId) groups.set(r.id, { id: r.id, name: r.name, items: [] });
  for (const r of rows) if (r.parentId) groups.get(r.parentId)?.items.push({ id: r.id, name: r.name });
  return [...groups.values()];
}

export type ServiceCount = { kind: "offered" | "not_offered"; key: string; serviceId: string | null; name: string; category: string | null; mentions: number };

export type ServiceMentionStats = {
  /** Services the clinic offers, most mentioned first. */
  offered: ServiceCount[];
  /** Services it does not offer ("Negative services"), most mentioned first. */
  notOffered: ServiceCount[];
  totals: { offered: number; notOffered: number; callsWithServices: number; callsChecked: number; waiting: number };
};

/**
 * How often each service was discussed on calls (Keywords → Services). A
 * mention is one call discussing the service: a service named several times
 * on one call counts once, and checking a call again replaces its rows (see
 * keywords/detect), so the figures never double-count.
 */
export async function serviceMentionStats(b: Bounds): Promise<ServiceMentionStats> {
  // Calls in the period (see lib/date-range).
  const since = sql`true ${b.start ? sql`and m.call_started_at >= ${b.start}` : sql``} ${b.end ? sql`and m.call_started_at < ${b.end}` : sql``}`;
  const sinceCalls = sql`true ${b.start ? sql`and c.started_at >= ${b.start}` : sql``} ${b.end ? sql`and c.started_at < ${b.end}` : sql``}`;
  const db = getDb();
  const [counts, totals] = await Promise.all([
    db.execute(sql`
      select m.kind, m.name_key as key, m.service_id, coalesce(s.name, max(m.name)) as name, p.name as category, count(*)::int as mentions
      from service_mentions m
      left join services s on s.id = m.service_id
      left join services p on p.id = s.parent_id
      where ${since}
      group by m.kind, m.name_key, m.service_id, s.name, p.name
      order by mentions desc, name
    `),
    db.execute(sql`
      select
        (select count(distinct m.call_id)::int from service_mentions m where ${since}) as calls_with_services,
        (select count(*)::int from service_scans sc join calls c on c.id = sc.call_id where sc.status = 'completed' and ${sinceCalls}) as calls_checked,
        (select count(*)::int from call_transcripts t join calls c on c.id = t.call_id left join service_scans sc on sc.call_id = t.call_id
          where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 0 and sc.call_id is null and ${sinceCalls}) as waiting
    `),
  ]);
  const rows = (counts.rows as { kind: string; key: string; service_id: string | null; name: string; category: string | null; mentions: number }[]).map((r) => ({
    kind: r.kind,
    count: { kind: r.kind as ServiceCount["kind"], key: r.key, serviceId: r.service_id, name: r.name, category: r.category, mentions: Number(r.mentions) },
  }));
  const offered = rows.filter((r) => r.kind === "offered").map((r) => r.count);
  const notOffered = rows.filter((r) => r.kind === "not_offered").map((r) => r.count);
  const t = totals.rows[0] as { calls_with_services: number; calls_checked: number; waiting: number };
  return {
    offered,
    notOffered,
    totals: {
      offered: offered.reduce((n, s) => n + s.mentions, 0),
      notOffered: notOffered.reduce((n, s) => n + s.mentions, 0),
      callsWithServices: Number(t.calls_with_services),
      callsChecked: Number(t.calls_checked),
      waiting: Number(t.waiting),
    },
  };
}

/** Name keys (serviceKey) of services the clinic moved to Negative services by hand: shown as "Not offered" in its service list. */
export async function servicesMarkedNotOffered(): Promise<Set<string>> {
  const { rows } = await getDb().execute(sql`select key from service_classifications where kind = 'not_offered'`);
  return new Set((rows as { key: string }[]).map((r) => r.key));
}

export const SERVICE_MENTIONS_PAGE_SIZE = 50;

export type ServiceMentionFilters = {
  /** A service's name key (serviceKey), as in the ranked lists. */
  service?: string;
  kind?: ServiceCount["kind"];
  /** Calls in this period (the CRM-wide date range). */
  start: Date | null;
  end: Date | null;
  page: number;
};

export function parseServiceMentionFilters(sp: Record<string, string | string[] | undefined>): ServiceMentionFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const service = one("service");
  const kind = one("kind");
  const page = Number(one("page"));
  return {
    start: null,
    end: null,
    service: service && /^[a-z0-9_:-]{1,200}$/.test(service) ? service : undefined,
    kind: kind === "offered" || kind === "not_offered" ? kind : undefined,
    page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
  };
}

export type ServiceCallSummary = { key: string; name: string; kind: ServiceCount["kind"]; calls: number; lastAt: Date | null };

export type ServiceMentionRow = {
  id: string;
  key: string;
  name: string;
  kind: ServiceCount["kind"];
  category: string | null;
  mentionedAs: string;
  saidBy: string | null;
  quote: string | null;
  callId: string;
  startedAt: Date;
  direction: "inbound" | "outbound";
  phone: string | null;
  handledBy: string | null;
  location: string | null;
  /** Best available name: AI analysis, lead, Semble patient, then the name shown in Xelion. */
  patientName: string | null;
  patientNameSource: "call" | "lead" | "semble" | "phone" | null;
  dob: string | null;
  leadId: string | null;
  leadStage: string | null;
};

const visibleCalls = (user: CurrentUser) => {
  const scope = callsScope(user);
  if (!scope) return null;
  return scopeWhere(user, scope) ?? sql`true`;
};

/** Every service discussed on calls the user can see, most calls first. Null when the user cannot see calls. */
export async function listServiceCalls(user: CurrentUser, b: Bounds): Promise<ServiceCallSummary[] | null> {
  const where = visibleCalls(user);
  if (!where) return null;
  const { rows } = await getDb().execute(sql`
    select m.name_key as key, m.kind, coalesce(max(s.name), max(m.name)) as name, count(distinct m.call_id)::int as calls, max(m.call_started_at) as "lastAt"
    from service_mentions m
    join calls on calls.id = m.call_id
    left join services s on s.id = m.service_id
    where ${where} ${b.start ? sql`and m.call_started_at >= ${b.start}` : sql``} ${b.end ? sql`and m.call_started_at < ${b.end}` : sql``}
    group by m.name_key, m.kind
    order by calls desc, name`);
  return (rows as (Omit<ServiceCallSummary, "lastAt"> & { lastAt: string | null })[]).map((r) => ({ ...r, calls: Number(r.calls), lastAt: r.lastAt ? new Date(r.lastAt) : null }));
}

/** The calls a service was discussed on, newest first, with the caller's details. Null when the user cannot see calls. */
export async function listServiceMentions(user: CurrentUser, f: ServiceMentionFilters): Promise<{ rows: ServiceMentionRow[]; total: number } | null> {
  const where = visibleCalls(user);
  if (!where) return null;
  const conditions = [where];
  if (f.service) conditions.push(sql`m.name_key = ${f.service}`);
  if (f.kind) conditions.push(sql`m.kind = ${f.kind}`);
  if (f.start) conditions.push(sql`m.call_started_at >= ${f.start}`);
  if (f.end) conditions.push(sql`m.call_started_at < ${f.end}`);
  const filter = sql.join(conditions, sql` and `);
  const db = getDb();
  const [list, count] = await Promise.all([
    db.execute(sql`
      select m.id, m.name_key as key, coalesce(s.name, m.name) as name, m.kind, p.name as category, m.mentioned_as as "mentionedAs", m.said_by as "saidBy", m.quote,
        calls.id as "callId", calls.started_at as "startedAt", calls.direction, calls.xelion_user_name as "handledBy", calls.phone_line_name as location,
        calls.from_number, calls.to_number, calls.from_name, calls.to_name,
        nullif(a.result->'patient'->>'name', '') as ai_name, nullif(a.result->'patient'->>'dateOfBirth', '') as ai_dob,
        l.id as lead_id, l.name as lead_name, l.dob::text as lead_dob, l.stage as lead_stage
      from service_mentions m
      join calls on calls.id = m.call_id
      left join services s on s.id = m.service_id
      left join services p on p.id = s.parent_id
      left join call_analyses a on a.call_id = calls.id and a.status = 'completed'
      left join lateral (
        select id, name, dob, stage from leads
        where phone_tail = right(regexp_replace(coalesce(case when calls.direction = 'inbound' then calls.from_number else calls.to_number end, ''), '[^0-9]', '', 'g'), 10)
        order by (stage not in ('won', 'lost')) desc, updated_at desc
        limit 1
      ) l on true
      where ${filter}
      order by m.call_started_at desc, name
      limit ${SERVICE_MENTIONS_PAGE_SIZE} offset ${(f.page - 1) * SERVICE_MENTIONS_PAGE_SIZE}`),
    db.execute(sql`select count(*)::int as n from service_mentions m join calls on calls.id = m.call_id where ${filter}`),
  ]);

  type Raw = Record<string, unknown> & { callId: string; direction: "inbound" | "outbound"; from_number: string | null; to_number: string | null; from_name: string | null; to_name: string | null };
  const raw = list.rows as Raw[];
  // Semble patients with the caller's number (only for users allowed to see Semble data; exactly one match).
  const semble = can(user, "semble.read")
    ? await semblePatientsForCalls(raw.map((r) => ({ id: r.callId, direction: r.direction, fromNumber: r.from_number, toNumber: r.to_number })))
    : new Map<string, { id: string; name: string }[]>();
  const leadsVisible = resolveScope(user.permissions, "leads.read") !== null;
  const stageLabel = new Map<string, string>(STAGES.map((s) => [s.key, s.label]));

  const rows = raw.map((r): ServiceMentionRow => {
    const inbound = r.direction === "inbound";
    const sembleOne = semble.get(r.callId);
    const sembleName = sembleOne?.length === 1 ? sembleOne[0]!.name : null;
    // The phone system often shows the number itself as the name; only a name with letters counts.
    const rawPhoneName = inbound ? r.from_name : r.to_name;
    const phoneName = rawPhoneName && /\p{L}/u.test(rawPhoneName) ? rawPhoneName : null;
    const candidates: [string | null, ServiceMentionRow["patientNameSource"]][] = [
      [r.ai_name as string | null, "call"],
      [leadsVisible ? (r.lead_name as string | null) : null, "lead"],
      [sembleName, "semble"],
      [phoneName, "phone"],
    ];
    const [patientName, patientNameSource] = candidates.find(([v]) => v && v.trim()) ?? [null, null];
    return {
      id: r.id as string,
      key: r.key as string,
      name: r.name as string,
      kind: r.kind as ServiceCount["kind"],
      category: (r.category as string | null) ?? null,
      mentionedAs: r.mentionedAs as string,
      saidBy: r.saidBy as string | null,
      quote: r.quote as string | null,
      callId: r.callId,
      startedAt: new Date(r.startedAt as string),
      direction: r.direction,
      phone: inbound ? r.from_number : r.to_number,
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
