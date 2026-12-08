"use server";

import { and, eq, gt, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { auditLogs, roles, userCredentials, userRoles, users } from "@/db/schema";
import { getDummyHash, hashPassword, verifyPassword } from "@/lib/auth/password";
import { passwordContainsPersonalInfo, passwordSchema } from "@/lib/auth/password-rules";
import { endCurrentSession, getRequestMeta, purgeOldSessions, startSession } from "@/lib/auth/session";
import { IP_THROTTLE_MINUTES, LOCKOUT_MINUTES, MAX_FAILED_LOGINS, MAX_FAILED_LOGINS_PER_IP, safeRedirectPath } from "@/lib/auth/tokens";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { getSetupAvailability } from "./setup";

const GENERIC_LOGIN_ERROR = "The email or password is incorrect.";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(256),
});

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: "Enter your email address and password." };
  const { email, password } = parsed.data;

  const db = getDb();
  const meta = await getRequestMeta();

  // Password guessing across many accounts from one address: after too many
  // failures, refuse before spending a password check (see audit log).
  if (meta.ipAddress) {
    const [{ failures }] = await db
      .select({ failures: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "auth.login_failed"),
          eq(auditLogs.ipAddress, meta.ipAddress),
          gt(auditLogs.occurredAt, sql`now() - make_interval(mins => ${IP_THROTTLE_MINUTES})`),
        ),
      );
    if (failures >= MAX_FAILED_LOGINS_PER_IP) {
      return { error: `Too many failed sign-in attempts from this network. Try again in ${IP_THROTTLE_MINUTES} minutes.` };
    }
  }

  const [account] = await db
    .select({
      id: users.id,
      isActive: users.isActive,
      passwordHash: userCredentials.passwordHash,
      lockedUntil: userCredentials.lockedUntil,
    })
    .from(users)
    .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(eq(sql`lower(${users.email})`, email))
    .limit(1);

  if (!account?.passwordHash) {
    // Spend the same time as a real check so response time does not reveal which emails exist.
    await verifyPassword(password, await getDummyHash());
    await writeAudit(db, { actorType: "system", action: "auth.login_failed", metadata: { reason: "unknown_account" }, ...meta });
    return { error: GENERIC_LOGIN_ERROR };
  }

  if (account.lockedUntil && account.lockedUntil > new Date()) {
    await writeAudit(db, {
      actorType: "system",
      action: "auth.login_failed",
      entityType: "user",
      entityId: account.id,
      metadata: { reason: "locked" },
      ...meta,
    });
    return { error: `Too many failed attempts. Try again in ${LOCKOUT_MINUTES} minutes or ask an administrator.` };
  }

  const valid = await verifyPassword(password, account.passwordHash);
  if (!valid || !account.isActive) {
    await db
      .update(userCredentials)
      .set({
        failedAttempts: sql`${userCredentials.failedAttempts} + 1`,
        lockedUntil: sql`case when ${userCredentials.failedAttempts} + 1 >= ${MAX_FAILED_LOGINS}
          then now() + make_interval(mins => ${LOCKOUT_MINUTES}) else null end`,
      })
      .where(eq(userCredentials.userId, account.id));
    await writeAudit(db, {
      actorType: "system",
      action: "auth.login_failed",
      entityType: "user",
      entityId: account.id,
      metadata: { reason: valid ? "inactive" : "bad_password" },
      ...meta,
    });
    return { error: GENERIC_LOGIN_ERROR };
  }

  await db.transaction(async (tx) => {
    await tx.update(userCredentials).set({ failedAttempts: 0, lockedUntil: null }).where(eq(userCredentials.userId, account.id));
    await tx.update(users).set({ lastLoginAt: sql`now()` }).where(eq(users.id, account.id));
    const sessionId = await startSession(tx, account.id, meta);
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: account.id,
      action: "auth.login",
      entityType: "session",
      entityId: sessionId,
      ...meta,
    });
  });
  await purgeOldSessions();

  redirect(safeRedirectPath(formData.get("next")));
}

export async function logoutAction(): Promise<void> {
  const ended = await endCurrentSession();
  if (ended) {
    await writeAudit(getDb(), {
      actorType: "user",
      actorUserId: ended.userId,
      action: "auth.logout",
      entityType: "session",
      entityId: ended.sessionId,
      ...(await getRequestMeta()),
    });
  }
  redirect("/login");
}

const setupSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your full name").max(100, "Use at most 100 characters"),
    email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
    password: passwordSchema,
    confirmPassword: z.string(),
    setupToken: z.string().optional(),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" })
  .refine((v) => !passwordContainsPersonalInfo(v.password, v.email, v.name), {
    path: ["password"],
    message: "Do not include your name or email in the password",
  });

/** Creates the very first account as Super Admin. Refused once any user exists. */
export async function setupAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const availability = await getSetupAvailability();
  if (availability.state === "done") redirect("/login");
  if (availability.state === "blocked") return { error: availability.reason };

  const parsed = setupSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    setupToken: formData.get("setupToken") ?? undefined,
  });
  if (!parsed.success) return { error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error.issues) };
  const input = parsed.data;

  if (availability.tokenRequired && !availability.checkToken(input.setupToken ?? "")) {
    return { error: "The setup code is not correct.", fieldErrors: { setupToken: "Check the SETUP_TOKEN value" } };
  }

  const passwordHash = await hashPassword(input.password);
  const meta = await getRequestMeta();
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    // Serialise concurrent setup attempts so only one first account can ever be created.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pmc_crm_first_admin_setup'))`);
    const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
    if (count > 0) return "already_done" as const;

    const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, "super_admin"));
    if (!role) return "no_roles" as const;

    const [user] = await tx
      .insert(users)
      .values({ email: input.email, name: input.name, lastLoginAt: sql`now()` })
      .returning({ id: users.id });
    await tx.insert(userCredentials).values({ userId: user.id, passwordHash });
    await tx.insert(userRoles).values({ userId: user.id, roleId: role.id });
    const sessionId = await startSession(tx, user.id, meta);

    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: "auth.first_admin_created",
      entityType: "user",
      entityId: user.id,
      after: { email: input.email, name: input.name, role: "super_admin" },
      ...meta,
    });
    await writeAudit(tx, { actorType: "user", actorUserId: user.id, action: "auth.login", entityType: "session", entityId: sessionId, ...meta });
    return "created" as const;
  });

  if (result === "already_done") redirect("/login");
  if (result === "no_roles") {
    return { error: "System roles are missing. Restart the pmc-crm-setup container so the database is prepared." };
  }
  redirect("/dashboard");
}
