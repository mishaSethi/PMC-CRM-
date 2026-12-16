import "server-only";

import { and, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { getDb, type Database } from "@/db/client";
import { sessions } from "@/db/schema";
import { getEnv } from "@/lib/env";
import {
  SESSION_COOKIE,
  SESSION_IDLE_TIMEOUT_SECONDS,
  SESSION_MAX_AGE_SECONDS,
  generateSessionToken,
  hashSessionToken,
} from "./tokens";

export type RequestMeta = { ipAddress?: string; userAgent?: string };

/** Client IP and browser, recorded on sessions and audit entries. */
export async function getRequestMeta(): Promise<RequestMeta> {
  const h = await headers();
  // Behind a hosting platform that sets its own client-IP header (DigitalOcean:
  // do-connecting-ip) that header is the trustworthy one.
  const platformHeader = getEnv().CLIENT_IP_HEADER;
  const platformIp = platformHeader ? h.get(platformHeader)?.trim() : undefined;
  if (platformIp) {
    return { ipAddress: platformIp.slice(0, 64), userAgent: h.get("user-agent")?.slice(0, 300) ?? undefined };
  }
  // The LAST entry is the one added by our own reverse proxy (it appends the
  // address it saw). Earlier entries come from the client and can be forged.
  const forwarded = h.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  const ip = forwarded || h.get("x-real-ip") || undefined;
  return {
    ipAddress: ip?.slice(0, 64),
    userAgent: h.get("user-agent")?.slice(0, 300) ?? undefined,
  };
}

/** Condition for a session that can still be used. */
export function activeSessionWhere() {
  return and(
    isNull(sessions.revokedAt),
    gt(sessions.expiresAt, sql`now()`),
    gt(sessions.lastSeenAt, sql`now() - make_interval(secs => ${SESSION_IDLE_TIMEOUT_SECONDS})`),
  );
}

/** Reads the raw token from the cookie, or null. */
export async function readSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

/**
 * Creates a session and sets the cookie. Only call from a Server Action or
 * Route Handler (cookies cannot be set while a page is rendering).
 */
export async function startSession(
  db: Pick<Database, "insert">,
  userId: string,
  meta: RequestMeta,
): Promise<string> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashSessionToken(token),
      expiresAt,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    })
    .returning({ id: sessions.id });

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: getEnv().APP_URL.startsWith("https://"),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return row.id;
}

/** Ends the current browser's session: revoked in the database and cookie removed. */
export async function endCurrentSession(): Promise<{ sessionId: string; userId: string } | null> {
  const token = await readSessionToken();
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  if (!token) return null;
  const [row] = await getDb()
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), isNull(sessions.revokedAt)))
    .returning({ sessionId: sessions.id, userId: sessions.userId });
  return row ?? null;
}

/** Revokes every active session of a user except `keepSessionId`. Returns how many were revoked. */
export async function revokeOtherSessions(
  db: Pick<Database, "update">,
  userId: string,
  keepSessionId: string,
): Promise<number> {
  const rows = await db
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length;
}

/** Housekeeping: removes sessions that ended more than 30 days ago. */
export async function purgeOldSessions(): Promise<void> {
  await getDb()
    .delete(sessions)
    .where(lt(sessions.expiresAt, sql`now() - interval '30 days'`));
}
