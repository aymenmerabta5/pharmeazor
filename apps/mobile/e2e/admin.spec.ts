import { expect, storageStatePath, test } from "./fixtures";

/**
 * The user-administration screen: the real management surface for an
 * administrator and the denial state for everyone else. The spec reads and
 * searches only; it never creates, promotes, suspends or restores an account.
 */

test.describe("as admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("renders the user list, search and create card", async ({ page }) => {
    await page.goto("/admin");

    await expect(page.getByText("Administration", { exact: true })).toBeVisible();
    await expect(page.getByText("User administration")).toBeVisible();
    await expect(
      page.getByText("Manage account access, administrator roles, and suspension status."),
    ).toBeVisible();

    await expect(page.getByRole("heading", { name: "Create a user" })).toBeVisible();
    await expect(page.getByLabel("Full name")).toBeVisible();
    await expect(page.getByLabel("Temporary password")).toBeVisible();
    // The initial role is a combobox (modal list-picker on mobile), defaulting
    // to User; choosing Administrator in the list updates the trigger.
    const roleSelect = page.getByRole("combobox", { name: "Initial role" });
    await expect(roleSelect).toBeVisible();
    await expect(roleSelect).toContainText("User");
    await roleSelect.click();
    await page.getByRole("radio", { name: "Administrator" }).click();
    await expect(roleSelect).toContainText("Administrator");
    await roleSelect.click();
    await page.getByRole("radio", { name: "User" }).click();
    await expect(roleSelect).toContainText("User");
    await expect(page.getByRole("button", { name: "Create user" })).toBeDisabled();

    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    await expect(page.getByText("Search by email address.")).toBeVisible();
    await expect(page.getByPlaceholder("Email address").last()).toBeVisible();
  });

  test("a search narrows the list to the matching account", async ({ page }) => {
    await page.goto("/admin");
    const search = page.getByPlaceholder("Email address").last();

    await search.fill("subscriber@pharmeazor.local");
    await expect(page.getByText("subscriber@pharmeazor.local")).toBeVisible();
    await expect(page.getByText("Subscribed Pharmacist", { exact: true })).toBeVisible();
  });
});

test.describe("as guest", () => {
  test.use({ storageState: storageStatePath("guest") });

  test("a non-administrator is denied with an explanation", async ({ page }) => {
    await page.goto("/admin");

    await expect(page.getByText("Administrator access required")).toBeVisible();
    await expect(
      page.getByText("Sign in with an administrator account to manage users."),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Users" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Create a user" })).toHaveCount(0);
  });
});
