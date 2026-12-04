import {
  bigint,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./access";

export const auditActorType = pgEnum("audit_actor_type", ["user", "system", "integration"]);

/**
 * Append-only audit trail. A database trigger (migration "audit_append_only")
 * rejects UPDATE and DELETE so entries cannot be altered by the application.
 * Retention-based purging will run through a dedicated, audited function once
 * an audit retention policy is approved.
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    actorType: auditActorType().notNull(),
    // RESTRICT: users with audit history are deactivated, never deleted.
    actorUserId: uuid().references(() => users.id, { onDelete: "restrict" }),
    /** e.g. "lead.update", "report.export", "patient.view" */
    action: text().notNull(),
    entityType: text(),
    entityId: text(),
    before: jsonb(),
    after: jsonb(),
    metadata: jsonb(),
    ipAddress: text(),
    userAgent: text(),
  },
  (t) => [
    index().on(t.occurredAt),
    index().on(t.entityType, t.entityId),
    index().on(t.actorUserId, t.occurredAt),
  ],
);
