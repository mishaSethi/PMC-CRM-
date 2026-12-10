import "server-only";
import { asc, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { services } from "@/db/schema";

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

/** Period choices on the Services page (days back; null = all time). */
export const MENTION_PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: null, label: "All time" },
] as const;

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
export async function serviceMentionStats(days: number | null): Promise<ServiceMentionStats> {
  const since = days ? sql`m.call_started_at >= now() - make_interval(days => ${days})` : sql`true`;
  const sinceCalls = days ? sql`c.started_at >= now() - make_interval(days => ${days})` : sql`true`;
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
          where t.status = 'completed' and jsonb_array_length(coalesce(t.turns, '[]'::jsonb)) > 1 and sc.call_id is null and ${sinceCalls}) as waiting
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
