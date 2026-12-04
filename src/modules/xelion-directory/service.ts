import "server-only";

import { asc, eq, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { getDb } from "@/db/client";
import { calls, users, userXelionAccounts } from "@/db/schema";

/**
 * Who and what handles the clinic's calls, built from the imported Xelion
 * calls (read-only; nothing is invented):
 *   - Xelion users: the staff accounts that answer and make calls
 *   - phone lines:  the lines/locations calls are routed through
 *   - clinic numbers (caller ID): numbers calls arrive on, and numbers shown
 *     to patients on outgoing calls
 */

/**
 * These lists aggregate every imported call, so they are cached briefly. The
 * link action expires the tag, so a new CRM link shows straight away.
 */
export const DIRECTORY_CACHE_TAG = "xelion-directory";

function directoryCache() {
  cacheTag(DIRECTORY_CACHE_TAG);
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });
}

const n = (cond: ReturnType<typeof sql>) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);
const names = (col: ReturnType<typeof sql> | typeof calls.phoneLineName) =>
  sql<string[]>`coalesce(array_agg(distinct ${col}) filter (where ${col} is not null), '{}')`;

export async function listXelionUsers() {
  "use cache";
  directoryCache();
  const rows = await getDb()
    .select({
      ref: calls.xelionUserRef,
      name: sql<string | null>`max(${calls.xelionUserName})`,
      answered: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'answered'`),
      outgoing: n(sql`${calls.direction} = 'outbound'`),
      total: sql<number>`count(*)`.mapWith(Number),
      withRecording: n(sql`${calls.recordingAvailable}`),
      lastCallAt: sql<Date>`max(${calls.startedAt})`.mapWith(calls.startedAt),
      lines: names(calls.phoneLineName),
      crmUserId: sql<string | null>`max(${userXelionAccounts.userId}::text)`,
      crmUserName: sql<string | null>`max(${users.name})`,
    })
    .from(calls)
    .leftJoin(userXelionAccounts, eq(userXelionAccounts.xelionUserRef, calls.xelionUserRef))
    .leftJoin(users, eq(users.id, userXelionAccounts.userId))
    .where(sql`${calls.xelionUserRef} is not null`)
    .groupBy(calls.xelionUserRef)
    .orderBy(sql`count(*) desc`);
  return rows.map((r) => ({ ...r, ref: r.ref! }));
}

export async function listPhoneLines() {
  "use cache";
  directoryCache();
  return getDb()
    .select({
      name: calls.phoneLineName,
      incoming: n(sql`${calls.direction} = 'inbound'`),
      answered: n(sql`${calls.outcome} = 'answered'`),
      missed: n(sql`${calls.outcome} = 'missed'`),
      voicemail: n(sql`${calls.outcome} = 'voicemail'`),
      outgoing: n(sql`${calls.direction} = 'outbound'`),
      staff: sql<number>`count(distinct ${calls.xelionUserRef})`.mapWith(Number),
      lastCallAt: sql<Date>`max(${calls.startedAt})`.mapWith(calls.startedAt),
    })
    .from(calls)
    .where(sql`${calls.phoneLineName} is not null`)
    .groupBy(calls.phoneLineName)
    .orderBy(sql`count(*) desc`);
}

/** Clinic numbers: the "to" number of incoming calls and the caller ID ("from") of outgoing calls. */
export async function listClinicNumbers() {
  "use cache";
  directoryCache();
  const clinicNumber = sql<string>`case when ${calls.direction} = 'inbound' then ${calls.toNumber} else ${calls.fromNumber} end`;
  return getDb()
    .select({
      number: clinicNumber,
      received: n(sql`${calls.direction} = 'inbound'`),
      missed: n(sql`${calls.outcome} = 'missed'`),
      sent: n(sql`${calls.direction} = 'outbound'`),
      lines: names(calls.phoneLineName),
      lastUsedAt: sql<Date>`max(${calls.startedAt})`.mapWith(calls.startedAt),
    })
    .from(calls)
    .where(sql`${clinicNumber} is not null`)
    .groupBy(clinicNumber)
    .orderBy(sql`count(*) desc`);
}

export async function listCrmUsers() {
  return getDb()
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(asc(users.name));
}

/**
 * Staff directory: each Xelion user with the locations (lines) and clinic
 * numbers their calls went through, plus the CRM account they are linked to.
 * Clinic number = the number dialled on calls they answered, or the caller ID
 * shown on calls they made.
 */
export async function listStaffDirectory() {
  "use cache";
  directoryCache();
  const clinicNumber = sql`case when ${calls.direction} = 'inbound' then ${calls.toNumber} else ${calls.fromNumber} end`;
  const rows = await getDb()
    .select({
      ref: calls.xelionUserRef,
      name: sql<string | null>`max(${calls.xelionUserName})`,
      lines: names(calls.phoneLineName),
      numbers: names(clinicNumber),
      answered: n(sql`${calls.direction} = 'inbound' and ${calls.outcome} = 'answered'`),
      outgoing: n(sql`${calls.direction} = 'outbound'`),
      lastCallAt: sql<Date>`max(${calls.startedAt})`.mapWith(calls.startedAt),
      crmUserName: sql<string | null>`max(${users.name})`,
      crmUserEmail: sql<string | null>`max(${users.email})`,
    })
    .from(calls)
    .leftJoin(userXelionAccounts, eq(userXelionAccounts.xelionUserRef, calls.xelionUserRef))
    .leftJoin(users, eq(users.id, userXelionAccounts.userId))
    .where(sql`${calls.xelionUserRef} is not null`)
    .groupBy(calls.xelionUserRef)
    .orderBy(sql`max(${calls.xelionUserName}) asc nulls last`);
  return rows.map((r) => ({ ...r, ref: r.ref! }));
}

export type StaffMember = Awaited<ReturnType<typeof listStaffDirectory>>[number];
