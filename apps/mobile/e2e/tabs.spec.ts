import { expect, storageStatePath, test } from "./fixtures";

/**
 * The signed-in tab shell: the four tab screens, tab switching, and the
 * active-tab state. A subscriber is used because every tab has its full
 * content for an account with a live plan.
 *
 * react-native-web does not map `accessibilityState.selected` to
 * `aria-selected` on the tab elements, so the active tab is asserted by the
 * filled tile class the tab bar applies to it.
 */
test.use({ storageState: storageStatePath("subscriber") });

const ACTIVE_TAB = /bg-secondary/;

test.describe("tab screens", () => {
  test("home renders the greeting, prompt, suggestions and tools", async ({ page }) => {
    await page.goto("/home");

    await expect(page.getByText(/Hello,/)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "What would you like to verify today?" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Ask about a drug, an interaction or an equivalent. Every answer cites its source.",
      ),
    ).toBeVisible();

    await expect(page.getByLabel("Your question")).toBeVisible();
    await expect(page.getByText("Try asking")).toBeVisible();
    await expect(page.getByText("Interactions", { exact: true })).toBeVisible();
    await expect(page.getByText("Equivalents", { exact: true })).toBeVisible();
    await expect(page.getByText("Dosage", { exact: true })).toBeVisible();
    await expect(page.getByText("Safety", { exact: true })).toBeVisible();
    await expect(page.getByText("Your tools")).toBeVisible();
    await expect(page.getByRole("link", { name: "Wallet" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Assistant" })).toBeVisible();
    await expect(
      page.getByText("Pharmeazor finds and checks information. It never prescribes or diagnoses."),
    ).toBeVisible();
  });

  test("the tab bar switches screens and marks the active tab", async ({ page }) => {
    await page.goto("/home");
    // The screen content is the hydration barrier: the tab handlers are
    // attached in the same commit that renders it.
    await expect(
      page.getByRole("heading", { name: "What would you like to verify today?" }),
    ).toBeVisible();
    const homeTab = page.getByRole("tab", { name: "Home" });
    const assistantTab = page.getByRole("tab", { name: "Assistant" });
    const walletTab = page.getByRole("tab", { name: "Wallet" });
    const profileTab = page.getByRole("tab", { name: "Profile" });

    await expect(page.getByRole("tab")).toHaveCount(4);
    await expect(homeTab).toHaveClass(ACTIVE_TAB);

    await assistantTab.click();
    await expect(page).toHaveURL(/\/assistant$/);
    await expect(page.getByRole("heading", { name: "Pharmeazor assistant" })).toBeVisible();
    await expect(assistantTab).toHaveClass(ACTIVE_TAB);
    await expect(homeTab).not.toHaveClass(ACTIVE_TAB);

    await profileTab.click();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect(profileTab).toHaveClass(ACTIVE_TAB);

    await walletTab.click();
    await expect(page).toHaveURL(/\/wallet$/);
    await expect(walletTab).toHaveClass(ACTIVE_TAB);
    // WalletView only attaches its RefreshControl on native (it guards
    // Platform.OS === "web"), so the web target renders the scroll body. The
    // route, the shell, the page header and the active tab are verified here;
    // the balance and plan surfaces are covered by the billing and settings
    // specs.
    await expect(page.getByRole("heading", { name: "Wallet" })).toBeVisible();
    await expect(page.getByRole("link", { name: "pharmeazor home" })).toBeVisible();

    await homeTab.click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(homeTab).toHaveClass(ACTIVE_TAB);
  });

  test("the home tool pills open the assistant and the wallet", async ({ page }) => {
    await page.goto("/home");

    await page.getByRole("link", { name: "Assistant" }).click();
    await expect(page).toHaveURL(/\/assistant$/);
    await expect(page.getByRole("heading", { name: "Pharmeazor assistant" })).toBeVisible();

    await page.getByRole("tab", { name: "Home" }).click();
    await page.getByRole("link", { name: "Wallet" }).click();
    await expect(page).toHaveURL(/\/wallet$/);
  });

  test("the profile tab lists the account quick links and the language choice", async ({
    page,
  }) => {
    await page.goto("/profile");

    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect(page.getByText("Your identity, security, and workspace.")).toBeVisible();
    await expect(page.getByText("subscriber@pharmeazor.local").first()).toBeVisible();
    await expect(page.getByText("Quick links")).toBeVisible();
    await expect(page.getByText("Organizations & teams")).toBeVisible();
    await expect(page.getByText("Dashboard", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Language").first()).toBeVisible();
    // The shared locale switcher renders its choices as radios inside a
    // radiogroup; Button keeps the role the caller passes.
    await expect(page.getByRole("radio", { name: "English" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "French" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Arabic" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });
});
