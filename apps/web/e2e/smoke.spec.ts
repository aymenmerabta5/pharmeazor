import { test, expect } from "@playwright/test";

test("homepage has correct title", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Pharmeazor/);
});

test("sign-in screen renders after the locale boundary", async ({ page }) => {
  await page.goto("/auth/sign-in");
  await expect(page.getByText("Continue to your workspace.")).toBeVisible({ timeout: 15_000 });
});
