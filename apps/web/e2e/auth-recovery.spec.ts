import { expect, test } from "@playwright/test";

/**
 * Recovery and email-flow screens reached from the auth surface. Every test
 * stops at validation or an empty state: the development server has no
 * deliverable mailbox, so no email is actually requested.
 */

test.describe("forgot password", () => {
  test("validates the email and links back to sign-in", async ({ page }) => {
    await page.goto("/auth/forgot-password");
    await expect(page.getByRole("heading", { level: 1, name: "Forgot password" })).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();

    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});

test.describe("magic link", () => {
  test("renders and validates the email", async ({ page }) => {
    await page.goto("/auth/magic-link");
    await expect(page.getByRole("heading", { level: 1, name: "Magic link" })).toBeVisible();
    await expect(page.getByText("Request a secure one-time sign-in link.")).toBeVisible();

    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});

test.describe("reset password", () => {
  test("without a token it shows the invalid-link state", async ({ page }) => {
    await page.goto("/auth/reset-password");
    await expect(page.getByRole("heading", { level: 1, name: "Reset password" })).toBeVisible();
    await expect(page.getByText("Invalid link", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Missing reset token. Use the link from your email."),
    ).toBeVisible();
    await expect(
      page.getByText("The reset link is missing or expired. Request a new one."),
    ).toBeVisible();
    await expect(page.getByLabel("New password")).toHaveCount(0);

    await page.getByRole("button", { name: "Request new link" }).click();
    await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  });

  test("with an expired token it explains the link is invalid", async ({ page }) => {
    await page.goto("/auth/reset-password?error=INVALID_TOKEN");
    await expect(page.getByText("Invalid link", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Invalid or expired reset link. Please request a new one."),
    ).toBeVisible();
  });
});

test("verify email renders its prompt for an anonymous visitor", async ({ page }) => {
  await page.goto("/auth/verify-email");
  await expect(page.getByRole("heading", { level: 1, name: "Verify email" })).toBeVisible();
  await expect(
    page.getByText(
      "Check your inbox and verify your email before signing in. Request another link below if needed.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send link" })).toBeVisible();
});

test.describe("two-factor", () => {
  test("an anonymous visitor only sees the challenge prompt", async ({ page }) => {
    // Unlike /dashboard, /2fa has no session guard: an anonymous visitor gets
    // the challenge form, and a challenge cannot succeed without a pending
    // Better Auth sign-in. Assert that prompt and its sign-in escape hatch
    // instead of a redirect the route does not perform.
    await page.goto("/2fa");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Two-factor authentication",
      }),
    ).toBeVisible();
    await expect(page.getByLabel("Authentication code")).toBeVisible();

    await page.getByRole("button", { name: "Verify and continue" }).click();
    await expect(page.getByText("Enter a 6-digit code.")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});
