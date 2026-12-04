import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { hashPassword } from "../../src/lib/auth/password";

/**
 * Full account journey on an EMPTY throwaway database (see README.md).
 * Runs in order: later steps rely on the accounts made by earlier ones.
 */
test.describe.configure({ mode: "serial" });

const dbUrl = process.env.E2E_DATABASE_URL;
const admin = { name: "Test Admin", email: "admin@e2e.test", password: "river lamp orange sky" };
const newPassword = "violet harbour cinema tree";
const agent = { name: "Test Agent", email: "agent@e2e.test", password: "copper meadow quiet bell" };

// 1x1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function signIn(page: Page, email: string, password: string, expectSuccess = true) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (expectSuccess) await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

test.beforeAll(async () => {
  test.skip(!dbUrl, "Set E2E_DATABASE_URL to a throwaway database");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const { rows } = await db.query("select count(*)::int as n from users");
  await db.end();
  if (rows[0].n !== 0) throw new Error("E2E database must start with no users");
});

test("first run: signed-out users go to setup, which creates the Super Admin", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel("Full name").fill(admin.name);
  await page.getByLabel("Email address").fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByLabel("Confirm password").fill(admin.password);
  await page.getByRole("button", { name: "Create account and sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // Setup is closed once an account exists.
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/(login|dashboard)$/);
});

test("header shows the signed-in user's details and menu", async ({ page }) => {
  await signIn(page, admin.email, admin.password);
  await expect(page).toHaveURL(/\/dashboard$/);

  const trigger = page.getByRole("button", { name: `Account menu for ${admin.name}` });
  await expect(trigger).toContainText("TA");
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu).toBeVisible();
  await expect(menu).toContainText(admin.name);
  await expect(menu).toContainText(admin.email);
  await expect(menu).toContainText("Super Admin");
  for (const item of ["Profile information", "My account", "Change password", "Log out"]) {
    await expect(menu.getByRole("menuitem", { name: item })).toBeVisible();
  }

  // Closes on outside click and on Escape.
  await page.getByRole("main").click({ position: { x: 5, y: 5 } });
  await expect(menu).toBeHidden();
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // Gear opens Settings, showing admin-only sections for a Super Admin.
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page).toHaveURL(/\/settings\/profile$/);
  const nav = page.getByRole("navigation", { name: "Settings" });
  await expect(nav.getByRole("link", { name: /General settings/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /System preferences/ })).toBeVisible();
});

test("profile: name and picture can be changed", async ({ page }) => {
  await signIn(page, admin.email, admin.password);
  await page.goto("/settings/profile");
  await page.getByLabel("Full name").fill("Tess Admin");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Account menu for Tess Admin" })).toBeVisible();

  await page.getByLabel("Choose profile picture").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("status").filter({ hasText: "Profile picture updated" })).toBeVisible();
  const img = page.getByRole("button", { name: /Account menu/ }).getByRole("img");
  await expect(img).toBeVisible();
  const res = await page.request.get((await img.getAttribute("src"))!);
  expect(res.status()).toBe(200);

  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile picture removed" })).toBeVisible();
});

test("settings: notifications, general and system preferences save", async ({ page }) => {
  await signIn(page, admin.email, admin.password);

  await page.goto("/settings/notifications");
  await page.getByRole("switch", { name: "A lead is assigned to me" }).uncheck({ force: true });
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.getByRole("status").filter({ hasText: "saved" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "A lead is assigned to me" })).not.toBeChecked();

  await page.goto("/settings/general");
  await page.getByLabel("Monday closes").fill("18:30");
  await page.getByRole("button", { name: "Save general settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "General settings saved" })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Monday closes")).toHaveValue("18:30");

  await page.goto("/settings/system");
  await page.getByLabel("Callback deadline").fill("90");
  await page.getByLabel("Call transcripts").selectOption("temporary");
  await page.getByRole("button", { name: "Save system preferences" }).click();
  await expect(page.getByText("Needs an approved retention period")).toBeVisible();
  await page.getByLabel("Call transcripts").selectOption("none");
  await page.getByRole("button", { name: "Save system preferences" }).click();
  await expect(page.getByRole("status").filter({ hasText: "System preferences saved" })).toBeVisible();
  // The rejected first attempt must not have wiped the other edits.
  await page.reload();
  await expect(page.getByLabel("Callback deadline")).toHaveValue("90");
});

test("password change signs out other devices; logout ends the session", async ({ page, browser }) => {
  // A second "device".
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signIn(otherPage, admin.email, admin.password);
  await expect(otherPage).toHaveURL(/\/dashboard$/);

  await signIn(page, admin.email, admin.password);
  await page.goto("/settings/password");
  await page.getByLabel("Current password").fill("wrong password here");
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your current password is not correct")).toBeVisible();

  await page.getByLabel("Current password").fill(admin.password);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status").filter({ hasText: /signed out on \d+ other devices?/ })).toBeVisible();

  await otherPage.goto("/settings/profile");
  await expect(otherPage).toHaveURL(/\/login/);
  await other.close();

  // Log out, then replaying the old cookie must not work.
  const cookie = (await page.context().cookies()).find((c) => c.name === "pmc_session")!;
  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.context().addCookies([cookie]);
  await page.goto("/settings/account");
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, admin.email, newPassword);
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("an agent sees only their own settings sections", async ({ page }) => {
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const { rows } = await db.query(
    "insert into users (email, name) values ($1, $2) returning id",
    [agent.email, agent.name],
  );
  await db.query("insert into user_credentials (user_id, password_hash) values ($1, $2)", [rows[0].id, await hashPassword(agent.password)]);
  await db.query("insert into user_roles (user_id, role_id) select $1, id from roles where key = 'agent'", [rows[0].id]);
  await db.end();

  await signIn(page, agent.email, agent.password);
  await page.goto("/settings/profile");
  const nav = page.getByRole("navigation", { name: "Settings" });
  await expect(nav.getByRole("link", { name: /Notifications/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /General settings/ })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: /System preferences/ })).toHaveCount(0);
  await expect(page.getByLabel("Email address")).toBeDisabled();

  await page.goto("/settings/system");
  await expect(page.getByText("You do not have access to this section")).toBeVisible();

  await page.goto("/settings/notifications");
  await expect(page.getByRole("switch", { name: "A callback in my team passes its deadline" })).toHaveCount(0);
});

test("wrong passwords lock the account", async ({ page }) => {
  for (let i = 0; i < 5; i++) {
    await signIn(page, agent.email, "not the right password", false);
    await expect(page.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
  }
  await signIn(page, agent.email, agent.password, false);
  await expect(page.getByRole("alert").filter({ hasText: "Too many failed attempts" })).toBeVisible();
});
