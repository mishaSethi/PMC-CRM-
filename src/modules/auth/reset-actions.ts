"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { sessions, userCredentials } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { passwordContainsPersonalInfo, passwordSchema } from "@/lib/auth/password-rules";
import { getRequestMeta } from "@/lib/auth/session";
import { errorText } from "@/lib/error-text";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { mailConfigured, sendMail } from "@/lib/mail";
import { writeAudit } from "@/modules/audit/service";
import {
  claimResetToken,
  dropOtherResetTokens,
  findResetTarget,
  passwordChangedEmail,
  RESET_TOKEN_MINUTES,
  sendResetLink,
  tooManyResetRequests,
} from "./password-reset";

/** What the request page says every time, whether or not the email has an account. */
const SENT_MESSAGE = `If an account uses that email address, we have sent it a link to reset the password. The link expires in ${RESET_TOKEN_MINUTES} minutes. Check your junk folder if it has not arrived in a few minutes.`;

const requestSchema = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()) });

export async function requestPasswordResetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!mailConfigured()) return { error: "Password reset by email is not set up yet. Ask a CRM administrator to reset your password." };
  const parsed = requestSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: "Enter a valid email address.", fieldErrors: { email: "Enter a valid email address" } };

  const meta = await getRequestMeta();
  if (await tooManyResetRequests(meta.ipAddress)) {
    return { error: "Too many reset requests from this network. Try again in 15 minutes." };
  }

  // Looking up the account, creating the link and sending the email all happen
  // after the response, so the answer and its timing are the same for everyone.
  const email = parsed.data.email;
  after(async () => {
    try {
      await sendResetLink(email, meta);
    } catch (err) {
      console.error("[password-reset] request failed:", errorText(err));
    }
  });
  return { ok: true, message: SENT_MESSAGE };
}

const resetSchema = z
  .object({
    token: z.string(),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match" });

const LINK_INVALID = "This reset link has expired or has already been used. Ask for a new one.";

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const db = getDb();
  const target = await findResetTarget(db, formData.get("token"));
  if (!target) return { error: LINK_INVALID };

  const parsed = resetSchema.safeParse({
    token: formData.get("token"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { newPassword } = parsed.data;

  if (passwordContainsPersonalInfo(newPassword, target.email, target.name)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { newPassword: "Do not include your name or email in the password" } };
  }
  if (await verifyPassword(newPassword, target.passwordHash)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { newPassword: "Choose a password you have not used for this account" } };
  }

  const passwordHash = await hashPassword(newPassword);
  const meta = await getRequestMeta();
  const done = await db.transaction(async (tx) => {
    if (!(await claimResetToken(tx, target.tokenId))) return false;
    // New password; any lockout from wrong guesses is lifted.
    await tx
      .update(userCredentials)
      .set({ passwordHash, passwordChangedAt: sql`now()`, failedAttempts: 0, lockedUntil: null })
      .where(eq(userCredentials.userId, target.userId));
    // Whoever had the old password is signed out everywhere.
    const revoked = await tx
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(sessions.userId, target.userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    await dropOtherResetTokens(tx, target.userId, target.tokenId);
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: target.userId,
      action: "auth.password_reset",
      entityType: "user",
      entityId: target.userId,
      metadata: { sessionsRevoked: revoked.length },
      ...meta,
    });
    return true;
  });
  if (!done) return { error: LINK_INVALID };

  after(async () => {
    try {
      await sendMail(passwordChangedEmail(target.name, target.email));
    } catch (err) {
      console.error("[password-reset] could not send the password-changed notice:", errorText(err));
    }
  });
  redirect("/login?reset=done");
}
