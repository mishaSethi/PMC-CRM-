import "server-only";

import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { isLocalhostUrl, safeEqual } from "@/lib/auth/tokens";

export type SetupAvailability =
  | { state: "done" }
  | { state: "blocked"; reason: string }
  | { state: "open"; tokenRequired: boolean; checkToken: (value: string) => boolean };

/**
 * First-run setup is available only while there are no users. Outside
 * localhost a SETUP_TOKEN must also be configured, so a stranger who reaches a
 * fresh server first cannot make themselves Super Admin.
 */
export async function getSetupAvailability(): Promise<SetupAvailability> {
  // Must be checked on every request, never frozen into the build.
  await connection();
  const [{ count }] = await getDb().select({ count: sql<number>`count(*)::int` }).from(users);
  if (count > 0) return { state: "done" };

  const env = getEnv();
  const token = env.SETUP_TOKEN;
  if (!token && !isLocalhostUrl(env.APP_URL)) {
    return {
      state: "blocked",
      reason: "Set SETUP_TOKEN in the server environment before creating the first account on a shared server.",
    };
  }
  return {
    state: "open",
    tokenRequired: Boolean(token),
    checkToken: (value) => (token ? safeEqual(value, token) : true),
  };
}
