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
 * The dashboard is the first authenticated surface, so these specs check the
 * parts a session must always provide: who is signed in, the quick actions, and
 * (for an administrator) the platform overview with its reporting range.
 *
 * The display name is runtime data read from the account, not a fixture
 * constant: the seeded accounts may be renamed by other demo data. The spec
 * compares the page with the account's own session instead of hard-coding it.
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

/** The theme toggle is disabled until the header hydrates, so it marks readiness. */
async function waitForHydration(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();
}

/** The profile card is the only section labelled by this heading. */
function profileCard(page: Page) {
  return page.locator("section[aria-labelledby='dashboard-profile-title']");
}

test.describe("dashboard as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("renders the identity, quick actions and main sections", async ({ page }) => {
    await page.goto("/dashboard");
    await expectSignedInSurface(page, profileCard(page));
    const user = await currentUser(page);
    expect(user.email).toBe(DEMO_ACCOUNTS.guest.email);

    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
    await expect(
      page.getByText("Your account, your workspace, and the tools to keep moving."),
    ).toBeVisible();

    const profile = profileCard(page);
    await expect(profile.getByRole("heading", { name: "Profile", level: 2 })).toBeVisible();
    await expect(profile.getByText(user.name, { exact: true })).toBeVisible();
    await expect(profile.getByText(user.email, { exact: true })).toBeVisible();
    await expect(profile.getByText("User", { exact: true })).toBeVisible();
    await expect(profile.getByRole("button", { name: "Edit profile" })).toBeVisible();
    // The administrator shortcut is administrator-only.
    await expect(profile.getByRole("button", { name: "Admin", exact: true })).toHaveCount(0);

    await expect(page.getByRole("heading", { name: "Quick actions", level: 2 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Security & 2FA" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage billing" })).toBeVisible();

    // The administrator overview is not rendered for a regular account.
    await expect(page.getByRole("heading", { name: "Workspace overview" })).toHaveCount(0);
  });

  test("navigates from a dashboard card", async ({ page }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);
    const editProfile = profileCard(page).getByRole("button", { name: "Edit profile" });
    await expectSignedInSurface(page, editProfile);
    await editProfile.click();
    // The first client navigation compiles /settings on demand in dev.
    await expect(page).toHaveURL(/\/settings$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  });
});

test.describe("dashboard as admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("shows the admin overview with real values and switches the range", async ({ page }) => {
    await page.goto("/dashboard");
    const user = await currentUser(page);
    expect(user.email).toBe(DEMO_ACCOUNTS.admin.email);

    const profile = profileCard(page);
    await expect(profile.getByText(user.name, { exact: true })).toBeVisible();
    await expect(profile.getByText(user.email, { exact: true })).toBeVisible();
    await expect(profile.getByText("Administrator", { exact: true })).toBeVisible();
    await expect(profile.getByRole("button", { name: "Admin", exact: true })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Workspace overview" })).toBeVisible();
    await expect(page.getByText("Administrator", { exact: true })).toHaveCount(2);

    // Headline numbers are real values, not placeholders: the demo database
    // always holds the seeded accounts, and at least one administrator.
    const totalUsers = page.getByText("Total users", { exact: true }).locator("..");
    const totalUsersValue = totalUsers.locator("p").nth(1);
    await expect(totalUsersValue).toHaveText(/^[\d,]+$/);
    expect(
      Number((await totalUsersValue.textContent())?.replaceAll(",", "")),
    ).toBeGreaterThanOrEqual(3);
    const admins = page.getByText("Administrators", { exact: true }).locator("..");
    const adminsValue = admins.locator("p").nth(1);
    await expect(adminsValue).toHaveText(/^[\d,]+$/);
    expect(Number((await adminsValue.textContent())?.replaceAll(",", ""))).toBeGreaterThanOrEqual(
      1,
    );

    await expect(page.getByText(/^Updated /)).toBeVisible();

    // The range control drives every panel; 30 days is the server snapshot.
    const range = page.getByRole("group", { name: "Reporting period" });
    await expect(range.getByRole("button", { name: "30 days" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await range.getByRole("button", { name: "7 days" }).click();
    await expect(range.getByRole("button", { name: "7 days" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The stat hint follows the selected range once the refetch settles.
    await expect(
      page.getByText("New in period", { exact: true }).locator("..").getByText("7 days"),
    ).toBeVisible();
    await expect(page.getByText("The overview could not be loaded.")).toHaveCount(0);

    // Back to the default so the admin overview ends where it started.
    await range.getByRole("button", { name: "30 days" }).click();
    await expect(
      page.getByText("New in period", { exact: true }).locator("..").getByText("30 days"),
    ).toBeVisible();
  });
});

test.describe("dashboard as admin with a failing overview", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("shows a blocking error and recovers after Retry", async ({ page }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);
    const range = page.getByRole("group", { name: "Reporting period" });
    const sevenDayOverview = (url: URL) =>
      url.pathname === "/api/admin/overview" && url.searchParams.get("days") === "7";

    await page.route(sevenDayOverview, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Unable to load the overview" }),
      }),
    );

    // The 30-day snapshot came from the server render; the 7-day read is the
    // first client fetch and is the one that fails.
    await range.getByRole("button", { name: "7 days" }).click();
    const error = page.getByText("The overview could not be loaded.");
    await expect(error).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();

    await page.unroute(sevenDayOverview);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(error).toHaveCount(0);
    await expect(
      page.getByText("New in period", { exact: true }).locator("..").getByText("7 days"),
    ).toBeVisible();
  });
});

test.describe("dashboard as super administrator", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("renders the administrator badge and shortcut for a superAdmin session", async ({
    page,
  }) => {
    // No superAdmin demo account is seeded, so the signed-in guest's `me`
    // payload is upgraded in flight. The session itself stays the guest's;
    // this exercises the dashboard's role rendering, not server authorization.
    await page.route(
      (url) => url.pathname === "/api/rpc/me",
      async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as Record<string, unknown>;
        const payload = (body.json ?? body) as { user?: Record<string, unknown> | null };
        if (payload.user) payload.user.role = "superAdmin";
        await route.fulfill({ status: response.status(), json: body });
      },
    );

    await page.goto("/dashboard");
    const profile = profileCard(page);
    await expect(profile.getByText("Administrator", { exact: true })).toBeVisible();
    await expect(profile.getByText("superAdmin", { exact: true })).toHaveCount(0);
    await expect(profile.getByRole("button", { name: "Admin", exact: true })).toBeVisible();
  });
});

test.describe("dashboard as admin refreshing the overview", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("refreshes in place and never starts a duplicate request", async ({ page }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);

    let requests = 0;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const overviewRequest = (url: URL) => url.pathname === "/api/admin/overview";
    await page.route(overviewRequest, async (route) => {
      requests += 1;
      await gate;
      await route.continue();
    });

    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await refresh.click();
    await expect(refresh).toBeDisabled();
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    // The cached panels stay on screen; only the control reports the request.
    await expect(page.getByText("Total users")).toBeVisible();
    expect(requests).toBe(1);

    release();
    await expect(refresh).toBeEnabled();
    await expect(refresh).toHaveAttribute("aria-busy", "false");
    expect(requests).toBe(1);
    await page.unroute(overviewRequest);
  });

  test("keeps the panels and shows the non-blocking banner when the refresh fails", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);
    const overviewRequest = (url: URL) => url.pathname === "/api/admin/overview";
    await page.route(overviewRequest, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Unable to load the overview" }),
      }),
    );

    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const error = page.getByText("The overview could not be loaded.");
    await expect(error).toBeVisible();
    // A failed refresh is not a failed first load: the snapshot stays.
    await expect(page.getByText("Total users")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();

    await page.unroute(overviewRequest);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(error).toHaveCount(0);
    await expect(page.getByText("Total users")).toBeVisible();
  });
});

test.describe("dashboard as admin with a malformed overview payload", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("shows the error instead of crashing and recovers on Retry", async ({ page }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);
    const sevenDayOverview = (url: URL) =>
      url.pathname === "/api/admin/overview" && url.searchParams.get("days") === "7";
    let malformed = true;
    await page.route(sevenDayOverview, async (route) => {
      if (malformed) {
        // HTTP 200 with a structurally invalid body: the cast-free parser
        // rejects it before any chart reads a missing field.
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
        return;
      }
      await route.continue();
    });

    await page
      .getByRole("group", { name: "Reporting period" })
      .getByRole("button", { name: "7 days" })
      .click();
    const error = page.getByText("The overview could not be loaded.");
    await expect(error).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    // The dashboard shell survives the bad payload.
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();

    malformed = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(error).toHaveCount(0);
    await expect(
      page.getByText("New in period", { exact: true }).locator("..").getByText("7 days"),
    ).toBeVisible();
  });
});

test.describe("dashboard as admin with non-retryable overview errors", () => {
  test.use({ storageState: storageStatePath("admin") });

  const sevenDayOverview = (url: URL) =>
    url.pathname === "/api/admin/overview" && url.searchParams.get("days") === "7";

  test("offers sign-in instead of Retry on 401", async ({ page }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);
    await page.route(sevenDayOverview, (route) =>
      route.fulfill({ status: 401, contentType: "application/json", body: "{}" }),
    );

    await page
      .getByRole("group", { name: "Reporting period" })
      .getByRole("button", { name: "7 days" })
      .click();
    const alert = page.getByRole("alert").filter({ hasText: "The overview could not be loaded." });
    await expect(alert).toBeVisible();
    await expect(alert.getByText("Sign in")).toBeVisible();
    await expect(alert.getByText("Retry")).toHaveCount(0);
  });

  test("shows no action on 403", async ({ page }) => {
    await page.goto("/dashboard");
    await waitForHydration(page);
    await page.route(sevenDayOverview, (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: "{}" }),
    );

    await page
      .getByRole("group", { name: "Reporting period" })
      .getByRole("button", { name: "7 days" })
      .click();
    const alert = page.getByRole("alert").filter({ hasText: "The overview could not be loaded." });
    await expect(alert).toBeVisible();
    await expect(alert.getByText("Retry")).toHaveCount(0);
    await expect(alert.getByText("Sign in")).toHaveCount(0);
  });
});
