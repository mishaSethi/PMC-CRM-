import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./access";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/**
 * Password login. Kept apart from users so the hash is never selected by
 * accident with ordinary user data.
 */
export const userCredentials = pgTable(
  "user_credentials",
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** scrypt hash in the format produced by src/lib/auth/password.ts */
    passwordHash: text().notNull(),
    passwordChangedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    failedAttempts: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (t) => [check("user_credentials_failed_ck", sql`${t.failedAttempts} >= 0`)],
);

/**
 * Login sessions. The browser holds a random token; only its SHA-256 hash is
 * stored, so a database leak does not expose usable session tokens.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    ipAddress: text(),
    userAgent: text(),
  },
  (t) => [index().on(t.userId), index().on(t.expiresAt)],
);

/**
 * "Forgot password" links. The email holds a random token; only its SHA-256
 * hash is stored. A token works once (usedAt) and only until expiresAt. Asking
 * for a new link removes the user's earlier unused ones.
 */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    requestedIp: text(),
  },
  (t) => [index().on(t.userId), index().on(t.expiresAt)],
);

/** Profile picture. Small (resized in the browser, max 512 KB), served only to signed-in users. */
export const userAvatars = pgTable(
  "user_avatars",
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    contentType: text().notNull(),
    data: bytea().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check("user_avatars_type_ck", sql`${t.contentType} in ('image/png', 'image/jpeg', 'image/webp')`),
    check("user_avatars_size_ck", sql`octet_length(${t.data}) <= 524288`),
  ],
);

/** Per-user preferences, e.g. notification choices. Shapes live in src/modules/preferences. */
export const userPreferences = pgTable("user_preferences", {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  notifications: jsonb().notNull().default(sql`'{}'::jsonb`),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});
