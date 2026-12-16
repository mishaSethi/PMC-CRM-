import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Security checks: signed-out access, headers, redirects, role-based access
 * for an Agent, data scope on the lead page, and hostile or malformed input.
 *
 * Runs against a THROWAWAY COPY of the database (see README.md), with:
 *   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD   a Super Admin
 *   E2E_AGENT_EMAIL / E2E_AGENT_PASSWORD   a user with only the "Agent / Caller" role
 * Optional, for the data-scope checks:
 *   E2E_FOREIGN_CALL_ID  a call (with a recording) the agent did NOT handle
 *   E2E_SHARED_LEAD_ID   an unassigned lead whose number also has calls handled by other staff
 */

const admin = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD, file: "test-results/.auth-sec-admin.json" };
const agent = { email: process.env.E2E_AGENT_EMAIL, password: process.env.E2E_AGENT_PASSWORD, file: "test-results/.auth-sec-agent.json" };
const foreignCall = process.env.E2E_FOREIGN_CALL_ID;
const sharedLead = process.env.E2E_SHARED_LEAD_ID;

const PROTECTED = [
  "/dashboard", "/calls", "/calls/missed", "/leads", "/opportunities", "/semble/patients", "/semble/bookings",
  "/semble/booking-check", "/keywords/services", "/keywords/competitors", "/staff", "/settings", "/settings/users",
  "/settings/roles", "/settings/teams", "/settings/system", "/settings/xelion", "/settings/grok", "/settings/semble",
];

async function signIn(browser: Browser, who: typeof admin) {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(who.email!);
  await page.getByLabel("Password", { exact: true }).fill(who.password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await page.context().storageState({ path: who.file });
  await page.close();
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on("dialog", (d) => {
    errors.push(`dialog opened (script ran): ${d.message()}`);
    void d.dismiss();
  });
  return errors;
}

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("every page sends you to sign in and the APIs refuse", async ({ request }) => {
    for (const path of PROTECTED) {
      const r = await request.get(path, { maxRedirects: 0 });
      expect(r.status(), path).toBe(307);
      expect(r.headers()["location"], path).toMatch(/\/login/);
    }
    for (const path of ["/api/calls/00000000-0000-0000-0000-000000000000/recording", "/api/avatars/00000000-0000-0000-0000-000000000000"]) {
      expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(401);
    }
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    expect(Object.keys(await health.json()).sort()).toEqual(["database", "status"]);
  });

  test("security headers are sent", async ({ request }) => {
    const h = (await request.get("/login")).headers();
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).toContain("object-src 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("same-origin");
    expect(h["x-powered-by"]).toBeUndefined();
  });

  test("the sign-in page never redirects to another site", async ({ page }) => {
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await expect(page.locator('input[name="next"]')).toHaveValue("/dashboard");
    }
  });

  test("first-run setup cannot create a second Super Admin", async ({ page }) => {
    await page.goto("/setup");
    // Accounts exist: the page must not offer a working form, or the server must refuse it.
    const form = page.getByRole("button", { name: /create/i });
    if (await form.count()) {
      const inputs = page.locator("form input:not([type=hidden])");
      const n = await inputs.count();
      for (let i = 0; i < n; i++) {
        const input = inputs.nth(i);
        const type = await input.getAttribute("type");
        await input.fill(type === "email" ? "intruder@example.test" : type === "password" ? "Intruder-Password-123!" : "Intruder");
      }
      await form.first().click();
      await expect(page).not.toHaveURL(/\/dashboard/, { timeout: 10_000 });
    }
    expect(true).toBe(true);
  });
});

test.describe("agent (own records only)", () => {
  test.skip(!agent.email || !agent.password, "Set E2E_AGENT_EMAIL and E2E_AGENT_PASSWORD");
  test.beforeAll(async ({ browser }) => signIn(browser, agent));
  test.use({ storageState: agent.file });

  test("admin and Semble pages are refused", async ({ page }) => {
    for (const path of ["/settings/users", "/settings/roles", "/settings/system", "/settings/xelion", "/settings/grok", "/settings/semble", "/settings/assemblyai", "/semble/patients", "/semble/bookings"]) {
      await page.goto(path);
      await expect(page.getByText(/You do not have access/i).first(), path).toBeVisible({ timeout: 20_000 });
    }
  });

  test("another person's call recording is not served", async ({ request }) => {
    test.skip(!foreignCall, "Set E2E_FOREIGN_CALL_ID");
    expect((await request.get(`/api/calls/${foreignCall}/recording`)).status()).toBe(404);
  });

  test("another person's call does not open", async ({ page }) => {
    test.skip(!foreignCall, "Set E2E_FOREIGN_CALL_ID");
    await page.goto(`/calls?call=${foreignCall}`);
    await expect(page.getByRole("dialog").getByText(/Transcript|Recording|What happened/)).toHaveCount(0);
  });
});

test.describe("lead page shows only calls the user may see", () => {
  test.skip(!agent.email || !admin.email || !sharedLead, "Set the admin and agent accounts and E2E_SHARED_LEAD_ID");
  test.beforeAll(async ({ browser }) => {
    await signIn(browser, admin);
    await signIn(browser, agent);
  });

  async function callCount(browser: Browser, file: string) {
    const page = await (await browser.newContext({ storageState: file })).newPage();
    await page.goto(`/leads?lead=${sharedLead}`);
    const heading = page.getByRole("heading", { name: /Calls with this number \(\d+\)/ });
    await expect(heading).toBeVisible({ timeout: 30_000 });
    const n = Number(/\((\d+)\)/.exec((await heading.innerText()) ?? "")?.[1]);
    await page.close();
    return n;
  }

  test("an agent sees fewer calls than an admin on a shared number", async ({ browser }) => {
    const all = await callCount(browser, admin.file);
    const mine = await callCount(browser, agent.file);
    expect(all).toBeGreaterThan(0);
    expect(mine).toBeLessThan(all);
  });
});

test.describe("hostile and malformed input (admin)", () => {
  test.skip(!admin.email || !admin.password, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD");
  test.beforeAll(async ({ browser }) => signIn(browser, admin));
  test.use({ storageState: admin.file });

  const URLS = [
    "/calls?outcome=toString",
    "/calls?direction=__proto__&source=constructor&coach=valueOf",
    "/calls?page=99999999999999999999999",
    "/calls?page=-5&size=100000",
    "/calls?period=custom&from=2026-13-45&to=xx",
    "/calls?q=%27%3B%20drop%20table%20calls%3B--",
    "/calls?call=------------------------------------",
    "/leads?page=100000000000000000000000",
    "/leads?q=%25",
    "/opportunities?page=100000000000000000000000&reason=constructor",
    "/settings/grok?page=100000000000000000000000",
    "/settings/assemblyai?page=100000000000000000000000",
    "/semble/patients?sort=toString&show=constructor&q=%27%20or%201%3D1--",
    "/semble/bookings?period=toString&state=valueOf&page=999999999",
    "/keywords/competitors?competitor=toString",
    "/dashboard?period=toString",
    "/patients/profile?id=%3Cscript%3E",
  ];

  for (const url of URLS) {
    test(`renders safely: ${url}`, async ({ page }) => {
      const errors = watchErrors(page);
      const t0 = Date.now();
      await page.goto(url);
      await expect(page.locator("main h1, main h2").first()).toBeVisible({ timeout: 15_000 });
      await page.waitForLoadState("networkidle");
      expect(errors, url).toEqual([]);
      expect(Date.now() - t0, `${url} took too long`).toBeLessThan(15_000);
    });
  }

  test("a script typed into search is shown as text, never run", async ({ page }) => {
    const errors = watchErrors(page);
    const payload = `<img src=x onerror=alert(1)><script>alert(2)</script>`;
    for (const path of ["/calls", "/leads", "/semble/patients"]) {
      await page.goto(`${path}?q=${encodeURIComponent(payload)}`);
      await page.waitForLoadState("networkidle");
    }
    expect(errors).toEqual([]);
  });
});
