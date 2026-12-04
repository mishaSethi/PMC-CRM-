import { defineConfig } from "drizzle-kit";

// Load .env when running on the host; inside containers DATABASE_URL is injected.
try {
  process.loadEnvFile();
} catch {
  // no .env file - rely on the real environment
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set (see .env.example)");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: { url: process.env.DATABASE_URL },
  strict: true,
  verbose: true,
});
