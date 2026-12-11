import { expect, test, type Page } from "@playwright/test";
import { storageStatePath } from "./fixtures";

/**
 * Access-control matrix.
 *
 * Every route guard in the app is exercised from each side of the boundary:
 * an anonymous visitor, a signed-in account without a subscription, a
 * subscriber, and an administrator. The assertions name the destination that
 * actually renders, including the redirect chains (for example, the admin
 * layout sends a subscriber to "/", and the landing page then forwards them to
 * /agent).
 */

async function expectSignIn(page: Page): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === "/auth/sign-in");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
}

async function expectLanding(page: Page): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await expect(page.locator("#landing-hero-title")).toBeVisible();
}

async function expectAgent(page: Page): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === "/agent");
  await expect(
    page.getByRole("heading", { level: 1, name: "What would you like to verify today?" }),
  ).toBeVisible({ timeout: 30_000 });
}

async function expectPricing(page: Page): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === "/pricing");
  await expect(
    page.getByRole("heading", { level: 1, name: "Verified answers, sized to your pharmacy" }),
  ).toBeVisible();
}

test.describe("anonymous visitor", () => {
  for (const path of [
    "/dashboard",
    "/profile",
    "/settings",
    "/settings/billing",
    "/settings/workspace",
    "/agent",
    "/checkout?plan=pro",
  ]) {
    test(`${path} redirects to sign-in`, async ({ page }) => {
      await page.goto(path);
      await expectSignIn(page);
    });
  }

  // These paths are protected by the proxy, which rejects a request without a
  // session cookie before the admin layout runs. The layout's own redirect to
  // "/" only applies to a signed-in non-admin.
  for (const path of ["/admin", "/admin/users", "/admin/users/create", "/admin/payments"]) {
    test(`${path} redirects an anonymous visitor to sign-in`, async ({ page }) => {
      await page.goto(path);
      await expectSignIn(page);
    });
  }

  // /2fa is intentionally not a protected path: the challenge screen renders
  // for anyone, and it is the pending sign-in ticket, not a session, that lets
  // a visitor complete it.
  test("/2fa renders the two-factor challenge", async ({ page }) => {
    await page.goto("/2fa");
    await expect(page).toHaveURL((url) => url.pathname === "/2fa");
    await expect(
      page.getByRole("heading", { level: 1, name: "Two-factor authentication" }),
    ).toBeVisible();
  });
});

test.describe("guest without a subscription", () => {
  test.use({ storageState: storageStatePath("guest") });

  for (const path of ["/admin", "/admin/users", "/admin/users/create", "/admin/payments"]) {
    test(`${path} sends a non-admin to the landing page`, async ({ page }) => {
      await page.goto(path);
      await expectLanding(page);
    });
  }

  test("/agent sends a visitor without a live subscription to pricing", async ({ page }) => {
    await page.goto("/agent");
    await expectPricing(page);
  });

  test("/dashboard renders the personal dashboard", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL((url) => url.pathname === "/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  });

  test("/checkout?plan=pro renders checkout", async ({ page }) => {
    await page.goto("/checkout?plan=pro");
    await expect(page).toHaveURL(
      (url) => url.pathname === "/checkout" && url.searchParams.get("plan") === "pro",
    );
    await expect(page.getByRole("heading", { level: 1, name: "Finish your plan" })).toBeVisible();
  });
});

test.describe("subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("/agent renders the assistant", async ({ page }) => {
    await page.goto("/agent");
    await expectAgent(page);
  });

  // The admin layout redirects to "/", and the landing page then redirects a
  // subscriber to /agent, so the browser never settles on "/".
  for (const path of ["/admin", "/admin/users"]) {
    test(`${path} sends a non-admin through the landing page to the assistant`, async ({
      page,
    }) => {
      await page.goto(path);
      await expectAgent(page);
    });
  }

  test("the landing page forwards a subscriber to the assistant", async ({ page }) => {
    await page.goto("/");
    await expectAgent(page);
  });
});

test.describe("admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("/admin redirects to user administration", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL((url) => url.pathname === "/admin/users");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  });

  test("/admin/users renders user administration", async ({ page }) => {
    await page.goto("/admin/users");
    await expect(page).toHaveURL((url) => url.pathname === "/admin/users");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  });

  test("/admin/payments renders the payment review queue", async ({ page }) => {
    await page.goto("/admin/payments");
    await expect(page).toHaveURL((url) => url.pathname === "/admin/payments");
    await expect(page.getByRole("heading", { level: 1, name: "Payment review" })).toBeVisible({
      timeout: 30_000,
    });
  });

  test("/agent renders for an admin without a subscription", async ({ page }) => {
    await page.goto("/agent");
    await expectAgent(page);
  });

  test("the landing page forwards an admin to the assistant", async ({ page }) => {
    await page.goto("/");
    await expectAgent(page);
  });
});
