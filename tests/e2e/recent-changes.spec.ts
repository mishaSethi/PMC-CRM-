import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Checks for the call list layout, the Booking source filter, the Competitors
 * page and page speed. Same set-up as crm.spec.ts: a Super Admin on a THROWAWAY
 * COPY of the database (E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD), app started with
 * every integration switched off. See README.md.
 */

const email = process.env.E2E_ADMIN_EMAIL;
const password = process.env.E2E_ADMIN_PASSWORD;
test.skip(!email || !password, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (a Super Admin on a throwaway copy)");

const AUTH_FILE = "test-results/.auth-admin-recent.json";

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email!);
  await page.getByLabel("Password", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.context().storageState({ path: AUTH_FILE });
  await page.close();
});

test.use({ storageState: AUTH_FILE });

async function settled(page: Page) {
  await expect(page.locator('[role="status"][class*="min-h-[60vh]"]')).toHaveCount(0, { timeout: 20_000 });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  return errors;
}

async function columnIndex(page: Page, header: string) {
  const headers = await page.locator("table thead th").allInnerTexts();
  const i = headers.findIndex((h) => h.replace(/\s+/g, " ").trim().toLowerCase() === header.toLowerCase());
  expect(i, `column "${header}"`).toBeGreaterThanOrEqual(0);
  return i;
}

test("all calls: From and To numbers stay on one line", async ({ page }) => {
  // Narrow window: the numbers would wrap first here.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/calls?period=30d");
  await settled(page);
  for (const header of ["From", "To"]) {
    const i = await columnIndex(page, header);
    const cells = page.locator("table tbody tr").locator(`td:nth-child(${i + 1})`);
    const n = Math.min(await cells.count(), 15);
    expect(n).toBeGreaterThan(0);
    for (let r = 0; r < n; r++) {
      const number = cells.nth(r).locator("p").first();
      const lines = await number.evaluate((el) => {
        const style = getComputedStyle(el);
        return Math.round(el.getBoundingClientRect().height / parseFloat(style.lineHeight));
      });
      expect(lines, `${header} number in row ${r + 1}: ${await number.innerText()}`).toBe(1);
    }
  }
});

test("all calls: Booking source filter shows only calls with that source", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/calls?period=all");
  await settled(page);
  const totalText = async () => (await page.getByText(/ of [\d,]+ calls/).first().innerText()).match(/of ([\d,]+)/)![1];
  const allCalls = Number((await totalText()).replace(/,/g, ""));

  for (const [value, label] of [
    ["online", "Online"],
    ["calendar", "Calendar"],
  ] as const) {
    await page.getByLabel("Booking source").selectOption(value);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`source=${value}`));
    await settled(page);
    await expect(page.getByLabel("Booking source")).toHaveValue(value);
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible();
    const filtered = Number((await totalText()).replace(/,/g, ""));
    expect(filtered).toBeGreaterThan(0);
    expect(filtered).toBeLessThan(allCalls);
    // Every call listed has a booking of that source.
    const i = await columnIndex(page, "Booking source");
    const sources = await rows.locator(`td:nth-child(${i + 1})`).allInnerTexts();
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) expect(s.trim()).toBe(label);
    // Paging keeps the filter.
    const next = page.getByRole("link", { name: "Next", exact: true });
    if (await next.count()) await expect(next).toHaveAttribute("href", new RegExp(`source=${value}`));
  }

  await page.getByRole("link", { name: "Reset" }).click();
  await expect(page).not.toHaveURL(/source=/);
  expect(errors).toEqual([]);
});

test("all calls: column headings stay visible and nothing covers the pager when scrolled", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/calls?period=30d");
  await settled(page);
  const thead = page.locator("table thead");
  const topbar = page.locator("header.sticky").first();
  const box = page.locator("#calls div.overflow-auto").first();
  const pager = page.getByText(/ of [\d,]+ calls/).first();

  // Scroll the page right to the bottom, then scroll inside the list.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await box.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

  const bar = (await topbar.boundingBox())!;
  const head = (await thead.boundingBox())!;
  expect(head.y, "headings start below the top bar").toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  await expect(thead.locator("th").first()).toBeInViewport();

  // The pager is not covered by the list: what is drawn at its centre belongs to the pager row.
  const p = (await pager.boundingBox())!;
  const listBox = (await box.boundingBox())!;
  expect(p.y).toBeGreaterThanOrEqual(listBox.y + listBox.height - 1);
  const onTop = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("#calls div.overflow-auto") === null, [p.x + p.width / 2, p.y + p.height / 2]);
  expect(onTop).toBe(true);
});

test("competitors: the mentions list opens only for a chosen clinic", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/keywords/competitors?period=all");
  await settled(page);
  await expect(page.locator("#mentions")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "All mentions" })).toHaveCount(0);

  const clinics = page.getByRole("heading", { name: "Clinics named on calls" }).locator("..").getByRole("listitem").getByRole("link");
  if ((await clinics.count()) === 0) test.skip(true, "No clinics named in the copy");
  const first = clinics.first();
  const name = (await first.innerText()).split("\n")[0].trim();
  await first.click();
  await expect(page).toHaveURL(/competitor=/);
  await settled(page);
  await expect(page.locator("#mentions")).toBeVisible();
  await expect(page.locator("#mentions h2")).toContainText(name);
  await expect(page.getByRole("link", { name: "All mentions" })).toBeVisible();

  // Pressing the chosen clinic again closes the list.
  await page.getByRole("heading", { name: "Clinics named on calls" }).locator("..").getByRole("link", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).click();
  await expect(page).not.toHaveURL(/competitor=/);
  await settled(page);
  await expect(page.locator("#mentions")).toHaveCount(0);
  expect(errors).toEqual([]);
});

/**
 * Speed: each page must be fully shown (server-rendered and streamed, no
 * loader left) within the budget. Run twice: the first visit may fill caches.
 */
test("main pages load within the time budget", async ({ page }) => {
  test.setTimeout(180_000);
  const BUDGET_MS = 4_000;
  const pages = [
    "/dashboard",
    "/calls?period=30d",
    "/calls?period=30d&source=online",
    "/calls/missed?period=30d",
    "/calls/waiting-time",
    "/leads",
    "/opportunities",
    "/keywords/services",
    "/keywords/competitors",
    "/semble/patients",
    "/semble/bookings",
    "/staff/coaching",
  ];
  const timings: Record<string, number> = {};
  for (const path of pages) {
    await page.goto(path);
    await settled(page);
    const t0 = Date.now();
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await settled(page);
    timings[path] = Date.now() - t0;
  }
  console.log("Page load times (ms):", JSON.stringify(timings, null, 2));
  for (const [path, ms] of Object.entries(timings)) expect(ms, `${path} took ${ms} ms`).toBeLessThan(BUDGET_MS);
});
