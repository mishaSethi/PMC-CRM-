import "server-only";

import { and, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { cacheLife } from "next/cache";
import { getDb } from "@/db/client";
import { calls, teamMembers } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/dal";
import { addDays, formatDayRange, parseDay, startOfDayIn } from "@/lib/dates";
import { resolveScope, type Scope } from "@/lib/rbac/permissions";

/**
 * Reading calls imported from Xelion, limited to what the user may see:
 *   calls.read.all  - every call
 *   calls.read.team - calls handled by members of teams the user manages, and their own
 *   calls.read.own  - calls handled by the user (needs their Xelion user mapped)
 */

export const PERIODS = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" } as const;
/** "custom" = the from/to days chosen in the date range picker. */
export type Period = keyof typeof PERIODS | "custom";
export const OUTCOMES = { answered: "Answered", missed: "Missed", voicemail: "Voicemail", outbound: "Outgoing", unknown: "Unknown" } as const;
export type Outcome = keyof typeof OUTCOMES;

export type CallFilters = {
  period: Period;
  /** Custom range (period "custom"): first and last day, "YYYY-MM-DD" in the clinic's time zone. */
  from?: string;
  to?: string;
  direction?: "inbound" | "outbound";
  outcome?: Outcome;
  recording?: boolean;
  /** Phone line (location) name, e.g. "London". */
  line?: string;
  /** Matches caller/receiver number or name, or the Xelion user. */
  q?: string;
  page: number;
};

export const PAGE_SIZE = 50;

export function callsScope(user: CurrentUser): Scope | null {
  return resolveScope(user.permissions, "calls.read");
}

/** The Leads screen shows the same Xelion call data, governed by the leads.read permission. */
export function leadsScope(user: CurrentUser): Scope | null {
  return resolveScope(user.permissions, "leads.read");
}

export function scopeWhere(user: Pick<CurrentUser, "id">, scope: Scope): SQL | undefined {
  if (scope === "all") return undefined;
  if (scope === "own") return eq(calls.assignedUserId, user.id);
  const managedTeams = getDb()
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(and(eq(teamMembers.userId, user.id), eq(teamMembers.memberRole, "manager")));
  const teamUsers = getDb().select({ userId: teamMembers.userId }).from(teamMembers).where(inArray(teamMembers.teamId, managedTeams));
  return or(eq(calls.assignedUserId, user.id), inArray(calls.assignedUserId, teamUsers));
}

/** Start (inclusive) and end (exclusive) of the filter's period. Null = open-ended. */
export function periodRange(f: Pick<CallFilters, "period" | "from" | "to">, timeZone: string): { start: Date | null; end: Date | null } {
  if (f.period === "custom") {
    return {
      start: f.from ? startOfDayIn(f.from, timeZone) : null,
      end: f.to ? startOfDayIn(addDays(f.to, 1), timeZone) : null,
    };
  }
  return { start: periodStart(f.period, timeZone), end: null };
}

/** Human label for the filter's period, e.g. "Last 30 days" or "1 – 30 Nov 2026". */
export function periodLabel(f: Pick<CallFilters, "period" | "from" | "to">): string {
  if (f.period !== "custom") return PERIODS[f.period];
  if (f.from && f.to) return formatDayRange(f.from, f.to);
  if (f.from) return `From ${formatDayRange(f.from, f.from)}`;
  if (f.to) return `Up to ${formatDayRange(f.to, f.to)}`;
  return PERIODS.all;
}

/** The period as URL parameters (period=…, or from=…&to=… for a custom range). */
export function periodParams(f: Pick<CallFilters, "period" | "from" | "to">): Record<string, string | undefined> {
  return f.period === "custom" ? { from: f.from, to: f.to } : { period: f.period };
}

/** Start of a preset period in the clinic's time zone. */
export function periodStart(period: Period, timeZone: string): Date | null {
  if (period === "all" || period === "custom") return null;
  const now = new Date();
  if (period === "7d") return new Date(now.getTime() - 7 * 86400_000);
  if (period === "30d") return new Date(now.getTime() - 30 * 86400_000);
  // "today": midnight in the clinic's zone.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const zonedNowAsUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const offset = zonedNowAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!) - offset);
}

function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function filterWhere(user: CurrentUser, scope: Scope, f: Omit<CallFilters, "page">, timeZone: string, withOutcome = true): SQL | undefined {
  const { start, end } = periodRange(f, timeZone);
  return filterWhereFrom(user, scope, f, start, withOutcome, end);
}

/** The call filters as SQL, with the period already worked out (so cached callers need not read the clock). */
export function filterWhereFrom(
  user: Pick<CurrentUser, "id">,
  scope: Scope,
  f: Omit<CallFilters, "page">,
  start: Date | null,
  withOutcome = true,
  end: Date | null = null,
): SQL | undefined {
  const conditions: (SQL | undefined)[] = [scopeWhere(user, scope)];
  if (start) conditions.push(gte(calls.startedAt, start));
  if (end) conditions.push(lt(calls.startedAt, end));
  if (f.direction) conditions.push(eq(calls.direction, f.direction));
  if (withOutcome && f.outcome) conditions.push(eq(calls.outcome, f.outcome));
  if (f.recording !== undefined) conditions.push(eq(calls.recordingAvailable, f.recording));
  if (f.line) conditions.push(eq(calls.phoneLineName, f.line));
  const q = f.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    // Phone numbers: also match ignoring spaces, e.g. "07700 900123" vs "+447700900123".
    const digits = q.replace(/\D/g, "").replace(/^0/, "");
    conditions.push(
      or(
        ilike(calls.fromNumber, like),
        ilike(calls.toNumber, like),
        ilike(calls.fromName, like),
        ilike(calls.toName, like),
        ilike(calls.xelionUserName, like),
        ...(digits.length >= 4 ? [ilike(calls.fromNumber, `%${digits}%`), ilike(calls.toNumber, `%${digits}%`)] : []),
      ),
    );
  }
  return and(...conditions.filter((c): c is SQL => c !== undefined));
}

export async function listCalls(user: CurrentUser, scope: Scope, f: CallFilters, timeZone: string) {
  const where = filterWhere(user, scope, f, timeZone);
  const db = getDb();
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: calls.id,
        startedAt: calls.startedAt,
        direction: calls.direction,
        outcome: calls.outcome,
        fromNumber: calls.fromNumber,
        fromName: calls.fromName,
        toNumber: calls.toNumber,
        toName: calls.toName,
        durationSec: calls.durationSec,
        xelionUserName: calls.xelionUserName,
        phoneLineName: calls.phoneLineName,
        recordingAvailable: calls.recordingAvailable,
      })
      .from(calls)
      .where(where)
      .orderBy(desc(calls.startedAt), desc(calls.id))
      .limit(PAGE_SIZE)
      .offset((f.page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(calls).where(where),
  ]);
  return { rows, total };
}

export type CallRow = Awaited<ReturnType<typeof listCalls>>["rows"][number];

/** Counts for the summary tiles. The outcome filter is ignored so all tiles stay meaningful. */
export async function callStats(user: CurrentUser, scope: Scope, f: Omit<CallFilters, "page">, timeZone: string) {
  const where = filterWhere(user, scope, f, timeZone, false);
  const n = (cond: SQL) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);
  const [row] = await getDb()
    .select({
      total: count(),
      inbound: n(sql`${calls.direction} = 'inbound'`),
      outbound: n(sql`${calls.direction} = 'outbound'`),
      answered: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'answered'`),
      missed: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'missed'`),
      voicemail: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'voicemail'`),
      withRecording: n(sql`${calls.recordingAvailable}`),
      uniqueCallers: sql<number>`count(distinct ${calls.fromNumber}) filter (where ${calls.direction} = 'inbound')`.mapWith(Number),
    })
    .from(calls)
    .where(where);
  return row!;
}

/** One call, only if the user may see it. */
export async function getCallForUser(user: CurrentUser, id: string) {
  const scope = callsScope(user);
  if (!scope) return null;
  const [row] = await getDb()
    .select({ id: calls.id, xelionOid: calls.xelionOid, recordingAvailable: calls.recordingAvailable })
    .from(calls)
    .where(and(eq(calls.id, id), scopeWhere(user, scope)))
    .limit(1);
  return row ?? null;
}

/** Phone line (location) names seen in Xelion calls, for the filter list. */
export async function listPhoneLineNames(): Promise<string[]> {
  "use cache";
  // Reads every call but changes only when a new line appears, so it is kept for a few minutes.
  cacheLife("minutes");
  const rows = await getDb()
    .selectDistinct({ name: calls.phoneLineName })
    .from(calls)
    .where(sql`${calls.phoneLineName} is not null`)
    .orderBy(calls.phoneLineName);
  return rows.map((r) => r.name!);
}

export async function markRecordingMissing(id: string) {
  await getDb()
    .update(calls)
    .set({ recordingAvailable: false, recordingCheckedAt: new Date() })
    .where(eq(calls.id, id));
}

/** Parses ?period=&from=&to=&direction=&outcome=&recording=&q=&page= into filters (unknown values are ignored). A from/to day means a custom range. */
export function parseCallFilters(sp: Record<string, string | string[] | undefined>, defaults: Partial<CallFilters> = {}): CallFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const period = one("period");
  const direction = one("direction");
  const outcome = one("outcome");
  const recording = one("recording");
  const page = Number(one("page"));
  let from = parseDay(one("from"));
  let to = parseDay(one("to"));
  if (from && to && from > to) [from, to] = [to, from];
  const custom = Boolean(from || to);
  return {
    period: custom ? "custom" : period && period in PERIODS ? (period as Period) : (defaults.period ?? "30d"),
    from: custom ? from : undefined,
    to: custom ? to : undefined,
    direction: direction === "inbound" || direction === "outbound" ? direction : defaults.direction,
    outcome: outcome && outcome in OUTCOMES ? (outcome as Outcome) : defaults.outcome,
    recording: recording === "yes" ? true : recording === "no" ? false : defaults.recording,
    line: one("line")?.slice(0, 100) || undefined,
    q: one("q")?.slice(0, 100) || undefined,
    page: Number.isInteger(page) && page > 0 && page < 100_000 ? page : 1,
  };
}

