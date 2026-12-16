import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Name of the session cookie. Also used by src/proxy.ts. */
export const SESSION_COOKIE = "pmc_session";

/** Absolute session lifetime: users sign in again after this, however active. */
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
/** Idle timeout: a session unused for this long stops working. */
export const SESSION_IDLE_TIMEOUT_SECONDS = 2 * 60 * 60;
/** last_seen_at is only written when older than this, to avoid a write on every request. */
export const SESSION_TOUCH_INTERVAL_SECONDS = 5 * 60;

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
/** Failed logins from one address (any accounts, known or not) before that address must wait. */
export const MAX_FAILED_LOGINS_PER_IP = 20;
export const IP_THROTTLE_MINUTES = 15;

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time string comparison (for the setup token). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Only allow redirects to paths inside this app after login, never to another
 * site (blocks "//evil.example" and "/\evil.example" tricks).
 */
export function safeRedirectPath(value: unknown, fallback = "/dashboard"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f]/.test(value)) return fallback;
  if (["/login", "/setup", "/forgot-password", "/reset-password"].some((p) => value.startsWith(p))) return fallback;
  return value;
}

export function isLocalhostUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}
