"use server";

import { sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb } from "@/db/client";
import { can, getCurrentUser } from "@/lib/auth/dal";
import type { FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { SERVICE_KINDS, serviceKey, serviceTarget, type ListedService, type ServiceKind } from "./contract";

/**
 * Keywords → Services: a service dragged between Services and Negative
 * services. Every mention of it (all dates) moves to the new list in one
 * transaction, and the decision is kept in service_classifications so calls
 * checked later are sorted the same way (see keywords/detect).
 */
export async function moveServiceAction(nameKey: string, to: ServiceKind): Promise<FormState & { moveId?: string }> {
  const user = await getCurrentUser();
  if (!user || !can(user, "keywords.manage")) return { error: "You do not have permission to move services." };
  if (!Object.hasOwn(SERVICE_KINDS, to) || typeof nameKey !== "string" || !/^(offered|not_offered):[a-z0-9-]{1,120}$/.test(nameKey)) return { error: "Unknown service." };

  const db = getDb();
  const [found, listedRows] = await Promise.all([
    db.execute(sql`
      select m.kind, coalesce(s.name, max(m.name)) as name, count(*)::int as n
      from service_mentions m left join services s on s.id = m.service_id
      where m.name_key = ${nameKey}
      group by m.kind, s.name
      order by n desc limit 1`),
    db.execute(sql`select s.id, s.name, p.name as category from services s left join services p on p.id = s.parent_id`),
  ]);
  const from = found.rows[0] as { kind: ServiceKind; name: string; n: number } | undefined;
  if (!from) return { error: "This service is no longer on file. Refresh the page." };
  if (from.kind === to) return { ok: true, message: `“${from.name}” is already in ${SERVICE_KINDS[to]}.` };

  const listed = listedRows.rows as ListedService[];
  const target = serviceTarget(to, from.name, listed);
  const key = serviceKey(from.name);

  const moved = await db.transaction(async (tx) => {
    // A call that already has the target entry keeps that one (one row per service per call).
    await tx.execute(sql`
      delete from service_mentions m
      where m.name_key = ${nameKey}
        and exists (select 1 from service_mentions o where o.call_id = m.call_id and o.name_key = ${target.nameKey})`);
    const res = await tx.execute(sql`
      update service_mentions
      set kind = ${target.kind}, service_id = ${target.serviceId}, name = ${target.name}, name_key = ${target.nameKey}
      where name_key = ${nameKey}`);
    await tx.execute(sql`
      insert into service_classifications (key, kind, name, updated_by, updated_at)
      values (${key}, ${to}, ${target.name}, ${user.id}, now())
      on conflict (key) do update set kind = excluded.kind, name = excluded.name, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "service.reclassify",
      entityType: "service",
      entityId: key,
      before: { kind: from.kind, nameKey },
      after: { kind: to, nameKey: target.nameKey },
      metadata: { name: target.name, mentions: res.rowCount ?? 0 },
    });
    return res.rowCount ?? 0;
  });

  refresh();
  return {
    ok: true,
    moveId: target.nameKey,
    message: `“${target.name}” moved to ${SERVICE_KINDS[to]}${to === "offered" ? " (a service Private Medical Clinic provides)" : ""} · ${moved.toLocaleString("en-GB")} mention${moved === 1 ? "" : "s"} updated.`,
  };
}
