/**
 * Connection settings shared by the app's pool (client.ts) and drizzle-kit
 * (drizzle.config.ts). No imports from the app, so drizzle-kit can load it.
 *
 * With a CA certificate (DATABASE_CA_CERT, e.g. a DigitalOcean managed
 * database) the connection always uses TLS and verifies the server against
 * that certificate. Any ssl* options in the URL are dropped, because node-postgres
 * lets URL options override the ssl setting given here.
 */
export type TlsSettings = { ca: string; rejectUnauthorized: true };

export function withoutSslParams(url: string): string {
  const parsed = new URL(url);
  for (const key of [...parsed.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("ssl")) parsed.searchParams.delete(key);
  }
  return parsed.toString();
}

export function poolConnection(url: string, caCert?: string): { connectionString: string; ssl?: TlsSettings } {
  if (!caCert) return { connectionString: url };
  return { connectionString: withoutSslParams(url), ssl: { ca: caCert, rejectUnauthorized: true } };
}

/** The same settings in the separate-fields form drizzle-kit needs for TLS options. */
export function migrationCredentials(url: string, caCert?: string) {
  if (!caCert) return { url };
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port ? Number(u.port) : 5432,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    ssl: { ca: caCert, rejectUnauthorized: true } satisfies TlsSettings,
  };
}
