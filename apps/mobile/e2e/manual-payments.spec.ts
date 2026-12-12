import { expect, storageStatePath, test } from "./fixtures";

/**
 * Native manual top-up and admin review, replacing the former web handoffs:
 * the billing screen renders the top-up form (or the pending notice while a
 * top-up waits for review) and the administration screen links to the
 * native review queue. Nothing is ever submitted or decided here; the form
 * test only proves client validation blocks a bad amount.
 */

const MANUAL_UNAVAILABLE =
  "Manual payments are not ready. Ask the account administrator for payment instructions before sending money.";

test.describe("manual top-up as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("renders the native top-up form instead of handing off to web", async ({ page }) => {
    await page.goto("/billing");

    await expect(page.getByRole("heading", { name: "Manual payment" })).toBeVisible();
    // The old handoff is gone for good.
    await expect(page.getByRole("button", { name: "Submit receipt on web" })).toHaveCount(0);

    const amount = page.getByLabel("Amount paid (DZD)");
    const pendingNotice = page.getByText(/Pending review/);
    const unavailable = page.getByText(MANUAL_UNAVAILABLE);
    await expect(amount.or(pendingNotice).or(unavailable)).toBeVisible({ timeout: 60_000 });
    if (!(await amount.isVisible())) {
      test.skip(true, "No top-up form in this deployment state (pending top-up or rail disabled).");
    }

    // The method choice is a tab list under a plain-text label, not a
    // labelled form control.
    await expect(page.getByRole("tab", { name: "BaridiMob" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Bank transfer" })).toBeVisible();
    await expect(page.getByLabel("Transfer reference (optional)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Payment receipt" })).toBeVisible();
    await expect(
      page.getByText(
        "PNG, JPEG or PDF, up to 5 MB. Your receipt is visible to you and authorized reviewers.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit receipt" })).toBeVisible();

    // A bad amount is rejected by the same validation the web schema applies,
    // before anything reaches the server.
    await amount.fill("50");
    await page.getByRole("button", { name: "Submit receipt" }).click();
    await expect(
      page.getByText(
        "Enter a valid DZD amount between 0.01 and 1,000,000, with at most two decimal places.",
      ),
    ).toBeVisible();
  });

  test("a pending top-up replaces the form with its notice", async ({ page }) => {
    await page.goto("/billing");

    const amount = page.getByLabel("Amount paid (DZD)");
    const pendingNotice = page.getByText(/Pending review/);
    const unavailable = page.getByText(MANUAL_UNAVAILABLE);
    await expect(amount.or(pendingNotice).or(unavailable)).toBeVisible({ timeout: 60_000 });
    if (!(await pendingNotice.isVisible())) {
      test.skip(true, "This account has no top-up waiting for review.");
    }
    await expect(amount).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Submit receipt" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Submit receipt on web" })).toHaveCount(0);
  });
});

test.describe("manual review queue as admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("the administration screen opens the native queue", async ({ page }) => {
    await page.goto("/admin");

    // The review queue is a native mobile screen: the button stays in the
    // app and lands on /admin-payments.
    await page.getByRole("button", { name: "Payment review" }).click();
    await expect(page).toHaveURL(/\/admin-payments$/);
    await expect(page.getByRole("heading", { name: "Payment review" })).toBeVisible();
  });

  test("renders the queue, its search filter or its empty state", async ({ page }) => {
    await page.goto("/admin-payments");

    await expect(page.getByRole("heading", { name: "Payment review" })).toBeVisible();
    const search = page.getByPlaceholder("Search");
    const empty = page.getByText("No payments awaiting review");
    const help = page.getByText(
      "Compare each receipt with the actual incoming transfer before approving. Approval credits the account once.",
    );
    await expect(search.or(empty).or(help)).toBeVisible({ timeout: 60_000 });
    if (await search.isVisible()) {
      await search.fill("nobody@pharmeazor.local");
      await expect(page.getByText("No results found.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    } else if (await empty.isVisible()) {
      await expect(page.getByText("New receipt submissions will appear here.")).toBeVisible();
    }
  });
});

test.describe("manual review queue as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("a non-reviewer sees the explanation and no review actions", async ({ page }) => {
    await page.goto("/admin-payments");

    await expect(page.getByRole("heading", { name: "Payment review" })).toBeVisible();
    await expect(
      page.getByText(
        "Compare each receipt with the actual incoming transfer before approving. Approval credits the account once.",
      ),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByPlaceholder("Search")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
  });
});
