import { asc, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { externalProcessors, retentionPolicies, roles } from "@/db/schema";
import { getEnv } from "@/lib/env";

export type SetupStatus = {
  databaseConnected: boolean;
  systemRoles: number;
  processors: { key: string; name: string; status: string; enabledByEnvironment: boolean }[];
  retention: { total: number; approved: number };
};

/** The .env switch that turns each external service on (keys match external_processors.key). */
const ENV_SWITCH: Record<string, "XELION_ENABLED" | "SEMBLE_ENABLED" | "TRANSCRIPTION_ENABLED" | "AI_ANALYSIS_ENABLED"> = {
  xelion: "XELION_ENABLED",
  semble: "SEMBLE_ENABLED",
  "transcription:assemblyai": "TRANSCRIPTION_ENABLED",
  "ai:xai": "AI_ANALYSIS_ENABLED",
};

/** Real configuration state from the database – used on the dashboard until CRM data exists. */
export async function getSetupStatus(): Promise<SetupStatus> {
  const db = getDb();
  try {
    const [processors, [retention], systemRoles] = await Promise.all([
      db
        .select({
          key: externalProcessors.key,
          name: externalProcessors.name,
          status: externalProcessors.status,
        })
        .from(externalProcessors)
        .orderBy(asc(externalProcessors.name)),
      db
        .select({
          total: sql<number>`count(*)::int`,
          approved: sql<number>`count(*) filter (where ${retentionPolicies.status} = 'approved')::int`,
        })
        .from(retentionPolicies),
      db.$count(roles, sql`${roles.isSystem}`),
    ]);
    const env = getEnv();
    return {
      databaseConnected: true,
      systemRoles,
      processors: processors.map((p) => ({
        ...p,
        enabledByEnvironment: ENV_SWITCH[p.key] ? env[ENV_SWITCH[p.key]] : false,
      })),
      retention,
    };
  } catch (err) {
    console.error("setup status query failed", err);
    return { databaseConnected: false, systemRoles: 0, processors: [], retention: { total: 0, approved: 0 } };
  }
}
