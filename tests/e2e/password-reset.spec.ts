import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Sign in, "Forgot password?" and reset by email, end to end.
 *
 * Needs a THROWAWAY database and a local test mail catcher (Mailpit), because
 * the tests CHANGE the passwords of the accounts they use:
 *   E2E_RESET_EMAIL / E2E_RESET_PASSWORD   an active account (any role)
 *   E2E_LIMIT_EMAIL                        a second active account (rate-limit test)
 *   E2E_MAILPIT_URL                        e.g. http://127.0.0.1:8025 (the app sends mail to this Mailpit)
 * See README.md.
 *
 * Every test uses its own made-up client address (X-Forwarded-For) so the
 * per-network limit on reset requests only trips in the test written for it.
 */

const email = process.env.E2E_RESET_EMAIL;
let password = process.env.E2E_RESET_PASSWORD ?? "";
const limitEmail = process.env.E2E_LIMIT_EMAIL;
const mailpit = process.env.E2E_MAILPIT_URL;
test.skip(!email || !password || !mailpit || !limitEmail, "Set E2E_RESET_EMAIL, E2E_RESET_PASSWORD, E2E_LIMIT_EMAIL and E2E_MAILPIT_URL");
test.describe.configure({ mode: "serial" });

const SENT = /If an account uses that email address, we have sent it a link/;
let ip = 10;

async function freshContext(browser: Browser, opts: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  ip += 1;
  return browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { "x-forwarded-for": `10.20.30.${ip}` }, ...opts });
}

type MailSummary = { ID: string; Subject: string; To: { Address: string }[]; Created: string };

async function mailsTo(address: string): Promise<MailSummary[]> {
  const r = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}&limit=50`);
  const body = (await r.json()) as { messages: MailSummary[] };
  return body.messages ?? [];
}

/** Waits for a new email to the address (more than `before`) with this subject, and returns its text. */
async function waitForMail(address: string, before: number, subject: RegExp): Promise<string> {
  let found: MailSummary | undefined;
  await expect
    .poll(
      async () => {
        const list = await mailsTo(address);
        found = list.length > before ? list.find((m) => subject.test(m.Subject)) : undefined;
        return Boolean(found);
      },
      { timeout: 30_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
  const r = await fetch(`${mailpit}/api/v1/message/${found!.ID}`);
  const msg = (await r.json()) as { Text: string };
  return msg.Text;
}

function linkIn(text: string): string {
  const m = /https?:\/\/\S+\/reset-password\?token=[A-Za-z0-9_-]{43}/.exec(text);
  expect(m, "reset link in the email").not.toBeNull();
  return m![0];
}

async function requestLink(page: Page, address: string) {
  await page.goto("/forgot-password");
  await page.getByLabel("Email address").fill(address);
  await page.getByRole("button", { name: /Send (reset link|the link again)/ }).click();
  await expect(page.getByRole("status")).toContainText(SENT);
}

async function signIn(page: Page, address: string, pw: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(address);
  await page.getByLabel("Password", { exact: true }).fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
}

function newPassword(tag: string) {
  return `Harbour lantern ${tag} ${Date.now().toString(36)}`;
}

test("the login page offers Forgot password? under the password field", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  await page.goto("/login");
  const pw = page.getByLabel("Password", { exact: true });
  const link = page.getByRole("link", { name: "Forgot password?" });
  await expect(link).toBeVisible();
  const [pwBox, linkBox, button] = await Promise.all([pw.boundingBox(), link.boundingBox(), page.getByRole("button", { name: "Sign in" }).boundingBox()]);
  expect(linkBox!.y).toBeGreaterThan(pwBox!.y + pwBox!.height - 1);
  expect(linkBox!.y).toBeLessThan(button!.y);
  await link.click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("heading", { name: "Forgot your password?" })).toBeVisible();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("signing in still works, and a wrong password still shows the general message", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  await signIn(page, email!, "Definitely-not-the-password-1");
  await expect(page.getByText("The email or password is incorrect.")).toBeVisible();
  await signIn(page, email!, password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
});

test("an invalid email address is refused before anything is sent", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  await page.goto("/forgot-password");
  await page.getByLabel("Email address").fill("not-an-email");
  // The browser's own check stops the form; the server repeats it.
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toHaveCount(0);
  expect(await page.getByLabel("Email address").evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
});

test("an unknown email gets the same answer and no email is sent", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  const nobody = `nobody-${Date.now()}@example.test`;
  await requestLink(page, nobody);
  await page.waitForTimeout(3000);
  expect(await mailsTo(nobody)).toHaveLength(0);
});

test("full reset: email link, password rules, new password works, old one does not, other sessions end", async ({ browser }) => {
  // Someone already signed in elsewhere with the old password.
  const other = await (await freshContext(browser)).newPage();
  await signIn(other, email!, password);
  await other.waitForURL((u) => !u.pathname.startsWith("/login"));

  const page = await (await freshContext(browser)).newPage();
  const before = (await mailsTo(email!)).length;
  await requestLink(page, email!);
  const text = await waitForMail(email!, before, /Reset your PMC CRM password/);
  expect(text).toMatch(/expires in 30 minutes/);
  const link = linkIn(text);

  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await expect(page.getByText(email!)).toBeVisible();
  const pw1 = page.getByLabel("New password", { exact: true });
  const pw2 = page.getByLabel("Confirm new password");
  const save = page.getByRole("button", { name: "Set new password" });

  // Passwords that do not match.
  await pw1.fill(newPassword("one"));
  await pw2.fill(newPassword("two"));
  await save.click();
  await expect(page.getByText("The passwords do not match")).toBeVisible();

  // Too repetitive (the browser accepts the length; the server checks the rules).
  await pw1.fill("aaaaaaaaaaaaaaaa");
  await pw2.fill("aaaaaaaaaaaaaaaa");
  await save.click();
  await expect(page.getByText("Use a less repetitive password")).toBeVisible();

  // The current password again.
  await pw1.fill(password);
  await pw2.fill(password);
  await save.click();
  await expect(page.getByText("Choose a password you have not used for this account")).toBeVisible();

  // A good one.
  const fresh = newPassword("ok");
  await pw1.fill(fresh);
  await pw2.fill(fresh);
  await save.click();
  await expect(page).toHaveURL(/\/login\?reset=done$/);
  await expect(page.getByRole("status")).toContainText("Your password has been changed. Sign in with your new password.");

  // The old password no longer works; the new one does.
  await signIn(page, email!, password);
  await expect(page.getByText("The email or password is incorrect.")).toBeVisible();
  await signIn(page, email!, fresh);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  const old = password;
  password = fresh;

  // The other device was signed out.
  await other.reload();
  await expect(other).toHaveURL(/\/login/);

  // A notice went to the account's address.
  await waitForMail(email!, before + 1, /Your PMC CRM password was changed/);

  // The link works once only.
  const again = await (await freshContext(browser)).newPage();
  await again.goto(link);
  await expect(again.getByRole("heading", { name: "Link expired" })).toBeVisible();
  await expect(again.getByRole("link", { name: "Ask for a new link" })).toBeVisible();
  expect(old).not.toBe(password);
});

test("asking again replaces the earlier link", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  const n0 = (await mailsTo(email!)).length;
  await requestLink(page, email!);
  const first = linkIn(await waitForMail(email!, n0, /Reset your PMC CRM password/));
  const n1 = (await mailsTo(email!)).length;
  await requestLink(page, email!);
  const second = linkIn(await waitForMail(email!, n1, /Reset your PMC CRM password/));
  expect(second).not.toBe(first);

  await page.goto(first);
  await expect(page.getByRole("heading", { name: "Link expired" })).toBeVisible();
  await page.goto(second);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
});

test("made-up and malformed links are refused", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  for (const token of ["", "abc", "A".repeat(43), "<script>alert(1)</script>", "' or 1=1 --"]) {
    await page.goto(`/reset-password?token=${encodeURIComponent(token)}`);
    await expect(page.getByRole("heading", { name: "Link expired" })).toBeVisible();
  }
});

test("the reset pages work without signing in and are hidden from search engines' referrers", async ({ browser }) => {
  const ctx = await freshContext(browser);
  for (const path of ["/forgot-password", "/reset-password?token=x"]) {
    const r = await ctx.request.get(path, { maxRedirects: 0 });
    expect(r.status(), path).toBe(200);
  }
  const page = await ctx.newPage();
  await page.goto("/reset-password?token=x");
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
});

test("an account gets at most 3 reset emails an hour; the answer stays the same", async ({ browser }) => {
  const before = (await mailsTo(limitEmail!)).length;
  for (let i = 0; i < 4; i++) {
    const page = await (await freshContext(browser)).newPage();
    await requestLink(page, limitEmail!);
    await page.close();
  }
  await expect.poll(async () => (await mailsTo(limitEmail!)).length - before, { timeout: 30_000 }).toBe(3);
  await new Promise((r) => setTimeout(r, 3000));
  expect((await mailsTo(limitEmail!)).length - before).toBe(3);
});

test("one network address can ask for at most 5 links in 15 minutes", async ({ browser }) => {
  const page = await (await freshContext(browser)).newPage();
  for (let i = 0; i < 5; i++) await requestLink(page, `limit-${i}-${Date.now()}@example.test`);
  await page.getByLabel("Email address").fill(`limit-6-${Date.now()}@example.test`);
  await page.getByRole("button", { name: /Send/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Too many reset requests from this network" })).toBeVisible();
});

test("the pages fit a phone screen", async ({ browser }) => {
  const page = await (await freshContext(browser, { viewport: { width: 375, height: 740 } })).newPage();
  for (const path of ["/login", "/forgot-password", "/reset-password?token=x"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
});
