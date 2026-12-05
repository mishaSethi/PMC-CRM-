import "server-only";
import { asc } from "drizzle-orm";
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
