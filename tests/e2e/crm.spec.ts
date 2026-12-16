import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Walk-through of the CRM's main screens on a database WITH data (a throwaway
 * copy of the real one, see README.md), signed in as a Super Admin given in
 * E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD. Run the app with the integrations
 * switched off (XELION_ENABLED=false etc.), so nothing reaches Xelion, Semble,
 * AssemblyAI or xAI. The tests change a lead's notes and the test user's own
 * settings, so never point them at the clinic's real database.
 */

const email = process.env.E2E_ADMIN_EMAIL;
const password = process.env.E2E_ADMIN_PASSWORD;
test.skip(!email || !password, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (a Super Admin on a throwaway copy)");

const AUTH_FILE = "test-results/.auth-admin.json";

async function signIn(page: Page) {
  await page.goto("/login");
  // The sign-in page sends a signed-in browser straight on.
  const field = page.getByLabel("Email address");
  await Promise.race([field.waitFor(), page.waitForURL((u) => !u.pathname.startsWith("/login"))]);
  if (!new URL(page.url()).pathname.startsWith("/login")) return;
  await page.getByLabel("Email address").fill(email!);
  await page.getByLabel("Password", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  // A clean context: not the stored sign-in a describe block may apply.
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await signIn(page);
  await page.context().storageState({ path: AUTH_FILE });
  await page.close();
});

/** Fails the test on any browser error or failed request the page makes. */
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

/** The cell under the column headed `header` in the first table row. */
async function firstRowCell(page: Page, header: string) {
  const headers = await page.locator("table thead th").allInnerTexts();
  const i = headers.findIndex((h) => h.trim().toLowerCase() === header.toLowerCase());
  expect(i, `column "${header}"`).toBeGreaterThanOrEqual(0);
  return page.locator("table tbody tr").first().locator("td").nth(i);
}

/** The page has finished streaming: no full-page loader left. */
async function settled(page: Page) {
  await expect(page.locator('[role="status"][class*="min-h-[60vh]"]')).toHaveCount(0, { timeout: 20_000 });
}

test.describe("signed out", () => {
  test("protected pages send you to sign in, and back afterwards", async ({ page }) => {
    await page.goto("/calls/missed?period=7d");
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel("Email address").fill(email!);
    await page.getByLabel("Password", { exact: true }).fill(password!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/calls\/missed/);
  });

  test("a wrong password shows the general message", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill("nobody@e2e.test");
    await page.getByLabel("Password", { exact: true }).fill("not the password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("The email or password is incorrect.")).toBeVisible();
  });

  test("recordings and avatars need a session", async ({ request }) => {
    const rec = await request.get("/api/calls/00000000-0000-0000-0000-000000000000/recording", { maxRedirects: 0 });
    expect([401, 403, 404, 307]).toContain(rec.status());
    const health = await request.get("/api/health");
    expect(health.ok()).toBeTruthy();
  });

  test("security headers are sent", async ({ request }) => {
    const res = await request.get("/login");
    const h = res.headers();
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("same-origin");
  });
});

test.describe("signed in", () => {
  test.use({ storageState: AUTH_FILE });

  const PAGES: [string, RegExp][] = [
    ["/dashboard", /Good (morning|afternoon|evening)/],
    ["/leads", /Leads/],
    ["/calls", /All Calls|Calls/],
    ["/calls/missed", /Missed Calls/],
    // Call Analysis is part of the Dashboard now: the old address redirects there.
    ["/calls/analysis", /Good (morning|afternoon|evening)/],
    ["/keywords/services", /Service/],
    ["/keywords/competitors", /Competitor/],
    ["/opportunities", /Missed Opportunities/],
    // The old Priority / Normal pages redirect to the matching filter on the one page.
    ["/opportunities/priority", /Missed Opportunities/],
    ["/opportunities/normal", /Missed Opportunities/],
    ["/semble/patients", /Patients/],
    ["/semble/bookings", /Bookings/],
    ["/tracking/sources", /Source|Tracking/],
    ["/tracking/ads-calls", /.+/],
    ["/staff", /.+/],
    ["/settings", /Settings/],
    ["/settings/users", /User/],
    ["/settings/roles", /Roles/],
    ["/settings/teams", /Teams/],
    ["/settings/xelion", /Xelion/],
    ["/settings/semble", /Semble/],
    ["/settings/system", /System/],
    ["/settings/recycle-bin", /Recycle/],
  ];

  for (const [path, heading] of PAGES) {
    test(`${path} opens without errors`, async ({ page }) => {
      const errors = watchErrors(page);
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await settled(page);
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toBeVisible();
      await expect(h1).toHaveText(heading);
      await expect(page.getByText(/This page could not be found|Application error|Something went wrong/i)).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }

  test("main menu links reach every section", async ({ page }) => {
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Main" });
    // Sections open on click; the one holding the current page is open already.
    await nav.getByRole("button", { name: "Calls" }).click();
    await nav.getByRole("link", { name: "Missed Calls" }).click();
    await expect(page).toHaveURL(/\/calls\/missed/);
    await settled(page);
    await nav.getByRole("button", { name: "Semble" }).click();
    await nav.getByRole("link", { name: "Patients" }).click();
    await expect(page).toHaveURL(/\/semble\/patients/);
    await nav.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("dashboard range switch changes the figures' period", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/dashboard");
    await settled(page);
    const weekly = page.getByRole("link", { name: "Weekly" });
    if (await weekly.count()) {
      await weekly.first().click();
      await expect(page).toHaveURL(/range=week/);
      await settled(page);
    }
    expect(errors).toEqual([]);
  });

  test("all calls: filters, search, paging and the call popup", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/calls?period=30d");
    await settled(page);
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible();

    // Direction filter
    await page.getByLabel("Direction").selectOption("outbound");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/direction=outbound/);
    await settled(page);
    await expect(rows.first().getByLabel("Outgoing")).toBeVisible();

    // Reset, then search for a number from the list
    await page.getByRole("link", { name: "Reset" }).click();
    await expect(page).not.toHaveURL(/direction=/);
    await settled(page);

    // Next page shows different calls
    const firstBefore = await rows.first().innerText();
    const next = page.getByRole("link", { name: "Next", exact: true });
    if (await next.count()) {
      await next.click();
      await expect(page).toHaveURL(/page=2/);
      await settled(page);
      expect(await rows.first().innerText()).not.toBe(firstBefore);
      await page.getByRole("link", { name: "Previous", exact: true }).click();
      await settled(page);
    }

    // Call popup opens and closes, keeping the list
    await rows.first().getByRole("link", { name: /^(View|Transcript)$/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/^(Incoming|Outgoing) call/).first()).toBeVisible();
    await dialog.getByRole("link", { name: "Close" }).or(dialog.getByRole("button", { name: "Close" })).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("all calls: quick period buttons", async ({ page }) => {
    await page.goto("/calls");
    await settled(page);
    const periods = page.getByRole("navigation", { name: "Period for these figures" });
    if (await periods.count()) {
      await periods.getByRole("link", { name: "Today" }).click();
      await expect(page).toHaveURL(/period=today/);
      await settled(page);
      await periods.getByRole("link", { name: "Last 30 days" }).click();
      await expect(page).toHaveURL(/period=30d/);
    }
  });

  test("missed calls: callback figures, filter, hover log and popup", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/calls/missed?period=30d");
    await settled(page);

    // The figures add up: every missed call has exactly one callback status.
    const figure = async (label: string) =>
      Number((await page.getByRole("link", { name: new RegExp(`^${label}`) }).first().locator("p").nth(1).innerText()).replace(/,/g, ""));
    const missed = await figure("Missed calls");
    const parts = await Promise.all(["Called back", "Caller got through", "Callback not answered", "No callback"].map(figure));
    expect(parts.reduce((a, b) => a + b, 0)).toBe(missed);

    // Clicking a figure filters the list to that status.
    await page.getByRole("link", { name: /^No callback/ }).first().click();
    await expect(page).toHaveURL(/callback=none/);
    await settled(page);
    const status = await firstRowCell(page, "Callback");
    if (parts[3] > 0) await expect(status).toContainText(/No callback|Number withheld/);

    // Hovering the status shows the log.
    await status.locator("a").first().hover();
    await expect(page.getByRole("tooltip")).toContainText(/Missed call/);

    // Clicking it opens the call with the full callback log.
    await status.locator("a").first().click();
    await expect(page.getByRole("dialog").getByText("Callback log")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("leads: list view, search and a lead's page with a note", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/leads?view=list");
    await settled(page);
    const link = page.locator('a[href^="/leads?lead="]').first();
    test.skip((await link.count()) === 0, "No leads in this database");
    const name = (await link.innerText()).trim();
    await page.getByPlaceholder("Name, phone, email or service").fill(name.slice(0, 20));
    await page.getByPlaceholder("Name, phone, email or service").press("Enter");
    // Search text is never put in the address: it travels as a short token (?s=).
    await expect(page).toHaveURL(/[?&]s=/);
    await expect(page).not.toHaveURL(/q=/);
    await settled(page);
    await page.locator('a[href^="/leads?lead="]').first().click();
    await expect(page).toHaveURL(/lead=/);
    await settled(page);
    const note = `E2E note ${Date.now()}`;
    await page.getByPlaceholder(/Add a note/).fill(note);
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText(note)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("semble patients: search, sort, paging and patient bookings", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/semble/patients");
    await settled(page);
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible();
    const next = page.getByRole("link", { name: "Next", exact: true });
    if (await next.count()) {
      await next.first().click();
      await expect(page).toHaveURL(/page=2/);
      await settled(page);
      await expect(rows.first()).toBeVisible();
    }
    await page.locator('input[name="q"]').fill("smith");
    await page.locator('input[name="q"]').press("Enter");
    await expect(page).toHaveURL(/[?&]s=/);
    await expect(page).not.toHaveURL(/smith/);
    await expect(page.locator('input[name="q"]')).toHaveValue("smith");
    await settled(page);
    const bookings = page.locator('a[href^="/semble/bookings?patient="]').first();
    if (await bookings.count()) {
      await bookings.click();
      await expect(page).toHaveURL(/semble\/bookings\?patient=/);
      await settled(page);
    }
    expect(errors).toEqual([]);
  });

  test("settings: profile name saves and is shown in the header", async ({ page }) => {
    await page.goto("/settings/profile");
    const name = page.getByLabel("Full name");
    const original = await name.inputValue();
    await name.fill("E2E Admin Renamed");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Profile saved" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Account menu for E2E Admin Renamed" })).toBeVisible();
    await name.fill(original);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Profile saved" })).toBeVisible();
  });

  test("settings: change password refuses a wrong current password", async ({ page }) => {
    await page.goto("/settings/password");
    await page.getByLabel("Current password").fill("definitely wrong");
    await page.getByLabel("New password", { exact: true }).fill("violet harbour cinema tree");
    await page.getByLabel("Confirm new password").fill("violet harbour cinema tree");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Your current password is not correct")).toBeVisible();
  });

  test("settings: a new role and a new team can be created", async ({ page }) => {
    const errors = watchErrors(page);
    const stamp = Date.now().toString().slice(-6);

    await page.goto("/settings/roles/new");
    await page.getByLabel("Name", { exact: true }).fill(`E2E role ${stamp}`);
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page).toHaveURL(/\/settings\/roles\/view/);
    await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(`E2E role ${stamp}`);

    await page.goto("/settings/teams/new");
    await page.getByLabel("Name", { exact: true }).fill(`E2E team ${stamp}`);
    await page.getByRole("button", { name: "Create team" }).click();
    await expect(page).toHaveURL(/\/settings\/teams\/view/);
    await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(`E2E team ${stamp}`);

    // Empty name is refused with a message, not an error page.
    await page.goto("/settings/teams/new");
    await page.getByLabel("Name", { exact: true }).fill(" ");
    await page.getByRole("button", { name: "Create team" }).click();
    await expect(page).toHaveURL(/\/settings\/teams\/new/);
    expect(errors).toEqual([]);
  });

  test("all calls: page size, jump to a range and number search", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/calls?period=90d");
    await settled(page);
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible();

    await page.getByLabel("Calls per page").selectOption("100");
    await expect(page).toHaveURL(/size=100/);
    await settled(page);
    expect(await rows.count()).toBeGreaterThan(50);

    const jump = page.getByLabel("Jump to a range of calls");
    if (await jump.count()) {
      const first = await rows.first().innerText();
      await jump.selectOption("3");
      await expect(page).toHaveURL(/page=3/);
      await settled(page);
      expect(await rows.first().innerText()).not.toBe(first);
    }

    // Search by the last digits of a number shown in the list; size is kept.
    const number = (await rows.first().innerText()).match(/\+?\d[\d ]{8,}\d/)?.[0].replace(/\D/g, "").slice(-6);
    if (number) {
      await page.getByLabel("Search number or name").fill(number);
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(page).toHaveURL(/[?&]s=/);
      await expect(page).not.toHaveURL(new RegExp(number));
      await expect(page).toHaveURL(/size=100/);
      await settled(page);
      await expect(rows.first()).toContainText(number.slice(-3));
    }
    expect(errors).toEqual([]);
  });

  test("missed calls: one row per number, with the count and the call history", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/calls/missed?period=30d&size=1000");
    await settled(page);
    // No number is listed twice.
    const numbers = await page.locator('table tbody tr a[href*="caller="]').evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).searchParams.get("caller")));
    const perRow = await page.locator("table tbody tr").evaluateAll((trs) => trs.map((tr) => tr.querySelector('a[href*="caller="]') && new URL((tr.querySelector('a[href*="caller="]') as HTMLAnchorElement).href).searchParams.get("caller")));
    const keys = perRow.filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    test.skip(numbers.length === 0, "No missed calls with a number in this period");

    // A repeated caller shows "N Times Missed"; its popup lists that many attempts.
    const badge = page.getByRole("link", { name: /^\d+ Times Missed$/ }).first();
    if (await badge.count()) {
      const n = Number((await badge.innerText()).match(/\d+/)![0]);
      await expect(async () => {
        await page.mouse.move(0, 0);
        await badge.hover();
        await expect(page.getByRole("tooltip")).toContainText(`${n} missed calls from this number`, { timeout: 1_000 });
      }).toPass({ timeout: 20_000 });
      await badge.click();
      const dialog = page.getByRole("dialog", { name: "Call history" });
      // 1,000 callers on the page: the popup comes with the page re-rendered.
      await expect(page).toHaveURL(/caller=/, { timeout: 20_000 });
      await expect(dialog).toBeVisible({ timeout: 20_000 });
      await expect(dialog.getByText(/^Attempt \d+$/)).toHaveCount(n);
      await expect(dialog.getByText("All calls with this number")).toBeVisible();
      await dialog.getByRole("link", { name: "Close" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
    }
    expect(errors).toEqual([]);
  });

  test("missed calls: callback select filter", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/calls/missed?period=30d");
    await settled(page);
    await page.getByLabel("Callback").selectOption("called_back");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/callback=called_back/);
    await settled(page);
    if ((await page.locator("table tbody tr").first().locator("td").count()) > 1) await expect(await firstRowCell(page, "Callback")).toContainText(/Called back/);
    expect(errors).toEqual([]);
  });

  test("semble bookings: status, period and clinician filters", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/semble/bookings");
    await settled(page);
    await page.locator('select[name="state"]').selectOption("cancelled");
    await page.locator('select[name="period"]').selectOption({ index: 1 });
    await page.locator('input[name="q"]').press("Enter");
    await expect(page).toHaveURL(/state=cancelled/);
    await expect(page).toHaveURL(/period=/);
    await settled(page);
    const clinician = page.locator('select[name="clinician"] option').nth(1);
    if (await clinician.count()) {
      await page.locator('select[name="clinician"]').selectOption({ index: 1 });
      await page.locator('input[name="q"]').press("Enter");
      await expect(page).toHaveURL(/clinician=/);
      await settled(page);
    }
    await expect(page.locator("h1")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("opportunities: priority filter, period, reason filter, paging and call popup", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/opportunities");
    await settled(page);
    // Priority filters: one level, back to every record, then Medium for the rest of the test.
    const filters = page.getByRole("navigation", { name: "Filter by priority" });
    await filters.getByRole("link", { name: /Priority/ }).click();
    await expect(page).toHaveURL(/level=priority/);
    await settled(page);
    await filters.getByRole("link", { name: /All opportunities/ }).click();
    await expect(page).not.toHaveURL(/level=/);
    await settled(page);
    await filters.getByRole("link", { name: /Medium/ }).click();
    await expect(page).toHaveURL(/level=medium/);
    await settled(page);
    // The period is chosen in the shared date range picker.
    await page.locator("main button[aria-controls][aria-expanded]").first().click();
    await page.getByRole("dialog", { name: "Choose a date range" }).getByRole("button", { name: "Last 7 days" }).click();
    await expect(page).toHaveURL(/period=7d/);
    await settled(page);

    const reason = page.locator('a[href*="reason="]').first();
    if (await reason.count()) {
      await reason.click();
      await expect(page).toHaveURL(/reason=/);
      await settled(page);
      await page.getByRole("link", { name: "Clear reason filter" }).click();
      await expect(page).not.toHaveURL(/reason=/);
      await settled(page);
    }
    const next = page.getByRole("link", { name: "Next", exact: true });
    if (await next.count()) {
      await next.first().click();
      await expect(page).toHaveURL(/page=2/);
      await settled(page);
    }
    const call = page.getByRole("link", { name: "Call & transcript" }).first();
    if (await call.count()) {
      await call.click();
      await expect(page).toHaveURL(/call=/);
      await expect(page.getByRole("dialog")).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test("theme can be switched and is kept after reload", async ({ page }) => {
    await page.goto("/dashboard");
    await settled(page);
    const toggle = page.getByRole("button", { name: /^Theme: .*Change theme$/ });
    const before = await toggle.getAttribute("aria-label");
    await toggle.click();
    const options = page.getByRole("menuitemradio");
    const target = before?.includes("dark") ? "Light" : "Dark";
    await options.filter({ hasText: target }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: new RegExp(`^Theme: ${target.toLowerCase()}`) })).toBeVisible();
    // Put it back as it was.
    await page.getByRole("button", { name: /^Theme: / }).click();
    const original = before?.match(/^Theme: (\w+)/)?.[1] ?? "system";
    await page.getByRole("menuitemradio").filter({ hasText: new RegExp(original, "i") }).click();
  });
});

test.describe("small screens", () => {
  test.use({ storageState: AUTH_FILE, viewport: { width: 390, height: 844 } });

  for (const path of ["/dashboard", "/calls", "/calls/missed", "/leads", "/semble/patients", "/settings/profile"]) {
    test(`${path} fits a phone screen`, async ({ page }) => {
      await page.goto(path);
      await settled(page);
      // Wide tables scroll inside their own box; the page itself must not scroll sideways.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }

  test("the menu opens from the menu button", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Open menu" }).click();
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("button", { name: "Calls" }).click();
    await expect(nav.getByRole("link", { name: "Missed Calls" })).toBeVisible();
    await nav.getByRole("link", { name: "Missed Calls" }).click();
    await expect(page).toHaveURL(/\/calls\/missed/);
  });
});
