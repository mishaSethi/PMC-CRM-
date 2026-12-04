import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./access";
import { timestamps } from "./_shared";

/** Typed key/value settings. Shapes and defaults live in src/modules/settings/definitions.ts. */
export const appSettings = pgTable("app_settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedBy: uuid().references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

/** Weekly opening hours, used to calculate callback deadlines. 0 = Sunday … 6 = Saturday. */
export const businessHours = pgTable(
  "business_hours",
  {
    dayOfWeek: smallint().primaryKey(),
    isOpen: boolean().notNull().default(false),
    opensAt: time(),
    closesAt: time(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("business_hours_day_ck", sql`${t.dayOfWeek} between 0 and 6`),
    check(
      "business_hours_times_ck",
      sql`(not ${t.isOpen}) or (${t.opensAt} is not null and ${t.closesAt} is not null and ${t.opensAt} < ${t.closesAt})`,
    ),
  ],
);

export const holidays = pgTable("holidays", {
  id: uuid().primaryKey().defaultRandom(),
  date: date().notNull().unique(),
  name: text().notNull(),
  ...timestamps,
});

export const approvalStatus = pgEnum("approval_status", ["draft", "approved"]);

/**
 * Retention periods per data category. Nothing is purged for a category until
 * its policy is approved. retention_days NULL means "keep" (no automatic purge).
 */
export const retentionPolicies = pgTable(
  "retention_policies",
  {
    dataCategory: text().primaryKey(),
    description: text().notNull(),
    retentionDays: integer(),
    status: approvalStatus().notNull().default("draft"),
    approvedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }),
    notes: text(),
    ...timestamps,
  },
  (t) => [
    check("retention_days_ck", sql`${t.retentionDays} is null or ${t.retentionDays} >= 0`),
    check(
      "retention_approval_ck",
      sql`${t.status} <> 'approved' or (${t.approvedBy} is not null and ${t.approvedAt} is not null)`,
    ),
  ],
);

export const processorStatus = pgEnum("processor_status", [
  "not_reviewed",
  "approved",
  "rejected",
  "suspended",
]);

/**
 * External services that receive or provide CRM data (Xelion, Semble,
 * transcription, AI). The integration layer refuses to exchange data with a
 * processor unless its status is "approved" AND its environment kill-switch is on.
 */
export const externalProcessors = pgTable(
  "external_processors",
  {
    key: text().primaryKey(),
    name: text().notNull(),
    purpose: text().notNull(),
    dataCategories: text().array().notNull().default(sql`'{}'::text[]`),
    dataRegion: text(),
    dpaSigned: boolean().notNull().default(false),
    status: processorStatus().notNull().default("not_reviewed"),
    approvedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }),
    reviewNotes: text(),
    ...timestamps,
  },
  (t) => [
    check(
      "processor_approval_ck",
      sql`${t.status} <> 'approved' or (${t.approvedBy} is not null and ${t.approvedAt} is not null)`,
    ),
  ],
);
