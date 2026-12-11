import { expect, test } from "./fixtures";

/**
 * Public surfaces: the marketing landing screen, the app menu, and the
 * not-found route. No account is signed in here.
 */

test.describe("marketing", () => {
  test("renders the hero, entry actions, feature rows and disclaimer", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /Verify medicines/ })).toBeVisible();
    await expect(page.getByText("Pharmacy intelligence")).toBeVisible();
    await expect(
      page.getByText(
        "Search a drug, check an interaction, or find a registered equivalent. Every answer cites its source.",
      ),
    ).toBeVisible();

    await expect(page.getByRole("link", { name: "Create account" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();

    await expect(page.getByText("Search and verify")).toBeVisible();
    await expect(page.getByText("Simple wallet billing")).toBeVisible();
    await expect(page.getByText("Private by design")).toBeVisible();
    await expect(
      page.getByText("Pharmeazor finds and checks information. It never prescribes or diagnoses."),
    ).toBeVisible();
  });

  test("the hero actions open the sign-up and sign-in screens", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("link", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-up$/);
    await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();

    await page.goto("/");
    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });
});

test.describe("app menu", () => {
  test("opens from the landing header with the public destinations and account actions", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();

    const menu = page.getByRole("dialog", { name: "Menu" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("link", { name: "Home" })).toBeVisible();
    // Signed-out visitors are only offered destinations that need no account.
    await expect(menu.getByRole("link", { name: "Assistant" })).toHaveCount(0);
    await expect(menu.getByRole("link", { name: "Billing" })).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "Appearance" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Language" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Create account" })).toBeVisible();

    await menu.getByRole("button", { name: "Close" }).click();
    await expect(menu).toBeHidden();
  });

  test("the language section lists the three locales with English active", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    const menu = page.getByRole("dialog", { name: "Menu" });

    await menu.getByRole("button", { name: "Language" }).click();
    const languages = menu.getByRole("radiogroup");
    await expect(languages.getByRole("radio", { name: "English" })).toBeVisible();
    await expect(languages.getByRole("radio", { name: "French" })).toBeVisible();
    await expect(languages.getByRole("radio", { name: "Arabic" })).toBeVisible();

    // Choosing the active locale closes the list without reloading the catalog.
    await languages.getByRole("radio", { name: "English" }).click();
    await expect(menu.getByRole("radiogroup")).toHaveCount(0);
  });

  test("the appearance section switches between light, dark and system and persists", async ({
    page,
  }) => {
    await page.goto("/");
    const root = page.locator("html");
    const menu = page.getByRole("dialog", { name: "Menu" });

    const openAppearance = async () => {
      // Choosing a theme closes only the option list; the menu stays open.
      if (!(await menu.isVisible())) {
        await page.getByRole("button", { name: "Open menu" }).click();
      }
      await menu.getByRole("button", { name: "Appearance" }).click();
      return menu.getByRole("radiogroup");
    };

    let themes = await openAppearance();
    await expect(themes.getByRole("radio", { name: "Light" })).toBeVisible();
    await expect(themes.getByRole("radio", { name: "Dark" })).toBeVisible();
    await expect(themes.getByRole("radio", { name: "System" })).toBeVisible();

    await themes.getByRole("radio", { name: "Dark" }).click();
    await expect(root).toHaveClass(/\bdark\b/);

    // The choice is stored: a reload keeps the dark scheme.
    await page.reload();
    await expect(root).toHaveClass(/\bdark\b/);

    themes = await openAppearance();
    await themes.getByRole("radio", { name: "Light" }).click();
    await expect(root).toHaveClass(/\blight\b/);
    await expect(root).not.toHaveClass(/\bdark\b/);

    themes = await openAppearance();
    await themes.getByRole("radio", { name: "System" }).click();
    // System clears the override and lets the media query decide.
    await expect(root).not.toHaveClass(/\blight\b/);
    await expect(root).not.toHaveClass(/\bdark\b/);
  });

  test("the signed-out menu omits every protected destination", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    const menu = page.getByRole("dialog", { name: "Menu" });

    // Only the public entry point is offered; the workspace rows and the
    // account-only routes stay out of the menu until someone signs in.
    await expect(menu.getByRole("link", { name: "Home" })).toBeVisible();
    for (const destination of [
      "Assistant",
      "Billing",
      "Dashboard",
      "Agent",
      "Workspace",
      "Wallet",
      "Admin",
    ]) {
      await expect(menu.getByRole("link", { name: destination })).toHaveCount(0);
    }

    // The public destination still navigates and closes the menu.
    await menu.getByRole("link", { name: "Home" }).click();
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/localhost:8081\/$/);
    await expect(page.getByRole("heading", { name: /Verify medicines/ })).toBeVisible();
  });
});

test.describe("not found", () => {
  test("an unknown route renders the not-found screen and returns home", async ({ page }) => {
    await page.goto("/this-route-does-not-exist");

    await expect(page.getByText("Page not found")).toBeVisible();
    await expect(
      page.getByText("The page you are looking for does not exist or was moved."),
    ).toBeVisible();

    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/localhost:8081\/$/);
    await expect(page.getByRole("heading", { name: /Verify medicines/ })).toBeVisible();
  });
});
