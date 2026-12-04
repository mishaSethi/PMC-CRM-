import { eq, inArray, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { calls, userXelionAccounts, xelionSyncState } from "@/db/schema";
import { ensureSyncStateRow, XelionError, type XelionClient } from "./client";
import { isCallLog, mapCall, parseXelionTime, UnreadableRecordError, type MappedCall } from "./mapper";
import { writeSyncLog } from "./sync-log";
import type { XelionCommunication } from "./types";

/**
 * Xelion → CRM synchronisation.
 *
 *  - Historical import: walks Xelion's call history from newest to oldest, one
 *    page per step, saving the paging cursor so it can pause and resume.
 *  - Polling: asks for calls created or changed since the last poll, so new
 *    calls appear and late changes (e.g. a recording becoming available) are
 *    picked up.
 *
 * Every write is an upsert on the Xelion call id, so running a page twice
 * never creates duplicates. A record that cannot be read is skipped and
 * counted; it never stops the rest of the import.
 */

export const PAGE_SIZE = 100;
/** Each poll looks back this much further than the previous one, to cover clock differences. */
const POLL_OVERLAP_MS = 10 * 60_000;
/** The very first poll (with no history import) looks back this far. */
const FIRST_POLL_LOOKBACK_MS = 60 * 60_000;
/** Safety limit for one poll (100 pages = 10,000 changed calls). */
const MAX_POLL_PAGES = 100;

export type SyncState = typeof xelionSyncState.$inferSelect;

export async function getSyncState(): Promise<SyncState> {
  await ensureSyncStateRow();
  const [row] = await getDb().select().from(xelionSyncState).where(eq(xelionSyncState.id, "default"));
  return row!;
}

type SyncStateUpdate = PgUpdateSetSource<typeof xelionSyncState>;

export async function updateSyncState(values: SyncStateUpdate): Promise<void> {
  await ensureSyncStateRow();
  await getDb().update(xelionSyncState).set(values).where(eq(xelionSyncState.id, "default"));
}

export type UpsertResult = {
  /** Items Xelion returned. */
  received: number;
  saved: number;
  inserted: number;
  updated: number;
  skipped: number;
  ignored: number;
  oldest: Date | null;
  newest: Date | null;
  /** Start times of the oldest and newest call that was new to the CRM. */
  newOldest: Date | null;
  newNewest: Date | null;
  lastSkipReason?: string;
};

const emptyResult = (): UpsertResult => ({ received: 0, saved: 0, inserted: 0, updated: 0, skipped: 0, ignored: 0, oldest: null, newest: null, newOldest: null, newNewest: null });

function addResult(total: UpsertResult, r: UpsertResult): void {
  total.received += r.received;
  total.saved += r.saved;
  total.inserted += r.inserted;
  total.updated += r.updated;
  total.skipped += r.skipped;
  total.ignored += r.ignored;
  if (r.oldest && (!total.oldest || r.oldest < total.oldest)) total.oldest = r.oldest;
  if (r.newest && (!total.newest || r.newest > total.newest)) total.newest = r.newest;
  if (r.newOldest && (!total.newOldest || r.newOldest < total.newOldest)) total.newOldest = r.newOldest;
  if (r.newNewest && (!total.newNewest || r.newNewest > total.newNewest)) total.newNewest = r.newNewest;
  total.lastSkipReason = r.lastSkipReason ?? total.lastSkipReason;
}

/** Saves one page of Xelion communications. Non-call items (chats, e-mail) are ignored. */
export async function upsertCommunications(items: XelionCommunication[]): Promise<UpsertResult> {
  const result = emptyResult();
  result.received = items.length;
  const mapped: MappedCall[] = [];
  for (const item of items) {
    if (!isCallLog(item)) {
      result.ignored++;
      continue;
    }
    try {
      mapped.push(mapCall(item));
    } catch (err) {
      if (!(err instanceof UnreadableRecordError)) throw err;
      result.skipped++;
      result.lastSkipReason = err.message;
    }
  }
  if (mapped.length === 0) return result;
  for (const m of mapped) {
    if (!result.oldest || m.startedAt < result.oldest) result.oldest = m.startedAt;
    if (!result.newest || m.startedAt > result.newest) result.newest = m.startedAt;
  }

  const db = getDb();
  // Xelion user → CRM user, for calls whose Xelion user has been mapped in User Management.
  const userRefs = [...new Set(mapped.map((m) => m.xelionUserRef).filter((r): r is string => r !== null))];
  const mapping = new Map<string, string>();
  if (userRefs.length > 0) {
    const rows = await db
      .select({ ref: userXelionAccounts.xelionUserRef, userId: userXelionAccounts.userId })
      .from(userXelionAccounts)
      .where(inArray(userXelionAccounts.xelionUserRef, userRefs));
    for (const r of rows) mapping.set(r.ref, r.userId);
  }

  const now = new Date();
  const rows = mapped.map((m) => ({ ...m, assignedUserId: m.xelionUserRef ? (mapping.get(m.xelionUserRef) ?? null) : null, lastSyncedAt: now }));
  // Columns refreshed when Xelion sends a call again. assigned_user_id keeps a manual
  // assignment if the call's Xelion user is not mapped.
  const refreshed = Object.fromEntries(
    Object.keys(rows[0]!)
      .filter((k) => k !== "xelionOid" && k !== "assignedUserId")
      .map((k) => [k, sql.raw(`excluded.${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`)]),
  );
  const written = await db
    .insert(calls)
    .values(rows)
    .onConflictDoUpdate({
      target: calls.xelionOid,
      set: {
        ...refreshed,
        assignedUserId: sql`coalesce(excluded.assigned_user_id, ${calls.assignedUserId})`,
        updatedAt: sql`now()`,
      },
    })
    // xmax = 0 means the row was newly inserted rather than updated (PostgreSQL).
    .returning({ inserted: sql<boolean>`(xmax = 0)`, startedAt: calls.startedAt });
  result.saved = rows.length;
  const fresh = written.filter((w) => w.inserted);
  result.inserted = fresh.length;
  for (const w of fresh) {
    if (!result.newOldest || w.startedAt < result.newOldest) result.newOldest = w.startedAt;
    if (!result.newNewest || w.startedAt > result.newNewest) result.newNewest = w.startedAt;
  }
  result.updated = result.saved - result.inserted;
  return result;
}

function describe(err: unknown): string {
  if (err instanceof XelionError) return err.message;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

async function recordSuccess(extra: SyncStateUpdate, page: UpsertResult): Promise<void> {
  await updateSyncState({
    ...extra,
    lastSuccessAt: new Date(),
    lastConnectionOkAt: new Date(),
    consecutiveErrors: 0,
    ...(page.skipped > 0
      ? { skippedRecords: sql`${xelionSyncState.skippedRecords} + ${page.skipped}`, lastSkippedReason: page.lastSkipReason }
      : {}),
  });
}

export async function recordError(err: unknown): Promise<void> {
  await updateSyncState({
    lastError: describe(err),
    lastErrorAt: new Date(),
    consecutiveErrors: sql`${xelionSyncState.consecutiveErrors} + 1`,
  });
}

/**
 * Imports one historical page (older than the saved cursor). Returns true while
 * more pages remain.
 */
export async function historicalStep(client: XelionClient): Promise<boolean> {
  const state = await getSyncState();
  if (state.paused || state.historicalStatus !== "running") return false;

  const startedAt = new Date();
  let saved: UpsertResult;
  let page: Awaited<ReturnType<XelionClient["listCommunications"]>>;
  let items: XelionCommunication[];
  try {
    page = await client.listCommunications({ limit: PAGE_SIZE, before: state.historicalCursor ?? undefined });
    items = page.data.map((d) => d.object);
    saved = await upsertCommunications(items);
  } catch (err) {
    await writeSyncLog({ kind: "history", ok: false, startedAt, pages: 1, detail: `History page ${state.historicalPages + 1} failed: ${describe(err)}` });
    throw err;
  }

  const nextCursor = page.meta?.paging?.previousId ?? items.at(-1)?.oid ?? null;
  const done = items.length < PAGE_SIZE || !nextCursor || nextCursor === state.historicalCursor;
  const first = state.historicalCursor === null ? parseXelionTime(items[0]?.date) : null;

  await recordSuccess(
    {
      historicalCursor: done ? state.historicalCursor : nextCursor,
      historicalPages: sql`${xelionSyncState.historicalPages} + 1`,
      ...(first ? { newestAvailableAt: first } : {}),
      ...(done ? { historicalStatus: "completed", historicalCompletedAt: new Date() } : {}),
    },
    saved,
  );
  await writeSyncLog({
    kind: "history",
    startedAt,
    pages: 1,
    received: saved.received,
    inserted: saved.inserted,
    updated: saved.updated,
    skipped: saved.skipped,
    ignored: saved.ignored,
    oldestCallAt: saved.oldest,
    newestCallAt: saved.newest,
    detail: `History page ${state.historicalPages + 1}${done ? " – history import completed" : ""}${saved.lastSkipReason ? `. Skipped: ${saved.lastSkipReason}` : ""}`,
  });
  return !done;
}

/** Imports calls created or changed since the last poll. */
export async function pollChanges(client: XelionClient): Promise<UpsertResult> {
  const state = await getSyncState();
  const startedAt = new Date();
  const from = state.lastPollFrom
    ? new Date(state.lastPollFrom.getTime() - POLL_OVERLAP_MS)
    : new Date(startedAt.getTime() - FIRST_POLL_LOOKBACK_MS);

  const total = emptyResult();
  let pages = 0;
  let before: string | undefined;
  try {
    for (let i = 0; i < MAX_POLL_PAGES; i++) {
      const page = await client.listCommunications({ limit: PAGE_SIZE, lastModifiedFrom: from, before });
      pages++;
      const items = page.data.map((d) => d.object);
      addResult(total, await upsertCommunications(items));
      const next = page.meta?.paging?.previousId;
      if (items.length < PAGE_SIZE || !next || next === before) break;
      before = next;
    }
  } catch (err) {
    await writeSyncLog({ kind: "poll", ok: false, startedAt, windowFrom: from, pages, received: total.received, inserted: total.inserted, updated: total.updated, skipped: total.skipped, ignored: total.ignored, detail: describe(err) });
    throw err;
  }

  await recordSuccess({ lastPollFrom: startedAt, lastPollAt: new Date() }, total);
  await writeSyncLog({
    kind: "poll",
    startedAt,
    windowFrom: from,
    pages,
    received: total.received,
    inserted: total.inserted,
    updated: total.updated,
    skipped: total.skipped,
    ignored: total.ignored,
    // For a check, the dates shown are those of the calls that were new to the CRM.
    oldestCallAt: total.inserted > 0 ? total.newOldest : total.oldest,
    newestCallAt: total.inserted > 0 ? total.newNewest : total.newest,
    detail:
      total.saved === 0
        ? "No new or changed calls"
        : `${total.inserted} new, ${total.updated} refreshed (already in CRM)${total.skipped ? `, ${total.skipped} skipped (${total.lastSkipReason ?? "unreadable"})` : ""}`,
  });
  return total;
}

/**
 * Connection test for the Settings screen: reads the newest and the oldest
 * communication (read-only) and stores their dates for the progress bar.
 */
export async function testConnection(client: XelionClient): Promise<{ newest: Date | null; oldest: Date | null }> {
  const startedAt = new Date();
  let newest: Awaited<ReturnType<XelionClient["listCommunications"]>>;
  let oldest: typeof newest;
  try {
    newest = await client.listCommunications({ limit: 1, force: true });
    oldest = await client.listCommunications({ limit: 1, order: "ascending" });
  } catch (err) {
    await writeSyncLog({ kind: "connection_test", ok: false, startedAt, detail: describe(err) });
    throw err;
  }
  const result = {
    newest: parseXelionTime(newest.data[0]?.object.date),
    oldest: parseXelionTime(oldest.data[0]?.object.date),
  };
  await updateSyncState({
    lastConnectionOkAt: new Date(),
    oldestAvailableAt: result.oldest,
    newestAvailableAt: result.newest,
  });
  await writeSyncLog({
    kind: "connection_test",
    startedAt,
    pages: 2,
    oldestCallAt: result.oldest,
    newestCallAt: result.newest,
    detail: "Connection OK – read the newest and oldest call in Xelion",
  });
  return result;
}
