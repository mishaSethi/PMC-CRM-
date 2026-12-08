"use server";

import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import { auditLogs, sessions, userAvatars, userCredentials, userPreferences, users } from "@/db/schema";
import { AVATAR_MAX_BYTES, detectImageType } from "@/lib/auth/avatar";
import { can, getCurrentUser, type CurrentUser } from "@/lib/auth/dal";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { passwordContainsPersonalInfo, passwordSchema } from "@/lib/auth/password-rules";
import { getRequestMeta, revokeOtherSessions } from "@/lib/auth/session";
import { LOCKOUT_MINUTES, MAX_FAILED_LOGINS } from "@/lib/auth/tokens";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { notificationTypesFor, resolveNotificationPrefs } from "@/modules/preferences/notifications";

const NOT_SIGNED_IN: FormState = { error: "Your session has ended. Sign in again." };

/** Every action re-checks the session itself; the proxy is not trusted. */
async function actor(): Promise<CurrentUser | null> {
  return getCurrentUser();
}

/* ---------- profile ---------- */

const profileSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(100, "Use at most 100 characters"),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")).optional(),
});

export async function updateProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await actor();
  if (!user) return NOT_SIGNED_IN;

  // Email is the login name, so only user administrators may change it.
  const mayEditEmail = can(user, "users.manage");
  const parsed = profileSchema.safeParse({
    name: formData.get("name"),
    email: mayEditEmail ? (formData.get("email") ?? undefined) : undefined,
  });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };

  const next = { name: parsed.data.name, email: parsed.data.email ?? user.email };
  if (next.name === user.name && next.email === user.email) return { ok: true, message: "No changes to save." };

  const db = getDb();
  if (next.email !== user.email) {
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(sql`lower(${users.email})`, next.email), ne(users.id, user.id)))
      .limit(1);
    if (taken) return { error: "Please correct the highlighted fields.", fieldErrors: { email: "Another account already uses this email" } };
  }

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    await tx.update(users).set(next).where(eq(users.id, user.id));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "user.profile_updated",
      entityType: "user",
      entityId: user.id,
      before: { name: user.name, email: user.email },
      after: next,
      ...meta,
    });
  });
  refresh();
  return { ok: true, message: "Profile saved." };
}

export async function uploadAvatarAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await actor();
  if (!user) return NOT_SIGNED_IN;

  const file = formData.get("avatar");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an image to upload." };
  if (file.size > AVATAR_MAX_BYTES) return { error: "The image is too large (512 KB maximum after resizing)." };

  const data = Buffer.from(await file.arrayBuffer());
  const contentType = detectImageType(data);
  if (!contentType) return { error: "Use a PNG, JPEG or WebP image." };

  const meta = await getRequestMeta();
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx
      .insert(userAvatars)
      .values({ userId: user.id, contentType, data, updatedAt: sql`now()` })
      .onConflictDoUpdate({ target: userAvatars.userId, set: { contentType, data, updatedAt: sql`now()` } });
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "user.avatar_updated",
      entityType: "user",
      entityId: user.id,
      metadata: { contentType, bytes: data.length },
      ...meta,
    });
  });
  refresh();
  return { ok: true, message: "Profile picture updated." };
}

export async function removeAvatarAction(): Promise<FormState> {
  const user = await actor();
  if (!user) return NOT_SIGNED_IN;
  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    const removed = await tx.delete(userAvatars).where(eq(userAvatars.userId, user.id)).returning({ id: userAvatars.userId });
    if (removed.length > 0) {
      await writeAudit(tx, { actorType: "user", actorUserId: user.id, action: "user.avatar_removed", entityType: "user", entityId: user.id, ...meta });
    }
  });
  refresh();
  return { ok: true, message: "Profile picture removed." };
}

/* ---------- password ---------- */

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password").max(256),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ["newPassword"], message: "Choose a password different from your current one" });

export async function changePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await actor();
  if (!user) return NOT_SIGNED_IN;

  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const { currentPassword, newPassword } = parsed.data;

  if (passwordContainsPersonalInfo(newPassword, user.email, user.name)) {
    return { error: "Please correct the highlighted fields.", fieldErrors: { newPassword: "Do not include your name or email in the password" } };
  }

  const db = getDb();
  const meta = await getRequestMeta();

  // Someone holding a stolen session must not be able to guess the current password here.
  const [{ failures }] = await db
    .select({ failures: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.actorUserId, user.id),
        eq(auditLogs.action, "user.password_change_failed"),
        gt(auditLogs.occurredAt, sql`now() - make_interval(mins => ${LOCKOUT_MINUTES})`),
      ),
    );
  if (failures >= MAX_FAILED_LOGINS) {
    return { error: `Too many wrong current passwords. Try again in ${LOCKOUT_MINUTES} minutes.` };
  }

  const [cred] = await db.select({ hash: userCredentials.passwordHash }).from(userCredentials).where(eq(userCredentials.userId, user.id));
  if (!cred || !(await verifyPassword(currentPassword, cred.hash))) {
    await writeAudit(db, { actorType: "user", actorUserId: user.id, action: "user.password_change_failed", entityType: "user", entityId: user.id, ...meta });
    return { error: "Please correct the highlighted fields.", fieldErrors: { currentPassword: "Your current password is not correct" } };
  }

  const passwordHash = await hashPassword(newPassword);
  const signedOut = await db.transaction(async (tx) => {
    await tx
      .update(userCredentials)
      .set({ passwordHash, passwordChangedAt: sql`now()`, failedAttempts: 0, lockedUntil: null })
      .where(eq(userCredentials.userId, user.id));
    // Anyone who knew the old password is signed out everywhere else.
    const count = await revokeOtherSessions(tx, user.id, user.sessionId);
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "user.password_changed",
      entityType: "user",
      entityId: user.id,
      metadata: { otherSessionsRevoked: count },
      ...meta,
    });
    return count;
  });

  return {
    ok: true,
    message:
      signedOut > 0
        ? `Password changed. You were signed out on ${signedOut} other ${signedOut === 1 ? "device" : "devices"}.`
        : "Password changed.",
  };
}

/* ---------- sessions ---------- */

export async function revokeSessionAction(formData: FormData): Promise<void> {
  const user = await actor();
  if (!user) return;
  const sessionId = z.uuid().safeParse(formData.get("sessionId"));
  if (!sessionId.success || sessionId.data === user.sessionId) return;

  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    const rows = await tx
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      // Only the user's own sessions can be ended here.
      .where(and(eq(sessions.id, sessionId.data), eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    if (rows.length > 0) {
      await writeAudit(tx, { actorType: "user", actorUserId: user.id, action: "auth.session_revoked", entityType: "session", entityId: sessionId.data, ...meta });
    }
  });
  refresh();
}

export async function revokeOtherSessionsAction(): Promise<void> {
  const user = await actor();
  if (!user) return;
  const meta = await getRequestMeta();
  await getDb().transaction(async (tx) => {
    const count = await revokeOtherSessions(tx, user.id, user.sessionId);
    if (count > 0) {
      await writeAudit(tx, {
        actorType: "user",
        actorUserId: user.id,
        action: "auth.other_sessions_revoked",
        entityType: "user",
        entityId: user.id,
        metadata: { count },
        ...meta,
      });
    }
  });
  refresh();
}

/* ---------- notifications ---------- */

export async function saveNotificationPrefsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await actor();
  if (!user) return NOT_SIGNED_IN;

  const db = getDb();
  const [row] = await db.select({ value: userPreferences.notifications }).from(userPreferences).where(eq(userPreferences.userId, user.id));
  const before = resolveNotificationPrefs(row?.value);
  const after = { ...before };
  // Only the choices this user is offered can be changed.
  for (const t of notificationTypesFor(user.permissions)) after[t.key] = formData.get(t.key) === "on";

  await db.transaction(async (tx) => {
    await tx
      .insert(userPreferences)
      .values({ userId: user.id, notifications: after })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { notifications: after, updatedAt: sql`now()` } });
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "user.notification_prefs_updated",
      entityType: "user",
      entityId: user.id,
      before,
      after,
      ...(await getRequestMeta()),
    });
  });
  return { ok: true, message: "Notification preferences saved." };
}
