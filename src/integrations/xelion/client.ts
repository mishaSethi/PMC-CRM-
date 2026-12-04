import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { xelionSessions, xelionSyncState } from "@/db/schema";
import { assertProcessorApproved } from "@/integrations/processor-gate";
import { getEnv } from "@/lib/env";
import { formatXelionTime, parseXelionTime } from "./mapper";
import { writeSyncLog } from "./sync-log";
import { decryptToken, encryptToken } from "./session-crypto";
import type { XelionCommunication, XelionErrorBody, XelionListResponse, XelionLoginResponse } from "./types";

/**
 * Read-only Xelion API client.
 *
 * The CRM only READS from Xelion: it lists communications and streams call
 * audio. The only POST requests are the session ones Xelion requires to read
 * at all (/me/login, /me/renew). Nothing in Xelion is changed.
 *
 * Authentication, in order of preference:
 *   1. XELION_USERNAME + XELION_PASSWORD (+ XELION_APP_KEY if the provider
 *      requires one): the client logs in, keeps the session encrypted in
 *      xelion_sessions, and renews it before it expires.
 *   2. XELION_SESSION_TOKEN: an existing session token, used as-is until
 *      Xelion expires it.
 */

export type XelionErrorKind = "config" | "auth" | "not_found" | "rate_limited" | "server" | "network" | "bad_response";

export class XelionError extends Error {
  constructor(
    public readonly kind: XelionErrorKind,
    message: string,
    public readonly status?: number,
    public readonly errorCode?: string,
  ) {
    super(message);
    this.name = "XelionError";
  }
}

export type XelionAuthMode = "password" | "session_token" | "none";

export function xelionAuthMode(): XelionAuthMode {
  const env = getEnv();
  if (env.XELION_USERNAME && env.XELION_PASSWORD) return "password";
  if (env.XELION_SESSION_TOKEN) return "session_token";
  return "none";
}

/** After Xelion rejects the username/password, password logins pause this long (avoids locking the account). */
const LOGIN_BLOCK_MS = 6 * 3600_000;
/** Renew a session this long before Xelion's expiry time. */
const RENEW_MARGIN_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const AUDIO_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [1_000, 4_000, 10_000];

type Session = { token: string; source: "password" | "session_token"; validUntil: Date | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function errorFrom(res: Response, what: string): Promise<XelionError> {
  let body: XelionErrorBody = {};
  try {
    body = (await res.json()) as XelionErrorBody;
  } catch {
    /* not JSON */
  }
  const code = body.errorCode !== undefined ? String(body.errorCode) : undefined;
  const detail = body.message ? `: ${body.message}` : "";
  const kind: XelionErrorKind =
    res.status === 401 || res.status === 403
      ? "auth"
      : res.status === 404
        ? "not_found"
        : res.status === 429
          ? "rate_limited"
          : res.status >= 500
            ? "server"
            : "bad_response";
  return new XelionError(kind, `${what} failed (HTTP ${res.status}${code ? `, Xelion code ${code}` : ""})${detail}`, res.status, code);
}

export async function ensureSyncStateRow(): Promise<void> {
  await getDb().insert(xelionSyncState).values({ id: "default" }).onConflictDoNothing();
}

export class XelionClient {
  private session: Session | null = null;
  private readonly userSpace: string;

  /** role distinguishes the worker's Xelion session from the web app's, so they never collide. */
  constructor(private readonly role: "worker" | "web") {
    this.userSpace = `${getEnv().XELION_USER_SPACE}-${role}`;
  }

  private baseUrl(): string {
    const url = getEnv().XELION_BASE_URL;
    if (!url) throw new XelionError("config", "XELION_BASE_URL is not set in the server configuration.");
    return url;
  }

  // ---------------------------------------------------------------- sessions

  private async getSession(opts: { force?: boolean } = {}): Promise<Session> {
    if (this.session && !this.expiresSoon(this.session)) return this.session;

    const env = getEnv();
    const mode = xelionAuthMode();
    if (mode === "none") {
      throw new XelionError("config", "No Xelion credentials: set XELION_USERNAME and XELION_PASSWORD (or XELION_SESSION_TOKEN).");
    }

    if (mode === "password") {
      try {
        this.session = await this.passwordSession(opts.force === true);
        return this.session;
      } catch (err) {
        // Fall back to the configured session token, if there is one.
        if (!(err instanceof XelionError && err.kind === "auth") || !env.XELION_SESSION_TOKEN) throw err;
      }
    }

    this.session = { token: env.XELION_SESSION_TOKEN!, source: "session_token", validUntil: null };
    await writeSyncLog({ kind: "login", startedAt: new Date(), detail: `${this.role} is using the session token from the server configuration (XELION_SESSION_TOKEN)` });
    return this.session;
  }

  private expiresSoon(s: Session): boolean {
    return s.validUntil !== null && s.validUntil.getTime() - Date.now() < RENEW_MARGIN_MS;
  }

  private async passwordSession(force: boolean): Promise<Session> {
    const env = getEnv();
    const secret = env.XELION_PASSWORD!;
    const db = getDb();

    // 1. A stored session from an earlier run.
    const [stored] = await db.select().from(xelionSessions).where(eq(xelionSessions.userSpace, this.userSpace));
    if (stored) {
      const token = decryptToken(stored.tokenEncrypted, secret);
      const renewal = stored.renewalTokenEncrypted ? decryptToken(stored.renewalTokenEncrypted, secret) : null;
      const candidate: Session | null = token ? { token, source: "password", validUntil: stored.validUntil } : null;
      if (candidate && !this.expiresSoon(candidate)) return candidate;
      if (candidate && renewal) {
        const renewed = await this.renew(candidate.token, renewal).catch(() => null);
        if (renewed) return renewed;
      }
    }

    // 2. A fresh login, unless a recent rejection paused password logins.
    await ensureSyncStateRow();
    const [state] = await db
      .select({ blockedUntil: xelionSyncState.loginBlockedUntil, lastLoginError: xelionSyncState.lastLoginError })
      .from(xelionSyncState)
      .where(eq(xelionSyncState.id, "default"));
    if (!force && state?.blockedUntil && state.blockedUntil > new Date()) {
      throw new XelionError(
        "auth",
        `Password login paused until ${state.blockedUntil.toISOString()} after Xelion rejected it (${state.lastLoginError ?? "unknown reason"}). Fix the credentials, then use "Test connection".`,
      );
    }
    return this.login(this.userSpace);
  }

  private async login(userSpace: string, retriedSpace = false): Promise<Session> {
    const env = getEnv();
    const startedAt = new Date();
    const res = await this.fetchWithRetry("me/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userName: env.XELION_USERNAME,
        password: env.XELION_PASSWORD,
        userSpace,
        ...(env.XELION_APP_KEY ? { appKey: env.XELION_APP_KEY } : {}),
      }),
    });

    if (!res.ok) {
      const err = await errorFrom(res, "Xelion login");
      // 10005: already logged in with this user space (an older session we no longer hold). Use a new space once.
      if (err.errorCode === "10005" && !retriedSpace) {
        await writeSyncLog({ kind: "login", ok: false, startedAt, detail: `${this.role} sign-in: user space already in use, retrying with a new one` });
        return this.login(`${this.userSpace}-${Date.now().toString(36)}`, true);
      }
      await writeSyncLog({
        kind: "login",
        ok: false,
        startedAt,
        detail: `${this.role} sign-in with username/password failed: ${err.message}${err.kind === "auth" ? " – password sign-ins paused for 6 hours" : ""}`,
      });
      if (err.kind === "auth") {
        await getDb()
          .update(xelionSyncState)
          .set({ loginBlockedUntil: new Date(Date.now() + LOGIN_BLOCK_MS), lastLoginError: err.message })
          .where(eq(xelionSyncState.id, "default"));
      }
      throw err;
    }

    const body = (await res.json()) as XelionLoginResponse;
    if (!body.authentication) throw new XelionError("bad_response", "Xelion login returned no session token.");
    await writeSyncLog({ kind: "login", startedAt, detail: `${this.role} signed in with username/password${body.validUntil ? ` (session valid until ${body.validUntil} UTC)` : ""}` });
    await getDb()
      .update(xelionSyncState)
      .set({ loginBlockedUntil: null, lastLoginError: null })
      .where(eq(xelionSyncState.id, "default"));
    return this.saveSession(body);
  }

  private async renew(token: string, renewalToken: string): Promise<Session> {
    const startedAt = new Date();
    const res = await this.fetchWithRetry("me/renew", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `xelion ${token}` },
      body: JSON.stringify(renewalToken),
    });
    if (!res.ok) {
      const err = await errorFrom(res, "Xelion session renewal");
      await writeSyncLog({ kind: "renew", ok: false, startedAt, detail: `${this.role} session renewal failed: ${err.message}` });
      throw err;
    }
    const body = (await res.json()) as XelionLoginResponse;
    if (!body.authentication) throw new XelionError("bad_response", "Xelion renewal returned no session token.");
    await writeSyncLog({ kind: "renew", startedAt, detail: `${this.role} session renewed${body.validUntil ? ` (valid until ${body.validUntil} UTC)` : ""}` });
    return this.saveSession(body);
  }

  private async saveSession(body: XelionLoginResponse): Promise<Session> {
    const secret = getEnv().XELION_PASSWORD!;
    const validUntil = parseXelionTime(body.validUntil);
    const values = {
      tokenEncrypted: encryptToken(body.authentication, secret),
      renewalTokenEncrypted: body.renewalToken ? encryptToken(body.renewalToken, secret) : null,
      validUntil,
    };
    await getDb()
      .insert(xelionSessions)
      .values({ userSpace: this.userSpace, ...values })
      .onConflictDoUpdate({ target: xelionSessions.userSpace, set: { ...values, updatedAt: sql`now()` } });
    return { token: body.authentication, source: "password", validUntil };
  }

  private async dropSession(): Promise<void> {
    if (this.session?.source === "password") {
      await getDb().delete(xelionSessions).where(eq(xelionSessions.userSpace, this.userSpace));
    }
    this.session = null;
  }

  // ---------------------------------------------------------------- requests

  /** fetch with timeout and retries for rate limiting, server errors and network failures. */
  private async fetchWithRetry(path: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
    const url = this.baseUrl() + path;
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      let networkError: unknown = null;
      try {
        res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
      } catch (err) {
        networkError = err;
      }
      const retryable = networkError !== null || (res !== null && [429, 500, 502, 503, 504].includes(res.status));
      if (!retryable || attempt >= RETRY_DELAYS_MS.length) {
        if (res) return res;
        const reason = networkError instanceof Error ? networkError.message : String(networkError);
        throw new XelionError("network", `Could not reach Xelion: ${reason}`);
      }
      const retryAfter = Number(res?.headers.get("retry-after"));
      await res?.body?.cancel().catch(() => undefined);
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 60) * 1000 : RETRY_DELAYS_MS[attempt]);
    }
  }

  /** Authenticated GET. On 401 it gets a new session once and repeats the request. */
  private async get(path: string, opts: { accept?: string; headers?: Record<string, string>; timeoutMs?: number; force?: boolean } = {}): Promise<Response> {
    await assertProcessorApproved("xelion");
    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await this.getSession({ force: opts.force });
      const res = await this.fetchWithRetry(
        path,
        { method: "GET", headers: { Accept: opts.accept ?? "application/json", Authorization: `xelion ${session.token}`, ...opts.headers } },
        opts.timeoutMs,
      );
      if (res.status !== 401) return res;
      await res.body?.cancel().catch(() => undefined);
      if (session.source === "session_token") {
        throw new XelionError("auth", "Xelion rejected the session token (XELION_SESSION_TOKEN) – it has probably expired.", 401);
      }
      await this.dropSession();
    }
    throw new XelionError("auth", "Xelion rejected the CRM's session twice in a row.", 401);
  }

  // ---------------------------------------------------------------- API

  /**
   * GET /communications with full objects (include=all). Pages go from newest
   * to oldest; pass `before` (meta.paging.previousId) for the next, older page.
   */
  async listCommunications(params: {
    limit: number;
    before?: string;
    order?: "ascending" | "descending";
    lastModifiedFrom?: Date;
    force?: boolean;
  }): Promise<XelionListResponse<XelionCommunication>> {
    const q = new URLSearchParams({ include: "all", limit: String(params.limit) });
    if (params.before) q.set("before", params.before);
    if (params.order) q.set("order", params.order);
    if (params.lastModifiedFrom) q.set("last_modified_from", formatXelionTime(params.lastModifiedFrom));
    const res = await this.get(`communications?${q}`, { force: params.force });
    if (!res.ok) throw await errorFrom(res, "Reading Xelion call history");
    const body = (await res.json()) as XelionListResponse<XelionCommunication>;
    if (!Array.isArray(body?.data)) throw new XelionError("bad_response", "Xelion call history response had no data list.");
    return body;
  }

  /**
   * GET /communications/<oid>/audio. Returns Xelion's response so the caller
   * can stream it straight through – the audio is never written to disk or DB.
   * Throws XelionError("not_found") when Xelion has no recording for the call.
   */
  async fetchAudio(oid: string, range?: string | null): Promise<Response> {
    if (!/^\d+$/.test(oid)) throw new XelionError("not_found", "Invalid Xelion call id.");
    const res = await this.get(`communications/${oid}/audio`, {
      accept: "audio/*",
      headers: range ? { Range: range } : undefined,
      timeoutMs: AUDIO_TIMEOUT_MS,
    });
    if (!res.ok && res.status !== 206) throw await errorFrom(res, "Reading the call recording");
    return res;
  }
}
