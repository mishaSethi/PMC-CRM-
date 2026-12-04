import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests. They create accounts, so run them ONLY against a throwaway
 * database, never the real one: see tests/e2e/README.md.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100",
    // Use an installed browser (e.g. "msedge" or "chrome") instead of downloading one.
    channel: process.env.E2E_BROWSER_CHANNEL,
    screenshot: "only-on-failure",
  },
});
