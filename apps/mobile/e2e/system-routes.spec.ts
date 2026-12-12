import { expect, storageStatePath, test } from "./fixtures";

/**
 * System routes and legacy deep links on the mobile web target.
 *
 * These screens are reached by deep link rather than in-app navigation, so
 * nothing else in the suite visits them. Each test asserts the outcome a
 * person arriving on that link needs: the explanation, a working way back,
 * or — for `/wallet` — that a bookmarked tab still lands on billing.
 *
 * A valid-token share snapshot is deliberately not covered here: creating
 * one needs a live Eve session and a model turn, which this suite forbids.
 * The reachable share states (malformed and well-formed-but-missing tokens)
 * are covered in `share.spec.ts`.
 */

test.describe("system screens", () => {
  test("forbidden explains the refusal and returns home", async ({ page }) => {
    await page.goto("/forbidden");

    await expect(page.getByRole("heading", { name: "Forbidden" })).toBeVisible();
    await expect(
      page.getByText("You do not have permission to access this resource."),
    ).toBeVisible();

    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/localhost:19000\/$/);
    await expect(page.getByRole("heading", { name: /Verify medicines/ })).toBeVisible();
  });

  test("unauthorized explains the refusal and offers sign-in", async ({ page }) => {
    await page.goto("/unauthorized");

    await expect(page.getByRole("heading", { name: "Unauthorized" })).toBeVisible();
    await expect(page.getByText("Please sign in to access this resource.")).toBeVisible();

    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  test("maintenance expands administrator access with a length-gated submit", async ({ page }) => {
    await page.goto("/maintenance");

    await expect(page.getByText("503", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Down for maintenance" })).toBeVisible();
    await expect(
      page.getByText("This service is temporarily unavailable. Please try again later."),
    ).toBeVisible();

    const disclosure = page.getByRole("button", { name: "Administrator access" });
    await expect(disclosure).toBeVisible();
    await disclosure.click();

    const token = page.getByLabel("Maintenance access token");
    await expect(token).toBeVisible();
    const submit = page.getByRole("button", { name: "Continue securely" });
    await expect(submit).toBeDisabled();

    // The submit stays gated until the token is plausibly complete; it is
    // never pressed here, so the test has no server side effects.
    await token.fill("e2e-maintenance-token-0000000000");
    await expect(submit).toBeEnabled();
  });
});

test.describe("legacy deep links as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("a bookmarked wallet tab lands on the consolidated billing screen", async ({ page }) => {
    await page.goto("/wallet");

    await expect(page).toHaveURL(/\/billing$/);
    await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
  });

  test("an unknown conversation link opens a usable assistant", async ({ page }) => {
    await page.goto("/agent?c=conversation-that-does-not-exist");

    await expect(page.getByRole("heading", { name: "Pharmeazor assistant" })).toBeVisible();
    await expect(page.getByLabel("Ask Pharmeazor")).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });
});
