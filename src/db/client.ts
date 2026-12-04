import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/lib/env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

// Keep one pool per process. In development, Next.js hot reload re-evaluates
// modules, so the pool is parked on globalThis to avoid leaking connections.
const globalForDb = globalThis as unknown as { __pmcPool?: Pool; __pmcDb?: Database };

export function getPool(): Pool {
  if (!globalForDb.__pmcPool) {
    const env = getEnv();
    globalForDb.__pmcPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return globalForDb.__pmcPool;
}

export function getDb(): Database {
  globalForDb.__pmcDb ??= drizzle(getPool(), { schema, casing: "snake_case" });
  return globalForDb.__pmcDb;
}

export async function closeDb(): Promise<void> {
  await globalForDb.__pmcPool?.end();
  globalForDb.__pmcPool = undefined;
  globalForDb.__pmcDb = undefined;
}
