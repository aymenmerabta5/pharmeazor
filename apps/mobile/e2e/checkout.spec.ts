import { expect, storageStatePath, test, type Page } from "./fixtures";

/**
 * Checkout surfaces: the order summary, the payment rails, the prompts for a
 * signed-out visitor, and the provider return states. Mirrors the web
 * checkout spec (`apps/web/e2e/checkout.spec.ts`).
 *
 * No rail button is ever tapped: `Continue` starts a real Stripe or Chargily
 * session. The specs only assert what is offered.
 */

/** Assert the Pro checkout renders its order and every available way to pay. */
async function expectProCheckout(page: Page): Promise<void> {
  await page.goto("/checkout?plan=pro");

  await expect(page.getByRole("heading", { name: "Finish your plan" })).toBeVisible();

  // Order summary: plan name, period and the per-currency totals.
  await expect(page.getByRole("heading", { name: "Order summary" })).toBeVisible();
  await expect(page.getByText(/Pro\s*·\s*Monthly/)).toBeVisible();
  await expect(page.getByText("Total (DZD)")).toBeVisible();

  // Available payment methods.
  await expect(page.getByRole("heading", { name: "Pay with balance" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pay by card" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pay by bank transfer" })).toBeVisible();

  // A card rail is only listed when the provider is provisioned. Either at
  // least one Continue button is offered, or the UI says card payment is
  // unavailable. Both are asserted without starting a checkout.
  const continueButtons = page.getByRole("button", { name: "Continue" });
  const cardUnavailable = page.getByText(
    "Card payment is not available right now. Use your balance or a transfer instead.",
  );
  await expect(continueButtons.first().or(cardUnavailable)).toBeVisible();
}

test.describe("checkout signed out", () => {
  test("prompts to sign in instead of showing an order", async ({ page }) => {
    await page.goto("/checkout?plan=pro");

    await expect(page.getByRole("heading", { name: "Finish your plan" })).toBeVisible();
    await expect(page.getByText("Sign in required")).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
    await expect(page.getByRole("heading", { name: "Order summary" })).toHaveCount(0);
  });
});

test.describe("checkout as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("renders the Pro order summary and the available payment rails", async ({ page }) => {
    await expectProCheckout(page);
  });

  test("an unknown plan offers the way back to the plans", async ({ page }) => {
    await page.goto("/checkout?plan=does-not-exist");

    // The page title and the summary card both carry this heading text.
    await expect(page.getByRole("heading", { name: "Finish your plan" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to plans" })).toBeVisible();
  });

  test("a missing plan offers the way back to the plans", async ({ page }) => {
    await page.goto("/checkout");

    await expect(page.getByRole("heading", { name: "Finish your plan" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to plans" })).toBeVisible();
  });
});

test.describe("checkout as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("renders the Pro order summary and the available payment rails", async ({ page }) => {
    await expectProCheckout(page);
  });
});

test.describe("checkout provider returns", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("the success return confirms a submitted card payment", async ({ page }) => {
    await page.goto("/checkout?plan=pro&checkout=success&rail=stripe");

    await expect(page.getByRole("heading", { name: "Payment submitted" })).toBeVisible();
    await expect(
      page.getByText("Your provider is confirming the payment.", { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the assistant" })).toHaveAttribute(
      "href",
      "/agent",
    );
    await expect(page.getByRole("link", { name: "View billing" })).toHaveAttribute(
      "href",
      "/billing",
    );
  });

  test("the success return after a balance purchase says the plan is active", async ({ page }) => {
    await page.goto("/checkout?plan=pro&checkout=success&rail=balance");

    await expect(page.getByRole("heading", { name: "Your plan is active" })).toBeVisible();
    await expect(
      page.getByText("Your balance covered this period.", { exact: false }),
    ).toBeVisible();
  });

  test("the cancel return explains that nothing was charged", async ({ page }) => {
    await page.goto("/checkout?plan=pro&checkout=cancel&rail=stripe");

    await expect(page.getByRole("heading", { name: "Checkout canceled" })).toBeVisible();
    await expect(
      page.getByText("Nothing was charged. Pick a plan again whenever you are ready."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to plans" })).toHaveAttribute(
      "href",
      "/billing",
    );
  });

  test("the portal return confirms the provider is settling", async ({ page }) => {
    await page.goto("/checkout?checkout=return");

    await expect(page.getByRole("heading", { name: "Checkout returned" })).toBeVisible();
  });
});
