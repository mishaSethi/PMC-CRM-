import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { userAvatars } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth/dal";

/** Profile pictures, only for signed-in users. URLs carry ?v=<updated time>, so they can be cached privately. */
export async function GET(_request: Request, ctx: RouteContext<"/api/avatars/[userId]">) {
  if (!(await getCurrentUser())) return new Response("Not signed in", { status: 401 });

  const { userId } = await ctx.params;
  if (!z.uuid().safeParse(userId).success) return new Response("Not found", { status: 404 });

  const [avatar] = await getDb()
    .select({ contentType: userAvatars.contentType, data: userAvatars.data })
    .from(userAvatars)
    .where(eq(userAvatars.userId, userId));
  if (!avatar) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(avatar.data), {
    headers: {
      "Content-Type": avatar.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
