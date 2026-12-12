import { expect, test } from "./fixtures";

/**
 * The authentication screens: rendering, client-side validation, and the
 * links between them.
 *
 * Valid credentials are never submitted here. The forms carry a Turnstile
 * challenge and Better Auth rate-limits `/sign-in/email`; the setup project
 * owns the one real sign-in per role. Every submit below fails validation
 * first, so no authentication request leaves the browser.
 */

test.describe("sign in", () => {
  test("renders the heading, providers, credential fields and recovery links", async ({ page }) => {
    await page.goto("/auth/sign-in");

    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByText("Continue to your workspace.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Google" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Apple" })).toBeVisible();
    await expect(page.getByRole("button", { name: "GitHub" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();

    await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Magic link" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Resend verification email" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to home" })).toBeVisible();
  });

  test("validates the email format and the password length before submitting", async ({ page }) => {
    await page.goto("/auth/sign-in");
    const submit = page.getByRole("button", { name: "Sign in", exact: true });
    await expect(submit).toBeVisible();

    await submit.click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Enter your password.")).toBeVisible();

    await page.getByLabel("Email").fill("not-an-email");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await submit.click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Password must be at least 8 characters.")).toBeVisible();
  });

  test("the create-account link opens sign-up", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await page.getByRole("link", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-up$/);
    await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
  });

  test("the forgot-password link opens password recovery", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL(/\/auth\/forgot-password$/);
    await expect(page.getByRole("heading", { name: "Forgot password" })).toBeVisible();
  });

  test("the magic-link link opens the magic-link form", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await page.getByRole("link", { name: "Magic link" }).click();
    await expect(page).toHaveURL(/\/auth\/magic-link$/);
    await expect(page.getByRole("heading", { name: "Magic link" })).toBeVisible();
  });

  test("the verify-email link opens email verification", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await page.getByRole("link", { name: "Resend verification email" }).click();
    await expect(page).toHaveURL(/\/auth\/verify-email$/);
    await expect(page.getByRole("heading", { name: "Verify email" })).toBeVisible();
  });
});

test.describe("sign up", () => {
  test("renders and validates the name, email and password", async ({ page }) => {
    await page.goto("/auth/sign-up");

    await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
    await expect(page.getByText("Create an account and make this workspace yours.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Google" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Apple" })).toBeVisible();
    await expect(page.getByRole("button", { name: "GitHub" })).toBeVisible();
    await expect(page.getByLabel("Name")).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();

    const submit = page.getByRole("button", { name: "Create account", exact: true });
    await submit.click();
    await expect(page.getByText("Enter your name.")).toBeVisible();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Enter your password.")).toBeVisible();

    await page.getByLabel("Name").fill("A");
    await page.getByLabel("Email").fill("still-not-an-email");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await submit.click();
    await expect(page.getByText("Name must be at least 2 characters.")).toBeVisible();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Password must be at least 8 characters.")).toBeVisible();
  });

  test("links back to sign-in", async ({ page }) => {
    await page.goto("/auth/sign-up");
    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});

test.describe("forgot password", () => {
  test("renders, validates the email, and links back to sign-in", async ({ page }) => {
    await page.goto("/auth/forgot-password");

    await expect(page.getByRole("heading", { name: "Forgot password" })).toBeVisible();
    await expect(
      page.getByText(
        "Enter your email and we will send you a reset link. The link expires in 1 hour and can only be used once.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});

test.describe("magic link and email verification", () => {
  test("magic link renders and validates its email", async ({ page }) => {
    await page.goto("/auth/magic-link");

    await expect(page.getByText("Email security")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Magic link" })).toBeVisible();
    await expect(page.getByText("Request a secure one-time sign-in link.")).toBeVisible();
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });

  test("verify email renders and validates its email", async ({ page }) => {
    await page.goto("/auth/verify-email");

    await expect(page.getByRole("heading", { name: "Verify email" })).toBeVisible();
    await expect(
      page.getByText(
        "Check your inbox and verify your email before signing in. Request another link below if needed.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});

test.describe("reset password", () => {
  test("without a token it explains the missing link and offers a new one", async ({ page }) => {
    await page.goto("/auth/reset-password");

    await expect(page.getByRole("heading", { name: "Reset password" })).toBeVisible();
    await expect(
      page.getByText("Missing reset token. Use the link from your email."),
    ).toBeVisible();
    await expect(page.getByLabel("New password")).toHaveCount(0);

    await page.getByRole("link", { name: "Request new link" }).click();
    await expect(page).toHaveURL(/\/auth\/forgot-password$/);
    await expect(page.getByRole("heading", { name: "Forgot password" })).toBeVisible();
  });
});

test.describe("two-factor challenge", () => {
  test("validates the code and switches between authenticator and backup code", async ({
    page,
  }) => {
    await page.goto("/2fa");

    await expect(page.getByRole("heading", { name: "Two-factor authentication" })).toBeVisible();
    await expect(
      page.getByText("Enter the six-digit code from your authenticator app."),
    ).toBeVisible();
    await expect(page.getByLabel("Authentication code")).toBeVisible();

    await page.getByRole("button", { name: "Verify and continue" }).click();
    await expect(page.getByText("Enter a 6-digit code.")).toBeVisible();

    await page.getByRole("button", { name: "Use a backup code" }).click();
    await expect(page.getByLabel("Backup code")).toBeVisible();
    await expect(page.getByRole("button", { name: "Use an authenticator code" })).toBeVisible();
    await page.getByRole("button", { name: "Verify and continue" }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter one of your unused backup codes.");

    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
  });
});
