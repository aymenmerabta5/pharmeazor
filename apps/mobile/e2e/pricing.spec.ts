import { expect, test } from "./fixtures";

/**
 * Public pricing: the tier cards, the monthly/yearly choice, and the
 * signed-out call to action. No account is signed in here, so the catalog
 * read never fires and the cards carry the tier copy without a price.
 */

test.describe("pricing", () => {
  test("renders the title, the interval choice, the tier cards and the disclaimer", async ({
    page,
  }) => {
    await page.goto("/pricing");

    await expect(page.getByText("Plans", { exact: true }).first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Verified answers, sized to your pharmacy" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Every answer cites its source. Pay monthly or yearly — every plan unlocks the assistant.",
      ),
    ).toBeVisible();

    await expect(page.getByRole("radio", { name: "Monthly" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Yearly/ })).toBeVisible();
    await expect(page.getByText("Billed every month. Cancel whenever you like.")).toBeVisible();

    for (const tier of ["Basic", "Standard", "Pro"]) {
      await expect(page.getByText(tier, { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByText("Most popular")).toBeVisible();
    await expect(page.getByText("For the counter, every day")).toBeVisible();
    await expect(page.getByText("Everything in Basic")).toBeVisible();

    await expect(
      page.getByText(
        "Prices are in Algerian dinars. Pharmeazor finds and checks information; it never prescribes or diagnoses.",
      ),
    ).toBeVisible();
  });

  test("the yearly choice swaps the billing note", async ({ page }) => {
    await page.goto("/pricing");

    await page.getByRole("radio", { name: /Yearly/ }).click();

    await expect(page.getByText("Billed once a year. Two months are on us.")).toBeVisible();
    await expect(page.getByText("Billed every month. Cancel whenever you like.")).toHaveCount(0);
  });

  test("the signed-out call to action opens sign-up", async ({ page }) => {
    await page.goto("/pricing");

    const createAccount = page.getByRole("link", { name: "Create an account" }).first();
    await expect(createAccount).toBeVisible();
    await expect(createAccount).toHaveAttribute("href", "/auth/sign-up");

    await createAccount.click();
    await expect(page).toHaveURL(/\/auth\/sign-up$/);
    await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
  });

  test("the landing plan strip links here", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("link", { name: "See plans and prices" }).click();

    await expect(page).toHaveURL(/\/pricing$/);
    await expect(
      page.getByRole("heading", { name: "Verified answers, sized to your pharmacy" }),
    ).toBeVisible();
  });
});
