import { expect, test, type Locator, type Page } from "@playwright/test";
import { DEMO_ACCOUNTS } from "./fixtures";

const SIGN_IN_BACKOFF_MS = 11_000;
const MAX_SIGN_IN_ATTEMPTS = 5;

/**
 * Signs the guest in through the API for this test alone.
 *
 * Signing out deletes the session server-side, so the sign-out spec must not
 * run on the shared storage state: every later spec that reuses guest.json
 * would inherit a dead session. A per-test session keeps the shared state
 * intact. `/sign-in/email` is rate-limited (the setup project spends from the
 * same budget), so a 429 waits for the window to roll over.
 */
async function signInGuest(page: Page): Promise<void> {
  const account = DEMO_ACCOUNTS.guest;
  let response = await page.request.post("/api/auth/sign-in/email", { data: account });
  for (let attempt = 1; attempt < MAX_SIGN_IN_ATTEMPTS && response.status() === 429; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, SIGN_IN_BACKOFF_MS));
    response = await page.request.post("/api/auth/sign-in/email", { data: account });
  }
  expect(response.ok(), `guest sign-in failed: ${response.status()}`).toBeTruthy();
}

/**
 * Public authentication surface: the sign-in and sign-up forms, their
 * client-side validation, the links between them, and the sign-out path.
 *
 * The form submits below fail validation first, so no credential form ever
 * reaches Better Auth. The sign-out path is the exception: it signs the guest
 * in through the API so it can destroy a session of its own instead of the
 * shared storage state.
 */

/**
 * The auth forms start inside a disabled fieldset until React hydrates.
 * Waiting for the form's submit button keeps the next interaction from
 * racing hydration (a click during that window can lose the navigation).
 * The header also renders a "Sign in" control, so the form is scoped to
 * `main` to keep the locator unambiguous.
 */
async function waitForForm(page: Page, submitName: string): Promise<Locator> {
  const submit = page.getByRole("main").getByRole("button", { name: submitName, exact: true });
  await expect(submit).toBeEnabled({ timeout: 45_000 });
  return submit;
}

test.describe("sign-in", () => {
  test("renders the heading, credential fields and submit button", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    await waitForForm(page, "Sign in");
  });

  test("validates the email format and the password before submitting", async ({ page }) => {
    await page.goto("/auth/sign-in");
    const submit = await waitForForm(page, "Sign in");

    await page.getByLabel("Email").fill("not-an-email");
    await page.getByLabel("Password", { exact: true }).fill("password123");
    await submit.click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByLabel("Email").fill("someone@example.com");
    await page.getByLabel("Password", { exact: true }).fill("");
    await submit.click();
    await expect(page.getByText("Enter your password.")).toBeVisible();

    await page.getByLabel("Password", { exact: true }).fill("short");
    await submit.click();
    await expect(page.getByText("Password must be at least 8 characters.")).toBeVisible();
  });

  test("links to sign-up and password recovery", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await waitForForm(page, "Sign in");

    await page.getByRole("link", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page).toHaveURL(/\/auth\/sign-up$/);

    await page.goto("/auth/sign-in");
    await waitForForm(page, "Sign in");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Forgot password" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  });

  test("offers the OAuth providers this deployment shows", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await expect(page.getByRole("button", { name: "Google" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Apple" })).toBeVisible();
  });
});

test.describe("sign-up", () => {
  test("renders and validates the account fields", async ({ page }) => {
    await page.goto("/auth/sign-up");
    await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible();
    await expect(page.getByLabel("Name")).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();

    const submit = await waitForForm(page, "Create account");
    await submit.click();
    await expect(page.getByText("Enter your name.")).toBeVisible();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Enter your password.")).toBeVisible();

    await page.getByLabel("Name").fill("Demo User");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await submit.click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Password must be at least 8 characters.")).toBeVisible();
  });
});

test.describe("sign-out", () => {
  test("signs out from the user menu and leaves /dashboard protected", async ({ page }) => {
    await signInGuest(page);
    await page.goto("/dashboard");
    const userMenu = page.getByRole("button", { name: "User menu" });
    await expect(userMenu).toBeVisible({ timeout: 45_000 });

    await userMenu.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    // The shell signs out and returns to the landing page; the account menu
    // disappears because there is no session left.
    await page.waitForURL((url) => url.pathname === "/", { timeout: 45_000 });
    await expect(page.getByRole("button", { name: "User menu" })).toHaveCount(0);

    await page.goto("/dashboard");
    // The guard returns the visitor to sign-in with the requested path so a
    // successful sign-in can resume at /dashboard.
    await expect(page).toHaveURL(/\/auth\/sign-in\?redirect=%2Fdashboard$/, { timeout: 45_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  });
});
