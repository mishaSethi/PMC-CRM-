import type { Database } from "@/db/client";
import { auditLogs } from "@/db/schema";

export type AuditEntry = {
  actorType: "user" | "system" | "integration";
  actorUserId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
};

/**
 * Writes an audit entry. Pass the transaction handle when the audited change
 * happens inside a transaction so both commit or roll back together.
 */
export async function writeAudit(db: Pick<Database, "insert">, entry: AuditEntry): Promise<void> {
  await db.insert(auditLogs).values({
    actorType: entry.actorType,
    actorUserId: entry.actorUserId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    metadata: entry.metadata ?? null,
    ipAddress: entry.ipAddress,
    userAgent: entry.userAgent,
  });
}
