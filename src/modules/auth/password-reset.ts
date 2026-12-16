import "server-only";

import { and, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db/client";
import { auditLogs, passwordResetTokens, userCredentials, users } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { escapeHtml, sendMail } from "@/lib/mail";
import { generateSessionToken, hashSessionToken } from "@/lib/auth/tokens";
import { writeAudit } from "@/modules/audit/service";
import type { RequestMeta } from "@/lib/auth/session";

/**
 * "Forgot password": a one-time link sent to the account's email address.
 *
 * - The token is 32 random bytes; only its SHA-256 hash is stored.
 * - It works once, for RESET_TOKEN_MINUTES, and only for an active account.
 * - A new request replaces the user's earlier unused links.
 * - The request page answers the same whether or not the email has an
 *   account, and the work is done after the response, so neither the message
 *   nor the response time reveals who has an account.
 */

export const RESET_TOKEN_MINUTES = 30;
/** Reset requests from one network address (any emails) per 15 minutes. */
export const MAX_RESET_REQUESTS_PER_IP = 5;
/** Reset emails to one account per hour. */
export const MAX_RESET_EMAILS_PER_ACCOUNT = 3;

/** base64url of 32 bytes, as made by generateSessionToken(). */
export const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const REQUESTED = "auth.password_reset_requested";

/** True when this address has asked for too many reset links recently. */
export async function tooManyResetRequests(ipAddress: string | undefined): Promise<boolean> {
  if (!ipAddress) return false;
  const [{ n }] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, REQUESTED), eq(auditLogs.ipAddress, ipAddress), gt(auditLogs.occurredAt, sql`now() - interval '15 minutes'`)));
  return n >= MAX_RESET_REQUESTS_PER_IP;
}

/**
 * Creates a link for the account with this email and sends it, if there is an
 * active account with a password. Never tells the caller whether there was one.
 * Runs after the response has been sent.
 */
export async function sendResetLink(email: string, meta: RequestMeta): Promise<void> {
  const db = getDb();
  const [account] = await db
    .select({ id: users.id, name: users.name, email: users.email, isActive: users.isActive, hasPassword: userCredentials.userId })
    .from(users)
    .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(eq(sql`lower(${users.email})`, email))
    .limit(1);

  const audit = (outcome: string, userId?: string) =>
    writeAudit(db, { actorType: "system", action: REQUESTED, entityType: userId ? "user" : undefined, entityId: userId, metadata: { outcome }, ...meta });

  if (!account) return audit("unknown_account");
  if (!account.isActive || !account.hasPassword) return audit("inactive", account.id);

  const [{ recent }] = await db
    .select({ recent: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, REQUESTED),
        eq(auditLogs.entityId, account.id),
        sql`${auditLogs.metadata}->>'outcome' = 'sent'`,
        gt(auditLogs.occurredAt, sql`now() - interval '1 hour'`),
      ),
    );
  if (recent >= MAX_RESET_EMAILS_PER_ACCOUNT) return audit("rate_limited", account.id);

  const token = generateSessionToken();
  await db.transaction(async (tx) => {
    // Earlier unused links stop working; old rows are tidied away.
    await tx.delete(passwordResetTokens).where(and(eq(passwordResetTokens.userId, account.id), isNull(passwordResetTokens.usedAt)));
    await tx.delete(passwordResetTokens).where(lt(passwordResetTokens.expiresAt, sql`now() - interval '7 days'`));
    await tx.insert(passwordResetTokens).values({
      userId: account.id,
      tokenHash: hashSessionToken(token),
      expiresAt: sql`now() + make_interval(mins => ${RESET_TOKEN_MINUTES})`,
      requestedIp: meta.ipAddress ?? null,
    });
  });

  const link = new URL("/reset-password", getEnv().APP_URL);
  link.searchParams.set("token", token);
  try {
    await sendMail(resetEmail(account.name, account.email, link.toString()));
    await audit("sent", account.id);
  } catch (err) {
    // The link cannot reach them: remove it, and record why (without the address).
    await db.delete(passwordResetTokens).where(eq(passwordResetTokens.tokenHash, hashSessionToken(token)));
    await audit("email_failed", account.id);
    console.error("[password-reset] could not send the reset email:", err instanceof Error ? err.message.split("\n")[0] : String(err));
  }
}

export type ResetTarget = { tokenId: string; userId: string; name: string; email: string; passwordHash: string };

/** The account a reset link belongs to, if the link is unused, unexpired and the account active. */
export async function findResetTarget(db: Pick<Database, "select">, token: unknown): Promise<ResetTarget | null> {
  if (typeof token !== "string" || !RESET_TOKEN_PATTERN.test(token)) return null;
  const [row] = await db
    .select({
      tokenId: passwordResetTokens.id,
      userId: users.id,
      name: users.name,
      email: users.email,
      passwordHash: userCredentials.passwordHash,
    })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .innerJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(
      and(
        eq(passwordResetTokens.tokenHash, hashSessionToken(token)),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, sql`now()`),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Marks the link used, in the same transaction as the password change. Only
 * one of two simultaneous submissions can win (the row is locked and re-checked).
 */
export async function claimResetToken(tx: Pick<Database, "update">, tokenId: string): Promise<boolean> {
  const rows = await tx
    .update(passwordResetTokens)
    .set({ usedAt: sql`now()` })
    .where(and(eq(passwordResetTokens.id, tokenId), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, sql`now()`)))
    .returning({ id: passwordResetTokens.id });
  return rows.length === 1;
}

/** Other links of this user stop working once the password has been reset. */
export async function dropOtherResetTokens(tx: Pick<Database, "delete">, userId: string, keepId: string) {
  await tx.delete(passwordResetTokens).where(and(eq(passwordResetTokens.userId, userId), ne(passwordResetTokens.id, keepId)));
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
<div style="max-width:520px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px">
<p style="margin:0 0 4px;font-size:13px;color:#64748b">Private Medical Clinic · CRM</p>
<h1 style="margin:0 0 20px;font-size:20px">${escapeHtml(title)}</h1>${bodyHtml}
<p style="margin:28px 0 0;font-size:12px;color:#94a3b8">This email was sent automatically. Please do not reply.</p></div></body></html>`;
}

export function resetEmail(name: string, to: string, link: string) {
  const first = name.split(/\s+/)[0] || name;
  const text = [
    `Hello ${first},`,
    "",
    "Someone asked to reset the password of your PMC CRM account. To choose a new password, open this link:",
    "",
    link,
    "",
    `The link works once and expires in ${RESET_TOKEN_MINUTES} minutes.`,
    "",
    "If you did not ask for this, ignore this email: your password stays the same. Tell a CRM administrator if it keeps happening.",
  ].join("\n");
  const html = layout(
    "Reset your password",
    `<p style="margin:0 0 16px;font-size:14px;line-height:1.6">Hello ${escapeHtml(first)},</p>
<p style="margin:0 0 20px;font-size:14px;line-height:1.6">Someone asked to reset the password of your PMC CRM account. To choose a new password, press the button below.</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2d5de0;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Choose a new password</a></p>
<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#475569">The link works once and expires in ${RESET_TOKEN_MINUTES} minutes. If the button does not work, copy this address into your browser:<br><span style="word-break:break-all;color:#2d5de0">${escapeHtml(link)}</span></p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#475569">If you did not ask for this, ignore this email: your password stays the same. Tell a CRM administrator if it keeps happening.</p>`,
  );
  return { to, subject: "Reset your PMC CRM password", text, html };
}

export function passwordChangedEmail(name: string, to: string) {
  const first = name.split(/\s+/)[0] || name;
  const loginUrl = new URL("/login", getEnv().APP_URL).toString();
  const text = [
    `Hello ${first},`,
    "",
    "The password of your PMC CRM account has just been changed with a reset link, and you were signed out on every device.",
    "",
    `Sign in: ${loginUrl}`,
    "",
    "If this was not you, tell a CRM administrator straight away.",
  ].join("\n");
  const html = layout(
    "Your password was changed",
    `<p style="margin:0 0 16px;font-size:14px;line-height:1.6">Hello ${escapeHtml(first)},</p>
<p style="margin:0 0 16px;font-size:14px;line-height:1.6">The password of your PMC CRM account has just been changed with a reset link, and you were signed out on every device.</p>
<p style="margin:0 0 16px;font-size:14px;line-height:1.6"><a href="${escapeHtml(loginUrl)}" style="color:#2d5de0;font-weight:600">Sign in</a></p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#475569">If this was not you, tell a CRM administrator straight away.</p>`,
  );
  return { to, subject: "Your PMC CRM password was changed", text, html };
}
