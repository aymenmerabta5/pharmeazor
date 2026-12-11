import { expect, test, type Page } from "@playwright/test";
import { storageStatePath } from "./fixtures";

/**
 * Checkout surfaces: the order summary, the payment rails, the redirects for
 * an invalid plan, and the provider return pages.
 *
 * No rail button is ever clicked: `Continue` starts a real Stripe or Chargily
 * session. The specs only assert what is offered.
 */

/** Assert the Pro checkout renders its order and every available way to pay. */
async function expectProCheckout(page: Page): Promise<void> {
  await page.goto("/checkout?plan=pro");

  await expect(page).toHaveURL(/\/checkout\?plan=pro$/);
  await expect(page.getByRole("heading", { level: 1, name: "Finish your plan" })).toBeVisible();

  // Order summary: plan name, period and the per-currency totals.
  await expect(page.getByRole("heading", { name: "Order summary" })).toBeVisible();
  await expect(page.getByText(/Pro\s*·\s*Monthly/)).toBeVisible();
  await expect(page.getByText("Total (DZD)")).toBeVisible();

  // Available payment methods.
  await expect(page.getByRole("heading", { name: "Pay with balance" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pay by card" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pay by bank transfer" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Top up your balance" })).toHaveAttribute(
    "href",
    "/settings/billing#topup",
  );

  // A card rail is only listed when the provider is provisioned. Either at
  // least one Continue button is offered, or the UI says card payment is
  // unavailable. Both are asserted without starting a checkout.
  const continueButtons = page.getByRole("button", { name: "Continue" });
  const cardUnavailable = page.getByText(
    "Card payment is not available right now. Use your balance or a transfer instead.",
  );
  await expect(continueButtons.first().or(cardUnavailable)).toBeVisible();
}

test.describe("checkout", () => {
  test.describe("guest", () => {
    test.use({ storageState: storageStatePath("guest") });

    test("renders the Pro order summary and the available payment rails", async ({ page }) => {
      await expectProCheckout(page);
    });

    test("redirects an unknown plan to pricing", async ({ page }) => {
      await page.goto("/checkout?plan=does-not-exist");

      await expect(page).toHaveURL(/\/pricing$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Verified answers, sized to your pharmacy" }),
      ).toBeVisible();
    });

    test("redirects a missing plan to pricing", async ({ page }) => {
      await page.goto("/checkout");

      await expect(page).toHaveURL(/\/pricing$/);
    });
  });

  test.describe("subscriber", () => {
    test.use({ storageState: storageStatePath("subscriber") });

    test("renders the Pro order summary and the available payment rails", async ({ page }) => {
      await expectProCheckout(page);
    });
  });

  test.describe("provider return pages", () => {
    test.use({ storageState: storageStatePath("guest") });

    test("the success page confirms a submitted card payment", async ({ page }) => {
      await page.goto("/checkout/success?rail=stripe&plan=pro&session_id=cs_test_e2e");

      await expect(
        page.getByRole("heading", { level: 1, name: "Payment submitted" }),
      ).toBeVisible();
      await expect(
        page.getByText("Your provider is confirming the payment.", { exact: false }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Open the assistant" })).toHaveAttribute(
        "href",
        "/",
      );
      await expect(page.getByRole("link", { name: "View billing" })).toHaveAttribute(
        "href",
        "/settings/billing",
      );
    });

    test("the success page after a balance purchase says the plan is active", async ({ page }) => {
      await page.goto("/checkout/success?rail=balance&plan=pro");

      await expect(
        page.getByRole("heading", { level: 1, name: "Your plan is active" }),
      ).toBeVisible();
    });

    test("the cancel page explains that nothing was charged", async ({ page }) => {
      await page.goto("/checkout/cancel?rail=stripe&plan=pro");

      await expect(
        page.getByRole("heading", { level: 1, name: "Checkout canceled" }),
      ).toBeVisible();
      await expect(
        page.getByText("Nothing was charged. Pick a plan again whenever you are ready."),
      ).toBeVisible();
      const backToPlans = page.getByRole("link", { name: "Back to plans" });
      await expect(backToPlans).toHaveCount(1);
      await expect(backToPlans).toHaveAttribute("href", "/pricing");
    });
  });
});
