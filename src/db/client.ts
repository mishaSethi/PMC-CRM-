import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/lib/env";
import { poolConnection } from "./connection";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

// Keep one pool per process. In development, Next.js hot reload re-evaluates
// modules, so the pool is parked on globalThis to avoid leaking connections.
const globalForDb = globalThis as unknown as { __pmcPool?: Pool };

export function getPool(): Pool {
  if (!globalForDb.__pmcPool) {
    const env = getEnv();
    globalForDb.__pmcPool = new Pool({
      ...poolConnection(env.DATABASE_URL, env.DATABASE_CA_CERT),
      max: env.DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      // Long-lived connections (worker locks, the LISTEN connection) must stay
      // alive through NAT gateways that drop idle connections silently, such as
      // DigitalOcean's private-network (VPC) gateway.
      keepAlive: true,
      keepAliveInitialDelayMillis: 30_000,
    });
  }
  return globalForDb.__pmcPool;
}

// The Drizzle wrapper is kept per module, not on globalThis: it caches column
// names from the schema, so after a schema change hot reload must build a new
// one (a stale one fails on new columns). It is cheap; the pool is shared.
let db: Database | undefined;

export function getDb(): Database {
  db ??= drizzle(getPool(), { schema, casing: "snake_case" });
  return db;
}

export async function closeDb(): Promise<void> {
  await globalForDb.__pmcPool?.end();
  globalForDb.__pmcPool = undefined;
  db = undefined;
}
