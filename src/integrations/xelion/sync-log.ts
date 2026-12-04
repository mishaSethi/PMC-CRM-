import { lt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { xelionSyncLog } from "@/db/schema";

/**
 * Writes the Xelion sync log (Settings → Xelion sync log). Logging must never
 * break a sync, so failures to write a log line are only printed.
 * Never pass tokens, passwords or other secrets in `detail`.
 */

export type SyncLogKind = "poll" | "history" | "connection_test" | "login" | "renew" | "error" | "worker";

export type SyncLogEntry = {
  kind: SyncLogKind;
  ok?: boolean;
  startedAt: Date;
  finishedAt?: Date;
  windowFrom?: Date | null;
  pages?: number;
  received?: number;
  inserted?: number;
  updated?: number;
  skipped?: number;
  ignored?: number;
  oldestCallAt?: Date | null;
  newestCallAt?: Date | null;
  detail?: string | null;
};

export const LOG_RETENTION_DAYS = 90;

export async function writeSyncLog(e: SyncLogEntry): Promise<void> {
  const finishedAt = e.finishedAt ?? new Date();
  try {
    await getDb()
      .insert(xelionSyncLog)
      .values({
        ...e,
        ok: e.ok ?? true,
        finishedAt,
        durationMs: Math.max(0, finishedAt.getTime() - e.startedAt.getTime()),
        detail: e.detail ? e.detail.slice(0, 2000) : null,
      });
  } catch (err) {
    console.error("[xelion] could not write sync log:", err instanceof Error ? err.message : err);
  }
}

/** Removes log lines older than the retention period. Returns how many were removed. */
export async function pruneSyncLog(): Promise<number> {
  const cutoff = new Date(Date.now() - LOG_RETENTION_DAYS * 86_400_000);
  const rows = await getDb().delete(xelionSyncLog).where(lt(xelionSyncLog.startedAt, cutoff)).returning({ id: xelionSyncLog.id });
  return rows.length;
}
