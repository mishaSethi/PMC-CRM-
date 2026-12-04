"use server";

import { and, eq } from "drizzle-orm";
import { refresh, updateTag } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db/client";
import { calls, users, userXelionAccounts } from "@/db/schema";
import { can, getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import type { FormState } from "@/lib/form-state";
import { writeAudit } from "@/modules/audit/service";
import { DIRECTORY_CACHE_TAG } from "./service";

const input = z.object({
  xelionUserRef: z.string().regex(/^\d{1,20}$/),
  xelionUserName: z.string().max(200).optional(),
  userId: z.union([z.uuid(), z.literal("")]),
});

/**
 * Links a Xelion user to a CRM user (or removes the link). Their calls are
 * then assigned to that CRM user, so "own"/"team" call and lead permissions
 * work. Changes only the CRM; nothing in Xelion.
 */
export async function linkXelionUserAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user || !can(user, "users.manage")) return { error: "You do not have permission to change this." };

  const parsed = input.safeParse({
    xelionUserRef: formData.get("xelionUserRef"),
    xelionUserName: formData.get("xelionUserName") ?? undefined,
    userId: formData.get("userId") ?? "",
  });
  if (!parsed.success) return { error: "Invalid selection." };
  const { xelionUserRef, xelionUserName, userId } = parsed.data;

  const db = getDb();
  if (userId) {
    const [target] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.isActive, true)));
    if (!target) return { error: "That CRM user does not exist or is inactive." };
  }

  const meta = await getRequestMeta();
  await db.transaction(async (tx) => {
    const [before] = await tx.select({ userId: userXelionAccounts.userId }).from(userXelionAccounts).where(eq(userXelionAccounts.xelionUserRef, xelionUserRef));
    if (userId) {
      await tx
        .insert(userXelionAccounts)
        .values({ userId, xelionUserRef, displayName: xelionUserName || null })
        .onConflictDoUpdate({ target: userXelionAccounts.xelionUserRef, set: { userId, displayName: xelionUserName || null } });
    } else {
      await tx.delete(userXelionAccounts).where(eq(userXelionAccounts.xelionUserRef, xelionUserRef));
    }
    await tx
      .update(calls)
      .set({ assignedUserId: userId || null })
      .where(eq(calls.xelionUserRef, xelionUserRef));
    await writeAudit(tx, {
      actorType: "user",
      actorUserId: user.id,
      action: userId ? "xelion_user.linked" : "xelion_user.unlinked",
      entityType: "xelion_user",
      entityId: xelionUserRef,
      before: { userId: before?.userId ?? null },
      after: { userId: userId || null },
      ...meta,
    });
  });
  updateTag(DIRECTORY_CACHE_TAG);
  refresh();
  return { ok: true, message: userId ? "Linked." : "Link removed." };
}
