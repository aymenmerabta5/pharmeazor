import { expect, storageStatePath, test } from "./fixtures";

/**
 * The dashboard and assistant screens for each demo role, including the route
 * guard an anonymous visitor meets, the plan boundary the assistant shows to an
 * unsubscribed account, and the composer states.
 *
 * The composer is only inspected, never submitted: a real question would call
 * the model provider.
 */

test.describe("access redirects", () => {
  for (const route of ["/dashboard", "/agent", "/billing", "/settings", "/admin"]) {
    test(`anonymous ${route} redirects to the landing screen`, async ({ page }) => {
      await page.goto(route);
      await expect(page).toHaveURL(/localhost:19000\/$/, { timeout: 45_000 });
      await expect(page.getByRole("heading", { name: /Verify medicines/ })).toBeVisible();
    });
  }
});

test.describe("dashboard as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("renders the profile card and quick actions without the admin overview", async ({
    page,
  }) => {
    await page.goto("/dashboard");

    await expect(
      page.getByText("Your account, your workspace, and the tools to keep moving."),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect(page.getByText("Unsubscribed Pharmacist")).toBeVisible();
    await expect(page.getByText("guest@pharmeazor.local")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Quick actions" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit profile" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Security & 2FA" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage billing" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(page.getByText("Workspace overview")).toHaveCount(0);
    // A regular account never gets the administrator shortcut.
    await expect(page.getByText("Admin", { exact: true })).toHaveCount(0);
  });
});

test.describe("dashboard as admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("shows the administrator overview with its reporting ranges", async ({ page }) => {
    await page.goto("/dashboard");

    await expect(page.getByText("Workspace overview")).toBeVisible();
    await expect(page.getByText("Administrator", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Admin", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Users, subscriptions, revenue, and assistant usage across the platform."),
    ).toBeVisible();
    const range7 = page.getByRole("tab", { name: "7 days" });
    const range30 = page.getByRole("tab", { name: "30 days" });
    await expect(range7).toBeVisible();
    await expect(range30).toBeVisible();
    await expect(page.getByRole("tab", { name: "90 days" })).toBeVisible();
    await expect(page.getByText("Total users")).toBeVisible();
    await expect(page.getByText("Subscriptions by status")).toBeVisible();
    // The overview opens on the 30-day range; switching moves the selection
    // and drives the shared overview route with the new period.
    await expect(range30).toHaveClass(/ui-selected/);
    await expect(range7).not.toHaveClass(/ui-selected/);
    const sevenDayRequest = page.waitForRequest((request) =>
      request.url().includes("/api/admin/overview?days=7"),
    );
    await range7.click();
    await sevenDayRequest;
    await expect(range7).toHaveClass(/ui-selected/);
    await expect(range30).not.toHaveClass(/ui-selected/);
  });
});

test.describe("dashboard with a failing session request", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("shows a retryable session error instead of signing the visitor out", async ({ page }) => {
    const sessionRequest = (url: URL) => url.pathname === "/api/auth/get-session";
    await page.route(sessionRequest, (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: "{}" }),
    );

    await page.goto("/dashboard");
    await expect(page.getByText("Something went wrong")).toBeVisible();
    await expect(page.getByText("An unexpected error occurred. You can try again.")).toBeVisible();
    const retry = page.getByRole("button", { name: "Retry" });
    await expect(retry).toBeVisible();

    // The stored session is still valid; only the request failed.
    await page.unroute(sessionRequest);
    await retry.click();
    await expect(page.getByText("guest@pharmeazor.local")).toBeVisible();
  });
});

test.describe("dashboard as admin with non-retryable overview errors", () => {
  test.use({ storageState: storageStatePath("admin") });

  const anyOverview = (url: URL) => url.pathname === "/api/admin/overview";

  test("offers sign-in instead of Retry on 401", async ({ page }) => {
    await page.route(anyOverview, (route) =>
      route.fulfill({ status: 401, contentType: "application/json", body: "{}" }),
    );
    await page.goto("/dashboard");

    await expect(page.getByText("The overview could not be loaded.")).toBeVisible();
    await expect(page.getByText("Sign in", { exact: true })).toBeVisible();
    await expect(page.getByText("Retry", { exact: true })).toHaveCount(0);
  });

  test("shows no action on 403", async ({ page }) => {
    await page.route(anyOverview, (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: "{}" }),
    );
    await page.goto("/dashboard");

    await expect(page.getByText("The overview could not be loaded.")).toBeVisible();
    await expect(page.getByText("Retry", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Sign in", { exact: true })).toHaveCount(0);
  });
});

test.describe("dashboard as admin with a malformed overview payload", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("shows the error instead of crashing and recovers on Retry", async ({ page }) => {
    let malformed = true;
    await page.route(
      (url: URL) => url.pathname === "/api/admin/overview",
      async (route) => {
        if (malformed) {
          // HTTP 200 with a structurally invalid body: the parser rejects it
          // before any chart reads a missing field.
          await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
          return;
        }
        await route.continue();
      },
    );

    await page.goto("/dashboard");
    await expect(page.getByText("The overview could not be loaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

    malformed = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Total users")).toBeVisible();
  });
});

test.describe("assistant as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("shows the plan boundary instead of the composer", async ({ page }) => {
    await page.goto("/agent");

    await expect(page.getByRole("heading", { name: "Upgrade to Pro" })).toBeVisible();
    await expect(page.getByText("More questions, full source history and exports.")).toBeVisible();
    await expect(page.getByText("Free plan")).toBeVisible();
    await expect(page.getByLabel("Ask Pharmeazor")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);

    await page.getByRole("button", { name: "See plans" }).click();
    await expect(page).toHaveURL(/\/billing$/);
  });
});

test.describe("assistant as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("renders the empty conversation and an enabled composer for a live plan", async ({
    page,
  }) => {
    await page.goto("/agent");

    await expect(page.getByText("Pro plan")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Pharmeazor assistant" })).toBeVisible();
    await expect(
      page.getByText("Ask about a drug, an interaction, or a registered equivalent."),
    ).toBeVisible();
    await expect(page.getByText("Try asking")).toBeVisible();
    await expect(page.getByText("Interactions", { exact: true })).toBeVisible();

    const composer = page.getByLabel("Ask Pharmeazor");
    await expect(composer).toBeVisible();
    await expect(composer).toHaveAttribute(
      "placeholder",
      "Ask about a drug, an interaction, an equivalent…",
    );

    const send = page.getByRole("button", { name: "Send" });
    await expect(send).toBeDisabled();
    await composer.fill("What is the maximum dose of paracetamol?");
    await expect(send).toBeEnabled();
    await composer.fill("");
    await expect(send).toBeDisabled();
  });
});

test.describe("assistant as admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("an administrator is sponsored and keeps the composer", async ({ page }) => {
    await page.goto("/agent");

    await expect(page.getByText("Sponsored plan")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Pharmeazor assistant" })).toBeVisible();
    await expect(page.getByLabel("Ask Pharmeazor")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
