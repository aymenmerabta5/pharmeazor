import { expect, storageStatePath, test } from "./fixtures";

/**
 * Billing, settings and workspace surfaces per role: the provider rails, the
 * subscription and invoice cards, the manual top-up state, the account
 * settings cards, and the workspace hub.
 *
 * No checkout, portal, payment link or review action is ever started; the
 * specs only read the rendered state.
 */

test.describe("billing as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("renders the provider rails, the active subscription and the invoices card", async ({
    page,
  }) => {
    await page.goto("/billing");

    await expect(
      page.getByText("Secure billing through the authenticated application boundary."),
    ).toBeVisible();
    // The header navigation and the page both offer Dashboard.
    await expect(page.getByRole("link", { name: "Dashboard" }).first()).toBeVisible();

    await expect(page.getByRole("heading", { name: "Stripe" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chargily (EDAHABIA/CIB)" })).toBeVisible();
    await expect(page.getByText("Choose a plan").first()).toBeVisible();
    await expect(page.getByRole("radio", { name: /Pro/ }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Start checkout" })).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Open portal" })).toHaveCount(1);
    await expect(page.getByText("Merchant administrators can create payment links.")).toBeVisible();

    await expect(page.getByRole("heading", { name: "Subscriptions" })).toBeVisible();
    await expect(page.getByText("Account-scoped subscription state.")).toBeVisible();
    await expect(page.getByText("manual", { exact: true })).toBeVisible();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible();
    await expect(page.getByText("Recent account-scoped invoices.")).toBeVisible();
  });

  test("shows the transfer top-up card and its payment history", async ({ page }) => {
    await page.goto("/billing");

    await expect(page.getByRole("heading", { name: "Manual payment" })).toBeVisible();
    await expect(
      page.getByText(
        "Pay for a plan by bank transfer or BaridiMob. Submit a receipt for review after you pay.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Paid by transfer")).toBeVisible();
    await expect(
      page.getByText(
        "Only approved transfers count. This is the record of what you paid by bank transfer.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Your payments")).toBeVisible();
  });

  test("the native top-up form is offered when the manual rail is enabled", async ({ page }) => {
    await page.goto("/billing");

    const amountField = page.getByLabel("Amount paid (DZD)");
    const submit = page.getByRole("button", { name: "Submit receipt" });
    const unavailable = page.getByText(
      "Manual payments are not ready. Ask the account administrator for payment instructions before sending money.",
    );
    // The card starts with skeletons while the account summary loads, so wait
    // for whichever rail state the server reports before deciding.
    await expect(amountField.or(unavailable)).toBeVisible({ timeout: 60_000 });
    if (!(await amountField.isVisible())) {
      // The deployment did not configure the manual rail (no receiving
      // instructions), so there is nothing to submit.
      test.skip(true, "The manual payment rail is disabled in this deployment.");
    }
    await expect(amountField).toBeVisible();
    // The field label carries the same words as the picker button, so scope
    // to the button itself.
    await expect(page.getByRole("button", { name: "Payment receipt" })).toBeVisible();
    await expect(submit).toBeVisible();
  });
});

test.describe("billing as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("an account without a plan sees the empty subscription state", async ({ page }) => {
    await page.goto("/billing");

    await expect(page.getByRole("heading", { name: "Subscriptions" })).toBeVisible();
    await expect(page.getByText("No subscriptions yet")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh" }).first()).toBeVisible();
  });
});

test.describe("billing as admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("a merchant administrator gets the payment-link form", async ({ page }) => {
    await page.goto("/billing");

    await expect(page.getByLabel("Payment-link name")).toBeVisible();
    const createLink = page.getByRole("button", { name: "Create payment link" });
    await expect(createLink).toBeVisible();
    // The form reads the plan from the shared picker: nothing can be created
    // until the administrator selects one.
    await expect(createLink).toBeDisabled();

    // The payment-link form lives on the Chargily rail, which is the second
    // provider card, so its plan radio is the last matching one.
    await page.getByRole("radio", { name: /Pro/ }).last().click();
    await expect(createLink).toBeEnabled();
    await expect(page.getByText("Merchant administrators can create payment links.")).toHaveCount(
      0,
    );
  });
});

test.describe("settings as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("renders the account cards and the no-plan quota state", async ({ page }) => {
    await page.goto("/settings");

    await expect(
      page.getByText("Manage account, security, sessions, and workspace preferences."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Organizations and teams" })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect(page.getByText("guest@pharmeazor.local", { exact: true })).toBeVisible();
    // Exact: the passkey card's "Passkey name" field also contains "Name".
    await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Update profile" })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Assistant limits" })).toBeVisible();
    await expect(page.getByText("No active plan")).toBeVisible();

    await expect(page.getByRole("heading", { name: "Change password" })).toBeVisible();
    await expect(page.getByLabel("Current password", { exact: true })).toBeVisible();
    await expect(page.getByLabel("New password", { exact: true })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Two-factor authentication" })).toBeVisible();
    await expect(page.getByText("disabled")).toBeVisible();

    await expect(page.getByRole("heading", { name: "Active sessions" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Revoke others" })).toBeVisible();

    // Account deletion moved into a confirmation dialog: open it, read the
    // password field, and close it again without submitting anything.
    await expect(page.getByRole("heading", { name: "Danger zone" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete account" })).toBeVisible();
    await page.getByRole("button", { name: "Delete account" }).click();
    const deleteDialog = page.getByRole("dialog", { name: "Delete account?" });
    await expect(deleteDialog).toBeVisible();
    await expect(deleteDialog.getByLabel("Confirm with password")).toBeVisible();
    await expect(deleteDialog.getByRole("button", { name: "Confirm delete" })).toBeVisible();
    await deleteDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(deleteDialog).toBeHidden();

    // Settings no longer offers the signed-in "Forgot password?" dead end:
    // the change-password card above is the recovery path here.
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveCount(0);
  });
});

test.describe("settings as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("shows the live plan in the assistant limits card", async ({ page }) => {
    await page.goto("/settings");

    await expect(page.getByRole("heading", { name: "Assistant limits" })).toBeVisible();
    await expect(page.getByText("Plan: Pro")).toBeVisible();
    await expect(page.getByText("Last 5 hours")).toBeVisible();
    await expect(page.getByText("Last 7 days")).toBeVisible();
    await expect(page.getByText("Last 30 days")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Active sessions" })).toBeVisible();
    await expect(page.getByText("current", { exact: true })).toBeVisible();
  });
});

test.describe("workspace", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("renders the organization hub with its empty state and create form", async ({ page }) => {
    await page.goto("/workspace");

    await expect(page.getByText("Organizations and teams")).toBeVisible();
    await expect(
      page.getByText("Manage your organizations, members, teams, and invitations."),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Organizations", exact: true })).toBeVisible();
    await expect(page.getByText("Choose the organization you want to work in.")).toBeVisible();
    await expect(page.getByText("No organizations yet")).toBeVisible();
    await expect(
      page.getByText("Create an organization to bring your team together."),
    ).toBeVisible();
    await expect(page.getByLabel("Organization name")).toBeVisible();
    await expect(page.getByLabel("Organization slug")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create organization" })).toBeVisible();

    // Members, teams and invitations mount only once an organization is
    // active, and this suite never creates one.
    await expect(page.getByRole("heading", { name: "Members" })).toHaveCount(0);
  });
});
