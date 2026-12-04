import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps } from "./_shared";

/**
 * Users, roles, permissions and teams.
 *
 * Login tables (credentials, sessions, avatars, preferences) are in auth.ts.
 */

export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    name: text().notNull(),
    isActive: boolean().notNull().default(true),
    lastLoginAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`)],
);

export const roles = pgTable("roles", {
  id: uuid().primaryKey().defaultRandom(),
  /** Stable identifier used in code, e.g. "super_admin". */
  key: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  /** System roles are seeded and cannot be deleted from the UI. */
  isSystem: boolean().notNull().default(false),
  ...timestamps,
});

/** Permission catalogue. Keys are defined in src/lib/rbac/permissions.ts and synced by the seed. */
export const permissions = pgTable("permissions", {
  key: text().primaryKey(),
  module: text().notNull(),
  description: text().notNull(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionKey: text()
      .notNull()
      .references(() => permissions.key, { onDelete: "cascade", onUpdate: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] }), index().on(t.roleId)],
);

export const teams = pgTable("teams", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull().unique(),
  description: text(),
  isActive: boolean().notNull().default(true),
  ...timestamps,
});

export const teamMemberRole = pgEnum("team_member_role", ["manager", "member"]);

/** Defines the "team" scope: a manager can see records of members of teams they manage. */
export const teamMembers = pgTable(
  "team_members",
  {
    teamId: uuid()
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    memberRole: teamMemberRole().notNull().default("member"),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index().on(t.userId)],
);

/**
 * Maps Xelion user identities to CRM users. The exact Xelion identifier format
 * is unconfirmed until API access exists, so it is stored as opaque text.
 */
export const userXelionAccounts = pgTable(
  "user_xelion_accounts",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    xelionUserRef: text().notNull().unique(),
    displayName: text(),
    ...timestamps,
  },
  (t) => [index().on(t.userId)],
);
