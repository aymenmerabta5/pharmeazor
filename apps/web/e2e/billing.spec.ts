import { expect, test, type Page } from "@playwright/test";
import { storageStatePath } from "./fixtures";

/**
 * Billing surfaces: pricing, the account billing page, the manual transfer
 * rail, and the administrator review queue.
 *
 * The manual transfer test creates a real pending payment row for the
 * disposable demo guest, so each run uses a fresh reference. Nothing is ever
 * approved, and no seeded account or subscription is modified.
 */

/** A tiny valid PNG, used as the receipt the transfer form requires. */
const RECEIPT_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/**
 * The receipt bytes for one run.
 *
 * The server hashes the receipt and refuses bytes that were already submitted,
 * so a fixed image would make every run after the first answer 409. The unique
 * reference is appended after IEND, which PNG decoders ignore while the
 * signature the server validates stays intact.
 */
function receiptPng(reference: string): Buffer {
  return Buffer.concat([
    Buffer.from(RECEIPT_PNG_BASE64, "base64"),
    Buffer.from(`\n${reference}\n`),
  ]);
}

/** The pricing card of one tier, found by its heading. */
function planCard(page: Page, name: string) {
  return page.locator("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
}

test.describe("pricing", () => {
  test("an anonymous visitor sees the plan cards, their prices and the sign-up CTA", async ({
    page,
  }) => {
    await page.goto("/pricing");

    await expect(
      page.getByRole("heading", { level: 1, name: "Verified answers, sized to your pharmacy" }),
    ).toBeVisible();
    const toggle = page.getByRole("group", { name: "Billing" });
    await expect(toggle.getByRole("button", { name: "Monthly" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // The cards quote the headline price of each tier: the DZD price of the
    // local rails. The per-rail prices (Stripe USD, Chargily DZD) are rendered
    // on the checkout summary and asserted in checkout.spec.ts.
    for (const name of ["Basic", "Standard", "Pro"]) {
      const card = planCard(page, name);
      await expect(card).toBeVisible();
      await expect(card).toContainText("DZD");
      await expect(card).toContainText("/ month");
      await expect(card.getByRole("link", { name: "Create an account" })).toHaveAttribute(
        "href",
        "/auth/sign-up",
      );
    }
    await expect(planCard(page, "Standard").getByText("Most popular")).toBeVisible();
  });

  test("the yearly toggle switches the period shown on every card", async ({ page }) => {
    await page.goto("/pricing");

    // The theme toggle stays disabled until the header hydrates, so it marks
    // readiness before the interval toggle can receive a click.
    await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();

    const toggle = page.getByRole("group", { name: "Billing" });
    const yearly = toggle.getByRole("button", { name: /^Yearly/ });
    await yearly.click();

    await expect(yearly).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Billed once a year. Two months are on us.")).toBeVisible();
    for (const name of ["Basic", "Standard", "Pro"]) {
      await expect(planCard(page, name)).toContainText("/ year");
    }
  });

  test.describe("subscriber", () => {
    test.use({ storageState: storageStatePath("subscriber") });

    test("the Pro plan is marked as the current plan", async ({ page }) => {
      await page.goto("/pricing");

      const pro = planCard(page, "Pro");
      // The badge marks the plan and the CTA manages it.
      await expect(pro.getByText("Current plan", { exact: true })).toHaveCount(1);
      await expect(pro.getByRole("link", { name: "Manage plan" })).toHaveAttribute(
        "href",
        "/settings/billing",
      );

      const basic = planCard(page, "Basic");
      await expect(basic.getByText("Current plan")).toHaveCount(0);
      await expect(basic.getByRole("link", { name: "Choose plan" })).toHaveAttribute(
        "href",
        "/checkout?plan=basic",
      );
    });
  });
});

test.describe("account billing", () => {
  test.describe("subscriber", () => {
    test.use({ storageState: storageStatePath("subscriber") });

    test("shows the active Pro subscription, its period, and the manual top-up section", async ({
      page,
    }) => {
      await page.goto("/settings/billing");

      await expect(page.getByRole("heading", { name: "Billing", exact: true })).toBeVisible();
      await expect(page.getByText("Available balance")).toBeVisible();

      // Subscription summary: plan, live status, period and management.
      await expect(page.getByRole("heading", { name: "Your plan" })).toBeVisible();
      await expect(page.getByText("Active", { exact: true })).toBeVisible();
      await expect(page.getByText("Pro", { exact: true })).toBeVisible();
      await expect(page.getByText("Monthly", { exact: true })).toBeVisible();
      await expect(page.getByText(/Access until /)).toBeVisible();
      await expect(
        page.getByText("No automatic renewal. Buy another period when this one ends."),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Manage plan" })).toHaveAttribute(
        "href",
        "/pricing",
      );
      // The seeded subscription uses the manual rail, which has no customer portal.
      await expect(page.getByRole("button", { name: "Open portal" })).toHaveCount(0);

      // Payment history starts empty for this account.
      await expect(page.getByRole("heading", { name: "Payment history" })).toBeVisible();
      await expect(page.getByText("No receipts submitted")).toBeVisible();

      // The manual wallet/top-up section is always rendered; the form itself
      // only appears when the rail is enabled.
      await expect(page.getByRole("heading", { name: "Top up balance" })).toBeVisible();
      const amountField = page.getByLabel("Amount transferred (DZD)");
      const unavailable = page.getByText(/Manual payments are not ready/);
      await expect(amountField.or(unavailable)).toBeVisible();
      if (await unavailable.isVisible()) {
        await expect(amountField).toHaveCount(0);
      } else {
        await expect(amountField).toBeVisible();
        await expect(page.getByRole("button", { name: "Submit receipt" })).toBeVisible();
      }
    });
  });

  test.describe("guest", () => {
    test.use({ storageState: storageStatePath("guest") });

    test("shows the no-plan empty state with a path to pricing", async ({ page }) => {
      await page.goto("/settings/billing");

      await expect(page.getByText("No active plan")).toBeVisible();
      await expect(
        page.getByText("Choose a plan, or use your balance to start one."),
      ).toBeVisible();
      const browse = page.getByRole("link", { name: "Browse plans" });
      await expect(browse.first()).toHaveAttribute("href", "/pricing");
    });

    test("submits a manual payment request and shows it pending", async ({ page }) => {
      await page.goto("/settings/billing");

      const amountField = page.getByLabel("Amount transferred (DZD)");
      const unavailable = page.getByText(/Manual payments are not ready/);
      // One top-up may wait for review at a time: an earlier run can leave a
      // pending payment that replaces the form with the waiting notice.
      const waiting = page.getByText(/is waiting for review/);
      await expect(amountField.or(unavailable).or(waiting)).toBeVisible();
      // CI disables the manual rail (MANUAL_PAYMENTS_ENABLED is false by
      // default), so there is no form to exercise there.
      test.skip(await unavailable.isVisible(), "manual payments are disabled in this environment");
      test.skip(await waiting.isVisible(), "a previous run left a top-up pending review");

      const reference = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await amountField.fill("2500");
      await page.getByLabel("Transfer reference (optional)").fill(reference);
      await page.getByLabel("Payment receipt").setInputFiles({
        name: "e2e-receipt.png",
        mimeType: "image/png",
        buffer: receiptPng(reference),
      });
      await page.getByRole("button", { name: "Submit receipt" }).click();

      // The submission is a real pending row: it is never approved here. The
      // form gives way to the waiting notice once the history sees it.
      await expect(page.getByText(/is waiting for review/)).toBeVisible({ timeout: 20_000 });
      const historyItem = page.locator("li").filter({ hasText: reference });
      await expect(historyItem).toBeVisible();
      await expect(historyItem.getByText("Pending review")).toBeVisible();
    });
  });
});

test.describe("admin payment review", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("renders the review queue with decision controls for pending payments", async ({ page }) => {
    await page.goto("/admin/payments");

    await expect(page.getByRole("heading", { name: "Payment review" })).toBeVisible();
    // The queue refreshes itself; there is no manual refresh control.
    await expect(page.getByRole("button", { name: "Refresh" })).toHaveCount(0);

    // A pending transfer may or may not exist (the manual rail is disabled in
    // CI), so the queue is asserted through its two real outcomes.
    const empty = page.getByText("No payments awaiting review");
    const approve = page.getByRole("button", { name: "Approve" }).first();
    await expect(empty.or(approve)).toBeVisible();
    if (await approve.isVisible()) {
      await expect(page.getByRole("button", { name: "Reject" }).first()).toBeVisible();
    }
  });
});
