import { expect, test } from "@playwright/test";

/**
 * Public pages, visited without a session.
 *
 * Every scenario starts from a signed-out context, exactly like a first-time
 * visitor: no storage state is selected, so none of the demo accounts leak in.
 * The UI copy is the English catalog (`test.use({ locale })` pins
 * `Accept-Language`, which is how the app resolves its locale).
 */
test.use({ locale: "en-US" });

test.describe("landing page", () => {
  test("renders the hero, header and footer with their real destinations", async ({ page }) => {
    await page.goto("/");

    const banner = page.getByRole("banner");
    const footer = page.getByRole("contentinfo");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "The pharmacist's assistant that shows its sources.",
      }),
    ).toBeVisible();

    // Header: the brand goes home, the two anchors point at real sections, and
    // the account actions lead to the auth screens.
    await expect(banner.getByRole("link", { name: "pharmeazor" })).toHaveAttribute("href", "/");
    const headerNav = banner.getByRole("navigation", { name: "Primary" });
    await expect(headerNav.getByRole("link", { name: "How it works" })).toHaveAttribute(
      "href",
      "#how-it-works",
    );
    await expect(headerNav.getByRole("link", { name: "Plans", exact: true })).toHaveAttribute(
      "href",
      "#plans",
    );
    // The header actions are links styled as buttons.
    await expect(banner.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
    await expect(banner.getByRole("link", { name: "Sign up", exact: true })).toHaveAttribute(
      "href",
      "/auth/sign-up",
    );

    // Hero actions.
    const hero = page.getByRole("region", {
      name: "The pharmacist's assistant that shows its sources.",
    });
    await expect(hero.getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/pricing");
    await expect(hero.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );

    // Two known marketing sections render: the evidence anatomy and the plans.
    await expect(
      page.getByRole("region", { name: "An answer you can check, line by line." }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "One assistant, three levels of depth." }),
    ).toBeVisible();

    // Footer destinations.
    await expect(footer.getByRole("link", { name: "Plans", exact: true })).toHaveAttribute(
      "href",
      "/pricing",
    );
    await expect(footer.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
    // Anonymous visitors are sent to pricing; the billing settings need a session.
    await expect(footer.getByRole("link", { name: "Billing", exact: true })).toHaveAttribute(
      "href",
      "/pricing",
    );
    await expect(
      footer.getByText("© 2026 Pharmeazor. Information, not a prescription."),
    ).toBeVisible();
  });

  test("the header anchors reach the sections they name", async ({ page }) => {
    await page.goto("/");
    const headerNav = page.getByRole("banner").getByRole("navigation", { name: "Primary" });

    await headerNav.getByRole("link", { name: "How it works" }).click();
    await expect(page).toHaveURL(/#how-it-works$/);
    await expect(page.locator("#how-it-works")).toBeInViewport();

    await headerNav.getByRole("link", { name: "Plans", exact: true }).click();
    await expect(page).toHaveURL(/#plans$/);
    await expect(page.locator("#plans")).toBeInViewport();
  });
});

test.describe("pricing page", () => {
  test("renders the three plan cards from the billing catalog", async ({ page }) => {
    await page.goto("/pricing");

    await expect(
      page.getByRole("heading", { level: 1, name: "Verified answers, sized to your pharmacy" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to chat" })).toHaveAttribute("href", "/");

    // The theme toggle stays disabled until the header hydrates, so it marks
    // readiness before the interval toggle can receive a click.
    await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();

    const toggle = page.getByRole("group", { name: "Billing" });
    const monthly = toggle.getByRole("button", { name: "Monthly" });
    const yearly = toggle.getByRole("button", { name: /^Yearly/ });
    await expect(monthly).toHaveAttribute("aria-pressed", "true");

    for (const name of ["Basic", "Standard", "Pro"]) {
      const card = page
        .getByRole("article")
        .filter({ has: page.getByRole("heading", { name, exact: true }) });
      await expect(card).toBeVisible();
      // A formatted price in a currency, and the monthly period beside it.
      await expect(card).toContainText(/DZD|USD/);
      await expect(card).toContainText("/ month");
      await expect(card.getByRole("link", { name: "Create an account" })).toHaveAttribute(
        "href",
        "/auth/sign-up",
      );
    }

    // Standard is the highlighted tier for anonymous visitors.
    await expect(
      page
        .getByRole("article")
        .filter({ has: page.getByRole("heading", { name: "Standard", exact: true }) }),
    ).toContainText("Most popular");

    // The interval switch re-prices every card and flips the period copy.
    await yearly.click();
    await expect(yearly).toHaveAttribute("aria-pressed", "true");
    await expect(monthly).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText("Billed once a year. Two months are on us.")).toBeVisible();
    for (const name of ["Basic", "Standard", "Pro"]) {
      const card = page
        .getByRole("article")
        .filter({ has: page.getByRole("heading", { name, exact: true }) });
      await expect(card).toContainText("/ year");
    }
  });

  test("an anonymous CTA leads to sign-up", async ({ page }) => {
    await page.goto("/pricing");
    const basic = page
      .getByRole("article")
      .filter({ has: page.getByRole("heading", { name: "Basic", exact: true }) });

    await basic.getByRole("link", { name: "Create an account" }).click();

    await expect(page).toHaveURL(/\/auth\/sign-up$/);
    await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible();
  });
});

test("the maintenance page explains the outage and offers administrator access", async ({
  page,
}) => {
  await page.goto("/maintenance");

  await expect(page.getByText("503", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Down for maintenance" })).toBeVisible();
  await expect(
    page.getByText("This service is temporarily unavailable. Please try again later."),
  ).toBeVisible();

  // The disclosure is a native <details>, but a click that lands before
  // hydration can be undone when React hydrates the streamed tree. The theme
  // toggle stays disabled until the header mounts, so it marks readiness.
  await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();
  await page.getByText("Administrator access", { exact: true }).click();
  await expect(page.getByLabel("Maintenance access token")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue securely" })).toBeVisible();
});

test.describe("checkout return pages", () => {
  test("success without a rail shows the submitted-payment state", async ({ page }) => {
    await page.goto("/checkout/success");

    await expect(page.getByRole("heading", { level: 1, name: "Payment submitted" })).toBeVisible();
    await expect(
      page.getByText(
        "Your provider is confirming the payment. Access starts as soon as it clears; your billing page shows the result.",
      ),
    ).toBeVisible();
    // The actions are links styled as buttons.
    await expect(page.getByRole("link", { name: "Open the assistant" })).toHaveAttribute(
      "href",
      "/",
    );
    await expect(page.getByRole("link", { name: "View billing" })).toHaveAttribute(
      "href",
      "/settings/billing",
    );
  });

  test("cancel without params shows the cancelled state and returns to pricing", async ({
    page,
  }) => {
    await page.goto("/checkout/cancel");

    await expect(page.getByRole("heading", { level: 1, name: "Checkout canceled" })).toBeVisible();
    await expect(
      page.getByText("Nothing was charged. Pick a plan again whenever you are ready."),
    ).toBeVisible();

    const backToPlans = page.getByRole("link", { name: "Back to plans" });
    await expect(backToPlans).toHaveCount(1);
    await expect(backToPlans).toHaveAttribute("href", "/pricing");
  });
});

test("an unknown route renders the not-found page", async ({ page }) => {
  const response = await page.goto("/this-route-does-not-exist");

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(
    page.getByText("The page you are looking for does not exist or was moved."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
});

test.describe("mobile landing", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the navigation menu opens, lists its destinations, and closes", async ({ page }) => {
    await page.goto("/");

    const trigger = page.getByRole("button", { name: "Open navigation" });
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Home", exact: true })).toHaveAttribute(
      "href",
      "/",
    );
    await expect(dialog.getByRole("link", { name: "Plans", exact: true })).toHaveAttribute(
      "href",
      "/pricing",
    );
    await expect(dialog.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
    await expect(dialog.getByRole("link", { name: "Create account", exact: true })).toHaveAttribute(
      "href",
      "/auth/sign-up",
    );

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });
});
