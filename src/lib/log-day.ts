import { sql, type AnyColumn, type SQL } from "drizzle-orm";

/**
 * Integration logs (Settings → Xelion, Semble, AssemblyAI, Grok) show one day
 * at a time, picked with ?logDay=YYYY-MM-DD; today (clinic time) by default.
 */
export const LOG_DAY_PARAM = "logDay";

/** The day asked for in the URL when it is a real date not after today, else today. */
export function parseLogDay(v: string | string[] | undefined, today: string): string {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return today;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return today;
  return s > today ? today : s < "2020-01-01" ? today : s;
}

/** The day before / after a YYYY-MM-DD day. */
export function shiftDay(day: string, by: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

/** Rows whose time falls on that day in the clinic's time zone (midnight to midnight). */
export function onLogDay(column: AnyColumn, day: string, timeZone: string): SQL {
  return sql`(${column} >= ((${day}::date)::timestamp at time zone ${timeZone}) and ${column} < (((${day}::date) + 1)::timestamp at time zone ${timeZone}))`;
}
