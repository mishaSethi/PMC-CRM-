import { sql } from "drizzle-orm";
import { bigserial, boolean, date, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./access";
import { calls } from "./calls";

/**
 * Leads: people who rang the clinic and should be followed up – created
 * automatically for every missed call (one open lead per phone number; a
 * repeat call joins it). Stages move forward automatically from the call log
 * (call-backs) and Semble bookings (won), and can be changed by staff.
 */

export const leadStage = pgEnum("lead_stage", ["new", "attempted", "contacted", "follow_up", "won", "lost"]);

export const leads = pgTable(
  "leads",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** The number as it appeared in the call log, e.g. +447700900123. */
    phone: text().notNull(),
    /** Last 10 digits of the number – the same form used to find the caller's calls. */
    phoneTail: text().notNull(),
    name: text(),
    dob: date({ mode: "string" }),
    email: text(),
    /** Where the name came from: semble (confirmed), ai, xelion (phone contact) or manual. */
    detailsSource: text(),
    stage: leadStage().notNull().default("new"),
    /** missed_call | answered_call | manual */
    source: text().notNull().default("missed_call"),
    ownerId: uuid().references(() => users.id, { onDelete: "set null" }),
    serviceInterest: text(),
    locationInterest: text(),
    /** Set when the lead is won through a confirmed Semble booking. */
    bookedService: text(),
    bookedLocation: text(),
    bookedFor: timestamp({ withTimezone: true }),
    bookingSembleId: text(),
    patientSembleId: text(),
    lostReason: text(),
    /** Latest AI analysis of the caller's calls (empty until AI analysis is approved). */
    opportunityScore: integer(),
    aiSummary: text(),
    nextAction: text(),
    followUpAt: date({ mode: "string" }),
    firstCallAt: timestamp({ withTimezone: true }).notNull(),
    lastCallAt: timestamp({ withTimezone: true }).notNull(),
    lastMissedAt: timestamp({ withTimezone: true }),
    missedCount: integer().notNull().default(0),
    /** When the clinic first reached the caller after the missed call. */
    contactedAt: timestamp({ withTimezone: true }),
    stageChangedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    /** A member of staff set the stage; automatic rules then only move it to Won. */
    stageSetManually: boolean().notNull().default(false),
    closedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("leads_phone_tail_idx").on(t.phoneTail),
    index("leads_stage_idx").on(t.stage, t.lastCallAt.desc()),
    index("leads_owner_idx").on(t.ownerId),
    // At most one open lead per number.
    uniqueIndex("leads_open_phone_unique").on(t.phoneTail).where(sql`stage not in ('won', 'lost')`),
  ],
);

/** Calls that created or joined a lead (each call belongs to at most one lead). */
export const leadCalls = pgTable(
  "lead_calls",
  {
    callId: uuid()
      .primaryKey()
      .references(() => calls.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("lead_calls_lead_idx").on(t.leadId)],
);

/** The lead's timeline: notes, stage changes, assignments, automatic updates. */
export const leadActivities = pgTable(
  "lead_activities",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** created | stage | note | assigned | details | booking | ai | call */
    kind: text().notNull(),
    text: text().notNull(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    callId: uuid().references(() => calls.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("lead_activities_lead_idx").on(t.leadId, t.createdAt.desc())],
);
