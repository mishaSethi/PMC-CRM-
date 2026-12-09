import { eq, lt, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { sembleBookings, semblePatients, sembleSyncLog, sembleSyncState } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { SembleError, type SembleClient } from "./client";
import { mapBooking, mapPatient, UnreadableRecordError, type MappedBooking, type MappedPatient } from "./mapper";
import type { SembleApiBooking, SembleApiPatient } from "./types";

/**
 * Semble → CRM synchronisation (one direction only: nothing is ever sent back).
 *
 *  - Full import: all patients (cursor paging), then all bookings from
 *    SEMBLE_BOOKINGS_FROM to SEMBLE_BOOKINGS_DAYS_AHEAD days ahead, one 30-day
 *    window at a time. Progress is saved after every page, so it resumes.
 *  - Polling: patients and bookings created or changed since the last poll.
 *
 * Every write is an upsert on the Semble id, so repeating a page is harmless.
 */

export const PAGE_SIZE = 100;
const WINDOW_DAYS = 30;
const POLL_OVERLAP_MS = 15 * 60_000;
const FIRST_POLL_LOOKBACK_MS = 24 * 3600_000;
const MAX_POLL_PAGES = 200;

export type SyncState = typeof sembleSyncState.$inferSelect;
type SyncStateUpdate = PgUpdateSetSource<typeof sembleSyncState>;

export async function getSyncState(): Promise<SyncState> {
  const db = getDb();
  await db.insert(sembleSyncState).values({ id: "default" }).onConflictDoNothing();
  const [row] = await db.select().from(sembleSyncState).where(eq(sembleSyncState.id, "default"));
  return row!;
}

export async function updateSyncState(values: SyncStateUpdate): Promise<void> {
  await getDb().insert(sembleSyncState).values({ id: "default" }).onConflictDoNothing();
  await getDb().update(sembleSyncState).set(values).where(eq(sembleSyncState.id, "default"));
}

export type UpsertResult = { saved: number; skipped: number; lastSkipReason?: string };

function mapAll<A, M>(items: A[], map: (a: A) => M, result: UpsertResult): M[] {
  const out: M[] = [];
  for (const item of items) {
    try {
      out.push(map(item));
    } catch (err) {
      if (!(err instanceof UnreadableRecordError)) throw err;
      result.skipped++;
      result.lastSkipReason = err.message;
    }
  }
  return out;
}

/** "excluded.<column>" for every mapped column, so a re-sent record refreshes the stored copy. */
function refreshed(row: object, key: string) {
  return Object.fromEntries(
    Object.keys(row)
      .filter((k) => k !== key)
      .map((k) => [k, sql.raw(`excluded.${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`)]),
  );
}

/** Keeps the last copy of each id: Semble pages can overlap when records change during paging. */
function dedupe<T extends { sembleId: string }>(rows: T[]): T[] {
  return [...new Map(rows.map((r) => [r.sembleId, r])).values()];
}

/**
 * Saves rows in one statement. If the database refuses the batch, saves them
 * one by one so a single bad record is skipped (and counted) instead of
 * blocking the whole page forever.
 */
async function saveRows<R extends { sembleId: string }>(rows: R[], save: (batch: R[]) => Promise<unknown>, result: UpsertResult): Promise<void> {
  if (rows.length === 0) return;
  try {
    await save(rows);
    result.saved += rows.length;
    return;
  } catch (err) {
    if (rows.length === 1) {
      result.skipped++;
      result.lastSkipReason = `Semble record ${rows[0]!.sembleId} skipped: ${dbReason(err)}`;
      return;
    }
  }
  for (const row of rows) await saveRows([row], save, result);
}

export async function upsertPatients(items: SembleApiPatient[]): Promise<UpsertResult> {
  const result: UpsertResult = { saved: 0, skipped: 0 };
  const mapped = dedupe(mapAll<SembleApiPatient, MappedPatient>(items, mapPatient, result));
  const rows = mapped.map((m) => ({ ...m, lastSyncedAt: new Date() }));
  await saveRows(
    rows,
    (batch) =>
      getDb()
        .insert(semblePatients)
        .values(batch)
        .onConflictDoUpdate({ target: semblePatients.sembleId, set: { ...refreshed(batch[0]!, "sembleId"), updatedAt: sql`now()` } }),
    result,
  );
  return result;
}

export async function upsertBookings(items: SembleApiBooking[]): Promise<UpsertResult> {
  const result: UpsertResult = { saved: 0, skipped: 0 };
  const mapped = dedupe(mapAll<SembleApiBooking, MappedBooking>(items, mapBooking, result));
  const rows = mapped.map((m) => ({ ...m, lastSyncedAt: new Date() }));
  await saveRows(
    rows,
    (batch) =>
      getDb()
        .insert(sembleBookings)
        .values(batch)
        .onConflictDoUpdate({ target: sembleBookings.sembleId, set: { ...refreshed(batch[0]!, "sembleId"), updatedAt: sql`now()` } }),
    result,
  );
  return result;
}

/** The database's own reason (e.g. "value out of range"), not the whole failed SQL statement. */
function dbReason(err: unknown): string {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : null;
  if (cause) return cause;
  return err instanceof Error ? err.message.split("\n")[0]!.slice(0, 300) : String(err);
}

function describe(err: unknown): string {
  if (err instanceof SembleError) return err.message;
  if (err instanceof Error && err.cause instanceof Error) return `Database error: ${err.cause.message}`;
  if (err instanceof Error) return `${err.name}: ${err.message.split("\n")[0]!.slice(0, 300)}`;
  return String(err);
}

async function recordSuccess(extra: SyncStateUpdate, page: UpsertResult): Promise<void> {
  await updateSyncState({
    ...extra,
    lastSuccessAt: new Date(),
    lastConnectionOkAt: new Date(),
    consecutiveErrors: 0,
    ...(page.skipped > 0
      ? { skippedRecords: sql`${sembleSyncState.skippedRecords} + ${page.skipped}`, lastSkippedReason: page.lastSkipReason }
      : {}),
  });
}

export async function recordError(err: unknown): Promise<void> {
  await updateSyncState({
    lastError: describe(err),
    lastErrorAt: new Date(),
    consecutiveErrors: sql`${sembleSyncState.consecutiveErrors} + 1`,
  });
}

export function bookingsImportRange(now = new Date()): { from: Date; to: Date } {
  const env = getEnv();
  return { from: new Date(`${env.SEMBLE_BOOKINGS_FROM}T00:00:00Z`), to: new Date(now.getTime() + env.SEMBLE_BOOKINGS_DAYS_AHEAD * 86400_000) };
}

export type ImportStepResult = {
  more: boolean;
  kind: "import_patients" | "import_bookings";
  patients: number;
  bookings: number;
  skipped: number;
  detail: string;
};

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Imports one page of the full import. Returns null when there is nothing to import. */
export async function importStep(client: SembleClient): Promise<ImportStepResult | null> {
  const state = await getSyncState();
  if (state.paused) return null;

  if (state.patientsStatus === "running") {
    const page = await client.listPatients({ pageSize: PAGE_SIZE, cursor: state.patientsCursor });
    const saved = await upsertPatients(page.data);
    const last = page.data.at(-1)?.id ?? null;
    const done = !page.pageInfo?.hasMore || page.data.length === 0 || !last || last === state.patientsCursor;
    await recordSuccess(
      {
        patientsCursor: done ? state.patientsCursor : last,
        patientsPages: sql`${sembleSyncState.patientsPages} + 1`,
        ...(done ? { patientsStatus: "completed", patientsCompletedAt: new Date() } : {}),
      },
      saved,
    );
    return {
      more: true,
      kind: "import_patients",
      patients: saved.saved,
      bookings: 0,
      skipped: saved.skipped,
      detail: `Patients page ${state.patientsPages + 1}: ${page.data.length} read from Semble${done ? " – all patients imported" : ""}`,
    };
  }

  if (state.bookingsStatus === "running") {
    const { from, to } = bookingsImportRange();
    const start = state.bookingsWindowStart ?? from;
    const end = new Date(Math.min(start.getTime() + WINDOW_DAYS * 86400_000, to.getTime()));
    const page = await client.listBookings({ page: state.bookingsPage, pageSize: PAGE_SIZE, dateRange: { start, end } });
    const saved = await upsertBookings(page.data);
    const windowDone = !page.pageInfo?.hasMore || page.data.length < PAGE_SIZE;
    const allDone = windowDone && end.getTime() >= to.getTime();
    await recordSuccess(
      {
        bookingsWindowStart: windowDone ? end : start,
        bookingsPage: windowDone ? 1 : state.bookingsPage + 1,
        bookingsPages: sql`${sembleSyncState.bookingsPages} + 1`,
        ...(allDone ? { bookingsStatus: "completed", bookingsCompletedAt: new Date() } : {}),
      },
      saved,
    );
    return {
      more: !allDone,
      kind: "import_bookings",
      patients: 0,
      bookings: saved.saved,
      skipped: saved.skipped,
      detail: `Bookings ${day(start)} to ${day(end)}, page ${state.bookingsPage}: ${page.data.length} read from Semble${allDone ? " – all bookings imported" : ""}`,
    };
  }

  return null;
}

// ------------------------------------------------------------------ sync log

export type LogEntry = {
  kind: "poll" | "import_patients" | "import_bookings" | "error" | "worker" | "connection_test" | "booking_check";
  ok?: boolean;
  startedAt: Date;
  finishedAt?: Date;
  patients?: number;
  bookings?: number;
  skipped?: number;
  detail?: string | null;
};

export async function writeLog(e: LogEntry): Promise<void> {
  const finishedAt = e.finishedAt ?? new Date();
  await getDb()
    .insert(sembleSyncLog)
    .values({
      kind: e.kind,
      ok: e.ok ?? true,
      startedAt: e.startedAt,
      finishedAt,
      durationMs: Math.max(0, finishedAt.getTime() - e.startedAt.getTime()),
      patients: e.patients ?? 0,
      bookings: e.bookings ?? 0,
      skipped: e.skipped ?? 0,
      detail: e.detail?.slice(0, 1000) ?? null,
    });
}

const LOG_KEEP_DAYS = 90;

export async function pruneLog(): Promise<void> {
  await getDb()
    .delete(sembleSyncLog)
    .where(lt(sembleSyncLog.startedAt, new Date(Date.now() - LOG_KEEP_DAYS * 86400_000)));
}

/** Short reason for an error, for the log and the status screen. */
export function errorReason(err: unknown): string {
  return describe(err);
}

/** Imports patients and bookings created or changed since the last poll. */
export async function pollChanges(client: SembleClient): Promise<{ patients: number; bookings: number; skipped: number; since: Date; lastSkipReason?: string }> {
  const state = await getSyncState();
  const startedAt = new Date();
  const since = state.lastPollFrom
    ? new Date(state.lastPollFrom.getTime() - POLL_OVERLAP_MS)
    : new Date(startedAt.getTime() - FIRST_POLL_LOOKBACK_MS);

  const total: UpsertResult = { saved: 0, skipped: 0 };
  const add = (r: UpsertResult) => {
    total.skipped += r.skipped;
    total.lastSkipReason = r.lastSkipReason ?? total.lastSkipReason;
    return r.saved;
  };

  let patients = 0;
  let cursor: string | null = null;
  for (let i = 0; i < MAX_POLL_PAGES; i++) {
    const page = await client.listPatients({ pageSize: PAGE_SIZE, cursor, updatedSince: since });
    patients += add(await upsertPatients(page.data));
    const last: string | null = page.data.at(-1)?.id ?? null;
    if (!page.pageInfo?.hasMore || !last || last === cursor) break;
    cursor = last;
  }

  let bookings = 0;
  for (let p = 1; p <= MAX_POLL_PAGES; p++) {
    const page = await client.listBookings({ page: p, pageSize: PAGE_SIZE, updatedSince: since });
    bookings += add(await upsertBookings(page.data));
    if (!page.pageInfo?.hasMore || page.data.length < PAGE_SIZE) break;
  }

  await recordSuccess({ lastPollFrom: startedAt, lastPollAt: new Date() }, total);
  return { patients, bookings, skipped: total.skipped, since, lastSkipReason: total.lastSkipReason };
}

// Patient IDs Semble returned nothing for (deleted or merged patients), so they are not asked for again until the worker restarts.
const notInSemble = new Set<string>();

/**
 * Fetches, by Semble Patient ID, patients that bookings refer to but the CRM
 * does not have yet (for example a patient created and booked between two
 * checks), so every booking is linked to its patient. Read-only, a few per
 * round; only once the full patient import has finished.
 */
export async function fetchMissingPatients(client: SembleClient, limit = 25): Promise<{ found: number; notFound: number; waiting: number }> {
  const state = await getSyncState();
  if (state.patientsStatus !== "completed") return { found: 0, notFound: 0, waiting: 0 };
  const { rows } = await getDb().execute(sql`
    select distinct b.patient_semble_id as id
    from semble_bookings b
    where b.patient_semble_id is not null
      -- Recently made or changed bookings only: older ones point at patients since deleted or merged in Semble.
      and coalesce(b.semble_updated_at, b.semble_created_at) >= now() - interval '30 days'
      and not exists (select 1 from semble_patients p where p.semble_id = b.patient_semble_id)
    limit 1000`);
  const missing = (rows as { id: string }[]).map((r) => r.id).filter((id) => !notInSemble.has(id));
  let found = 0;
  let notFound = 0;
  for (const id of missing.slice(0, limit)) {
    // Semble Patient IDs are 24 hexadecimal characters; anything else cannot be looked up.
    if (!/^[0-9a-f]{24}$/i.test(id)) {
      notInSemble.add(id);
      notFound++;
      continue;
    }
    try {
      const p = await client.getPatient(id);
      if (p && (await upsertPatients([p])).saved > 0) found++;
      else {
        notInSemble.add(id);
        notFound++;
      }
    } catch (err) {
      // "Not found" style answers: remember and move on. Connection or permission problems stop the round.
      if (err instanceof SembleError && err.kind === "bad_response") {
        notInSemble.add(id);
        notFound++;
      } else throw err;
    }
  }
  return { found, notFound, waiting: Math.max(0, missing.length - found - notFound) };
}

/** Connection test for Settings: reads one patient and one booking (read-only). */
export async function testConnection(client: SembleClient): Promise<{ patientsVisible: boolean; bookingsVisible: boolean }> {
  const [patients, bookings] = await Promise.all([
    client.listPatients({ pageSize: 1 }),
    client.listBookings({ page: 1, pageSize: 1, dateRange: { start: new Date(Date.now() - 365 * 86400_000), end: new Date(Date.now() + 365 * 86400_000) } }),
  ]);
  await updateSyncState({ lastConnectionOkAt: new Date() });
  return { patientsVisible: patients.data.length > 0, bookingsVisible: bookings.data.length > 0 };
}
