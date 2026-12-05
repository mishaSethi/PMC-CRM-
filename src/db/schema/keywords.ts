import { type AnyPgColumn, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/**
 * The clinic's services (Keywords → Services). Names only for now; the
 * keywords used to spot each service in calls will be added later.
 * A row with no parent is a service category (e.g. "Private GP"); a row with
 * a parent is one of that category's services (e.g. "Video GP appointment").
 * The lists were taken from privatemedicalclinic.com and inserted by
 * migrations 0011 and 0012, once, so later edits and deletions are kept.
 */
export const services = pgTable(
  "services",
  {
    id: uuid().primaryKey().defaultRandom(),
    parentId: uuid().references((): AnyPgColumn => services.id, { onDelete: "cascade" }),
    name: text().notNull(),
    sortOrder: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  // The same name may appear under two categories (e.g. "Basic Screen"), but only once in each.
  (t) => [unique("services_parent_name_unique").on(t.parentId, t.name).nullsNotDistinct()],
);
