import "server-only";

import { connection } from "next/server";
import { safeEqual } from "@/lib/auth/tokens";
import { getEnv } from "@/lib/env";
import { API_TIME_ZONE, parseQuery, type ApiQuery } from "./contract";

/**
 * Request handling shared by the five /api/analytics/* endpoints: Bearer token,
 * rate limit, parameters, the { success, data, message } envelope and errors.
 * The endpoints only read; nothing here writes to the database.
 */

/** Requests allowed per caller (IP address) per minute. */
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

type Meta = Record<string, unknown>;

export function apiError(status: number, message: string, extraHeaders?: Record<string, string>): Response {
  return Response.json({ success: false, data: [], message }, { status, headers: { ...HEADERS, ...extraHeaders } });
}

function apiOk(data: unknown, meta: Meta, empty: boolean, message?: string): Response {
  return Response.json(
    { success: true, data, message: message ?? (empty ? "No data for this period" : "Data fetched successfully"), meta },
    { headers: HEADERS },
  );
}

function callerKey(request: Request): string {
  const header = getEnv().CLIENT_IP_HEADER;
  const ip = header ? request.headers.get(header)?.trim() : undefined;
  return ip || "default";
}

/** Sliding one-minute window per caller. Returns seconds to wait, or 0 when allowed. */
function rateLimited(key: string, now = Date.now()): number {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    hits.set(key, recent);
    return Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - recent[0]!)) / 1000));
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(k);
  return 0;
}

/** Checks the Bearer token in constant time. */
function authorised(request: Request, token: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? safeEqual(match[1]!.trim(), token) : false;
}

export type EndpointResult = { data: unknown; meta?: Meta; empty: boolean; message?: string };

/**
 * Wraps one endpoint: switched off without PMC_CRM_API_TOKEN (503), token (401),
 * rate limit (429), parameters (400), then the query; unexpected errors give a
 * plain 500 with the details only in the server log.
 */
export function analyticsEndpoint(name: string, run: (query: ApiQuery, params: URLSearchParams) => Promise<EndpointResult | Response>) {
  return async function GET(request: Request): Promise<Response> {
    await connection(); // always at request time, never at build time
    let token: string | undefined;
    try {
      token = getEnv().PMC_CRM_API_TOKEN;
    } catch (err) {
      console.error(`[analytics-api] ${name}: environment error`, err);
      return apiError(500, "Server error");
    }
    if (!token) return apiError(503, "API not enabled");
    // Counted before the token check, so wrong tokens cannot be tried at speed.
    const wait = rateLimited(callerKey(request));
    if (wait > 0) return apiError(429, `Too many requests, try again in ${wait} seconds`, { "Retry-After": String(wait) });

    if (!authorised(request, token)) return apiError(401, "Missing or invalid API token", { "WWW-Authenticate": 'Bearer realm="pmc-crm-analytics"' });

    const params = new URL(request.url).searchParams;
    const parsed = parseQuery(params);
    if (!parsed.ok) return apiError(400, parsed.message);

    try {
      const result = await run(parsed.query, params);
      if (result instanceof Response) return result;
      const meta = { from: parsed.query.from, to: parsed.query.to, clinic: parsed.query.clinic ?? "All", timeZone: API_TIME_ZONE, generatedAt: new Date().toISOString(), ...result.meta };
      return apiOk(result.data, meta, result.empty, result.message);
    } catch (err) {
      console.error(`[analytics-api] ${name} failed`, err);
      return apiError(500, "Server error");
    }
  };
}

/** Answer for any method other than GET. */
export function methodNotAllowed(): Response {
  return apiError(405, "Method not allowed", { Allow: "GET" });
}
