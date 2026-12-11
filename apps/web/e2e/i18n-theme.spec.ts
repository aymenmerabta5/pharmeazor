import { expect, test, type Locator, type Page } from "@playwright/test";
import { storageStatePath } from "./fixtures";
import { expectSignedInSurface } from "./session";

// One dev server and one IP serve the whole suite, and Better Auth rate-limits
// the session reads every page performs. A saturated window can outlast the
// default 60s timeout, so give each test a longer budget.
test.beforeEach(() => {
  test.slow();
});

/**
 * Locale, theme, and app-shell chrome.
 *
 * The locale is a `NEXT_LOCALE` cookie and the theme is a `localStorage`
 * preference, so every scenario that changes one restores it: the language
 * returns to English and the theme returns to the value it found.
 *
 * `locale: "en-US"` pins `Accept-Language`, which is the fallback the app uses
 * when no locale cookie exists.
 */
test.use({ locale: "en-US" });

// Known landing copy in the three catalogs (messages/{en,fr,ar}.json -> home.heroTitle).
const HERO = {
  en: "The pharmacist's assistant that shows its sources.",
  fr: "L'assistant du pharmacien qui montre ses sources.",
  ar: "مساعد الصيدلي الذي يُظهر مصادره.",
} as const;

function heroHeading(page: Page): Locator {
  return page.getByRole("heading", { level: 1 });
}

async function localeCookie(page: Page): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === "NEXT_LOCALE")?.value;
}

/** Picks a language from the header select, whose accessible name is localized too. */
async function chooseLocale(page: Page, triggerName: string, optionName: string): Promise<void> {
  await page.getByRole("combobox", { name: triggerName }).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
}

test("locale switches EN -> FR -> AR and back, persisting through a reload", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  await expect(heroHeading(page)).toHaveText(HERO.en);

  // EN -> FR: the known heading changes and the cookie records the choice.
  await chooseLocale(page, "Language", "French");
  await expect(heroHeading(page)).toHaveText(HERO.fr);
  await expect.poll(() => localeCookie(page)).toBe("fr");

  // The choice survives a reload because it is stored in the cookie.
  await page.reload();
  await expect(heroHeading(page)).toHaveText(HERO.fr);
  await expect(html).toHaveAttribute("lang", "fr");
  await expect(html).toHaveAttribute("dir", "ltr");

  // FR -> AR: the document flips to RTL and the Arabic layout stays usable.
  await chooseLocale(page, "Langue", "Arabe");
  await expect(html).toHaveAttribute("lang", "ar");
  await expect(html).toHaveAttribute("dir", "rtl");
  await expect(heroHeading(page)).toHaveText(HERO.ar);
  await expect(heroHeading(page)).toBeInViewport();
  // The hero action and the header controls stay visible in the RTL layout.
  await expect(page.getByRole("link", { name: "عرض الخطط", exact: true }).first()).toBeInViewport();
  await expect(page.getByRole("combobox", { name: "اللغة" })).toBeVisible();
  await expect.poll(() => localeCookie(page)).toBe("ar");

  // Back to EN so the context ends where it started.
  await chooseLocale(page, "اللغة", "الإنجليزية");
  await expect(heroHeading(page)).toHaveText(HERO.en);
  await expect(html).toHaveAttribute("dir", "ltr");
  await expect.poll(() => localeCookie(page)).toBe("en");
});

test("a fresh context renders the default locale: English, left to right", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", "en");
  await expect(html).toHaveAttribute("dir", "ltr");
  await expect(heroHeading(page)).toHaveText(HERO.en);
  expect(await localeCookie(page)).toBeUndefined();
});

test("theme toggles to dark, survives a reload, and is restored", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  const isDark = () => html.evaluate((element) => element.classList.contains("dark"));
  const toggle = page.getByRole("button", { name: "Toggle theme" });
  await expect(toggle).toBeEnabled();

  // next-themes is configured with attribute="class" and defaultTheme="light".
  const startedDark = await isDark();
  const storedTheme = await page.evaluate(() => localStorage.getItem("theme"));
  expect(startedDark, "a fresh context starts on the light theme").toBe(false);

  try {
    await toggle.click();
    await expect.poll(isDark).toBe(true);

    await page.reload();
    await expect(page.getByRole("button", { name: "Toggle theme" })).toBeEnabled();
    await expect.poll(isDark).toBe(true);

    await page.getByRole("button", { name: "Toggle theme" }).click();
    await expect.poll(isDark).toBe(false);
  } finally {
    // Leave both the DOM and the stored preference as they were found.
    await page.evaluate((value) => {
      if (value === null) localStorage.removeItem("theme");
      else localStorage.setItem("theme", value);
    }, storedTheme);
    await page.reload();
    await expect.poll(isDark).toBe(startedDark);
  }
});

test("the anonymous header reaches its sections, pricing and sign-in", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("banner");
  await expect(banner.getByRole("link", { name: "pharmeazor" })).toHaveAttribute("href", "/");

  // The marketing header anchors point at real sections of the landing page.
  const nav = banner.getByRole("navigation", { name: "Primary" });
  await expect(nav.getByRole("link", { name: "How it works" })).toHaveAttribute(
    "href",
    "#how-it-works",
  );
  const plans = nav.getByRole("link", { name: "Plans", exact: true });
  await expect(plans).toHaveAttribute("href", "#plans");
  await plans.click();
  await expect(page).toHaveURL(/#plans$/);
  await expect(page.locator("#plans")).toBeInViewport();

  // The account entry points are Base UI buttons rendered as anchors.
  await expect(banner.getByRole("button", { name: "Sign in", exact: true })).toHaveAttribute(
    "href",
    "/auth/sign-in",
  );
  await expect(banner.getByRole("button", { name: "Sign up", exact: true })).toHaveAttribute(
    "href",
    "/auth/sign-up",
  );

  // The pricing surface, through the hero action (the closing section repeats it).
  await page.getByRole("link", { name: "See plans", exact: true }).first().click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Verified answers, sized to your pharmacy" }),
  ).toBeVisible();

  // Sign-in, through the header action on the pricing page.
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/sign-in$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
});

test.describe("signed-in shell", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("the user menu exposes the workspace routes without signing out", async ({ page }) => {
    await page.goto("/dashboard");
    const trigger = page.getByRole("button", { name: "User menu" });
    await expectSignedInSurface(page, trigger);

    await trigger.click();
    for (const item of ["Dashboard", "Agent", "Billing", "Profile", "Settings", "Sign out"]) {
      await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
    }

    // Two entries are followed to prove they point at the right routes.
    await page.getByRole("menuitem", { name: "Profile", exact: true }).click();
    await expect(page).toHaveURL(/\/profile$/);

    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/);

    // Sign out stays visible but is never activated: the auth spec owns it.
    await page.getByRole("button", { name: "User menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Sign out", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  });
});

test.describe("mobile shell", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the header collapses to a menu that lists the destinations and closes", async ({
    page,
  }) => {
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "Open navigation" });
    await expect(trigger).toBeVisible();
    // The inline controls give way to the menu on a phone-width bar.
    await expect(page.getByRole("combobox", { name: "Language" })).toBeHidden();

    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    const primary = dialog.getByRole("navigation", { name: "Primary" });
    await expect(primary.getByRole("link", { name: "Home", exact: true })).toHaveAttribute(
      "href",
      "/",
    );
    await expect(primary.getByRole("link", { name: "Plans", exact: true })).toHaveAttribute(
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

    // Preferences live in the same sheet.
    await expect(dialog.getByRole("button", { name: "Language" })).toBeVisible();
    await expect(dialog.getByRole("radiogroup", { name: "Theme" })).toBeVisible();

    // Escape closes it...
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // ...and so does the explicit close button.
    await trigger.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });
});
