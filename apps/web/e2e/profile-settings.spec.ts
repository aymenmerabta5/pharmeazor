import { expect, test, type Page } from "@playwright/test";
import { DEMO_ACCOUNTS, storageStatePath } from "./fixtures";
import { expectSignedInSurface } from "./session";

// One dev server and one IP serve the whole suite, and Better Auth rate-limits
// the session reads every page performs. A saturated window can outlast the
// default 60s timeout, so give each test a longer budget.
test.beforeEach(() => {
  test.slow();
});

/**
 * Account surfaces for the subscriber demo account.
 *
 * `/profile` is the identity overview (hero, quick links, account details);
 * the editable account forms live in `/settings`, so both routes are covered
 * here. Nothing in this file changes the seeded account permanently: the name
 * edit is restored in a `finally` block, and the theme is restored to the
 * preference it found.
 */
/**
 * The signed-in account behind the storage state.
 *
 * `/api/auth/get-session` shares Better Auth's per-IP rate limit with every
 * other auth request the suite makes, so an immediate call can answer 429.
 * Wait for the window to roll over before treating the response as an error.
 */
async function currentUser(page: Page): Promise<{ name: string; email: string; role?: string }> {
  let response = await page.request.get("/api/auth/get-session");
  for (let attempt = 0; attempt < 6 && response.status() === 429; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 11_000));
    response = await page.request.get("/api/auth/get-session");
  }
  expect(response.ok(), "the signed-in session must be readable").toBeTruthy();
  const payload = (await response.json()) as {
    user?: { name?: string; email?: string; role?: string };
  } | null;
  expect(payload?.user, "storage state must carry a valid session").toBeTruthy();
  return {
    name: payload?.user?.name ?? "",
    email: payload?.user?.email ?? "",
    role: payload?.user?.role,
  };
}

/** A settings card, identified by the heading it owns. */
function settingsCard(page: Page, heading: string) {
  return page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole("heading", { name: heading, level: 2 }) });
}

/** The theme toggle is disabled until the header hydrates, so it marks readiness. */
async function waitForHydration(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();
}

test.describe("profile and settings as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("profile overview shows identity, account details and quick links", async ({ page }) => {
    await page.goto("/profile");
    await waitForHydration(page);
    await expectSignedInSurface(page, page.getByRole("heading", { name: "Profile", level: 1 }));
    const user = await currentUser(page);
    expect(user.email).toBe(DEMO_ACCOUNTS.subscriber.email);

    await expect(page.getByText("Account", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: user.name, level: 2 })).toBeVisible();
    await expect(page.getByText(user.email, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Member", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();

    await expect(page.getByRole("heading", { name: "Quick links" })).toBeVisible();
    for (const href of [
      "/dashboard",
      "/agent",
      "/settings/billing",
      "/settings",
      "/settings/workspace",
    ]) {
      await expect(page.locator(`a[href="${href}"]`).first()).toBeVisible();
    }

    await expect(page.getByRole("heading", { name: "Account details" })).toBeVisible();
    await expect(page.getByText("Email status", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

    // The hero's edit action opens the editable settings surface.
    await page.getByRole("button", { name: "Edit profile" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  });

  test("settings hub renders every account section and the delete dialog", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(
      page.getByText("Manage account, security, sessions, and workspace preferences."),
    ).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Settings" });
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Billing" })).toHaveAttribute(
      "href",
      "/settings/billing",
    );
    await expect(nav.getByRole("link", { name: "Workspace" })).toHaveAttribute(
      "href",
      "/settings/workspace",
    );

    const profile = settingsCard(page, "Profile");
    await expect(profile.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
    await expect(profile.getByRole("button", { name: "Update profile" })).toBeVisible();

    const password = settingsCard(page, "Change password");
    await expect(password.getByLabel("Current password")).toBeVisible();
    await expect(password.getByLabel("New password")).toBeVisible();
    await expect(password.getByRole("button", { name: "Update password" })).toBeVisible();

    const twoFactor = settingsCard(page, "Two-factor authentication");
    await expect(twoFactor.getByText("disabled", { exact: true })).toBeVisible();
    await expect(twoFactor.getByLabel("Password", { exact: true })).toBeVisible();
    await expect(twoFactor.getByRole("button", { name: "Enable 2FA" })).toBeVisible();

    const passkeys = settingsCard(page, "Passkeys");
    await expect(
      passkeys.getByRole("textbox", { name: "Passkey name", exact: true }),
    ).toBeVisible();
    await expect(passkeys.getByRole("button", { name: "Register passkey" })).toBeVisible();

    const sessions = settingsCard(page, "Active sessions");
    await expect(sessions.getByRole("button", { name: "Refresh" })).toBeVisible();
    await expect(sessions.getByRole("button", { name: "Revoke others" })).toBeVisible();
    await expect(sessions.getByText("current", { exact: true })).toBeVisible();

    // The deletion dialog opens and closes without submitting anything.
    const danger = settingsCard(page, "Danger zone");
    await danger.getByRole("button", { name: "Delete account" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete account?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Confirm with password")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Confirm delete" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  test("settings navigation reaches billing and workspace", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    const nav = page.getByRole("navigation", { name: "Settings" });

    await nav.getByRole("link", { name: "Billing" }).click();
    // The first client navigation compiles the target route on demand in dev.
    await expect(page).toHaveURL(/\/settings\/billing$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Billing", level: 2 })).toBeVisible();
    await expect(page.getByText("Available balance")).toBeVisible();

    await nav.getByRole("link", { name: "Workspace" }).click();
    await expect(page).toHaveURL(/\/settings\/workspace$/, { timeout: 30_000 });
    await expect(
      page.getByRole("heading", { name: "Organizations and teams", level: 2 }),
    ).toBeVisible();
  });

  test("profile name validates and a reversible rename is restored", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    const submit = page.getByRole("button", { name: "Update profile" });
    await expect(name).toBeVisible();
    const original = await name.inputValue();
    expect(original.length).toBeGreaterThan(0);

    // Empty and one-character names are rejected before any request is sent.
    await name.fill("");
    await submit.click();
    await expect(page.getByText("Enter your name.")).toBeVisible();

    await name.fill("X");
    await submit.click();
    await expect(page.getByText("Name must be at least 2 characters.")).toBeVisible();

    // A real, reversible edit: rename, verify it persisted, then restore.
    const temporary = `E2E ${Date.now()}`;
    try {
      const saved = page.waitForResponse(
        (response) =>
          response.url().includes("/api/auth/update-user") &&
          response.request().method() === "POST",
      );
      await name.fill(temporary);
      await submit.click();
      expect((await saved).ok()).toBeTruthy();
      await page.reload();
      await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(temporary);
    } finally {
      const restored = page.waitForResponse(
        (response) =>
          response.url().includes("/api/auth/update-user") &&
          response.request().method() === "POST",
      );
      await page.getByRole("textbox", { name: "Name", exact: true }).fill(original);
      await page.getByRole("button", { name: "Update profile" }).click();
      expect((await restored).ok()).toBeTruthy();
      await page.reload();
      await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(original);
    }
  });

  test("theme toggle flips the html class, persists on reload and restores", async ({ page }) => {
    await page.goto("/settings");
    const html = page.locator("html");
    const toggle = page.getByRole("button", { name: "Toggle theme" });
    await expect(toggle).toBeEnabled();
    const isDark = () => html.evaluate((element) => element.classList.contains("dark"));
    const startedDark = await isDark();
    const originalTheme = await page.evaluate(() => localStorage.getItem("theme"));
    try {
      await toggle.click();
      await expect.poll(isDark).toBe(!startedDark);
      await page.reload();
      await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();
      await expect.poll(isDark).toBe(!startedDark);
    } finally {
      // Leave both the DOM and the stored preference as they were found.
      await page.evaluate((value) => {
        if (value === null) localStorage.removeItem("theme");
        else localStorage.setItem("theme", value);
      }, originalTheme);
      await page.reload();
      await expect.poll(isDark).toBe(startedDark);
    }
  });

  test("two-factor entry screen renders without completing enrollment", async ({ page }) => {
    await page.goto("/2fa");
    await waitForHydration(page);
    await expect(
      page.getByRole("heading", { name: "Two-factor authentication", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("2FA", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Authentication code")).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: /Trust this device for 30 days/ }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Verify and continue" })).toBeVisible();

    // Switch to the backup-code entry and back; nothing is submitted.
    await page.getByRole("button", { name: "Use a backup code" }).click();
    await expect(page.getByLabel("Backup code")).toBeVisible();
    await page.getByRole("button", { name: "Use an authenticator code" }).click();
    await expect(page.getByLabel("Authentication code")).toBeVisible();
  });

  test("workspace hub renders the organization and team UI", async ({ page }) => {
    await page.goto("/settings/workspace");
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Organizations and teams", level: 2 }),
    ).toBeVisible();
    await expectSignedInSurface(
      page,
      page.getByText("Manage your organizations, members, teams, and invitations."),
    );

    const organizations = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByRole("heading", { name: "Organizations", level: 3 }) });
    await expect(organizations.getByText("No organizations yet")).toBeVisible();
    await expect(
      organizations.getByRole("textbox", { name: "Organization name", exact: true }),
    ).toBeVisible();
    await expect(
      organizations.getByRole("textbox", { name: "Organization slug", exact: true }),
    ).toBeVisible();
    await expect(organizations.getByRole("button", { name: "Create organization" })).toBeVisible();

    // Members, teams and invitations mount only once an organization is
    // active. The demo account has none, and creating one is not reversible in
    // this UI, so the spec asserts the empty organization state instead.
    await expect(page.getByRole("heading", { name: "Members", level: 3 })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(0);
  });
});
