import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./access";

/**
 * Search text kept out of URLs. A search for a name, phone number, email or
 * date of birth is stored here and the URL carries only a random code
 * (?s=<id>), so personal details never appear in the address bar, browser
 * history, bookmarks or server logs. A code only works for the user who made
 * it. Unused codes are removed after 30 days.
 */
export const searchTokens = pgTable(
  "search_tokens",
  {
    /** Random, URL-safe (12 characters). */
    id: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("search_tokens_user_text_idx").on(t.userId, t.text), index("search_tokens_last_used_idx").on(t.lastUsedAt)],
);
