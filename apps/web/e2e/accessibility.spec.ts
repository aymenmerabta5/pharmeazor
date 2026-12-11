import { expect, test, type Page } from "@playwright/test";

/**
 * Accessibility contract for the public pages.
 *
 * Every assertion is made against the real UI in a real browser: landmarks and
 * heading structure, image alternatives, label association, keyboard
 * reachability and focus visibility, error association, dialog focus
 * management, and reduced-motion rendering. No axe (or any other) dependency
 * is added; the browser is the source of truth.
 *
 * The suite starts from a signed-out context, so the auth screens render
 * instead of redirecting a stored session back into the product.
 */

test.use({ locale: "en-US" });

// The first browser context of a run can take over a minute to start under
// load, so give each test a longer budget than the default.
test.beforeEach(() => {
  test.slow();
});

const PUBLIC_PAGES = ["/", "/pricing", "/auth/sign-in", "/auth/sign-up"] as const;

interface FocusState {
  tag: string;
  id: string;
  label: string | null;
  text: string;
  hasVisibleIndicator: boolean;
}

/**
 * The focused element plus whether focusing it visibly changed anything.
 *
 * The control, or one of its wrappers, must render a different outline or
 * box-shadow when focused than when blurred. Comparing the two states (instead
 * of looking for any box-shadow) catches controls whose focus ring lives on a
 * `focus-within` wrapper and ignores resting shadows. Focus is restored before
 * returning so the tab walk can continue.
 */
async function focusedElement(page: Page): Promise<FocusState> {
  return page.evaluate(async () => {
    const element = document.activeElement as HTMLElement | null;
    if (!element) {
      return { tag: "none", id: "", label: null, text: "", hasVisibleIndicator: false };
    }
    const snapshot = (node: Element): string => {
      const style = getComputedStyle(node);
      return `${style.outlineStyle}|${style.outlineWidth}|${style.boxShadow}`;
    };
    const chain: Element[] = [];
    for (
      let node: Element | null = element;
      node && node !== document.body;
      node = node.parentElement
    ) {
      chain.push(node);
    }
    const focused = chain.map(snapshot);
    element.blur();
    // Let the 150ms box-shadow transition settle before reading the resting state.
    await new Promise((resolve) => setTimeout(resolve, 250));
    const blurred = chain.map(snapshot);
    element.focus();
    return {
      tag: element.tagName.toLowerCase(),
      id: element.id,
      label: element.getAttribute("aria-label"),
      text: (element.textContent ?? "").trim(),
      hasVisibleIndicator: focused.some((value, index) => value !== blurred[index]),
    };
  });
}

test.describe("public page structure", () => {
  for (const path of PUBLIC_PAGES) {
    test(`${path} has one main landmark, one banner, a single visible h1 and a title`, async ({
      page,
    }) => {
      await page.goto(path);

      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("banner")).toHaveCount(1);
      await expect(page).toHaveTitle(/Pharmeazor/);

      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toHaveCount(1);
      await expect(h1).toBeVisible();
      // The page heading belongs to the main content, not to the chrome.
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);

      // Every navigation landmark that exists is named, so two navs on one
      // page stay distinguishable in a landmark list.
      const navigation = page.getByRole("navigation");
      for (let index = 0; index < (await navigation.count()); index += 1) {
        await expect(navigation.nth(index)).toHaveAccessibleName(/.+/);
      }
    });
  }

  test("the landing header and footer expose named navigation landmarks", async ({ page }) => {
    await page.goto("/");

    const header = page.getByRole("banner");
    const footer = page.getByRole("contentinfo");
    await expect(header.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(footer.getByRole("navigation", { name: "Primary" })).toBeVisible();
  });
});

test.describe("image alternatives", () => {
  for (const path of PUBLIC_PAGES) {
    test(`${path} gives every image an alt decision`, async ({ page }) => {
      await page.goto(path);

      const images = page.locator("img");
      const count = await images.count();
      for (let index = 0; index < count; index += 1) {
        const alt = await images.nth(index).getAttribute("alt");
        // An empty alt is an explicit decorative decision; a missing alt is not.
        expect(alt, `image ${index} on ${path} has no alt attribute`).not.toBeNull();
      }
    });
  }
});

test.describe("auth forms", () => {
  const AUTH_FORMS = [
    { path: "/auth/sign-in", required: ["Email", "Password"] },
    { path: "/auth/sign-up", required: ["Name", "Email", "Password"] },
  ] as const;

  for (const form of AUTH_FORMS) {
    test(`${form.path} labels every input and exposes the required fields`, async ({ page }) => {
      await page.goto(form.path);

      // The form element streams in before its fields hydrate, so wait for
      // both the interactive state and the required controls.
      const formElement = page.locator("form[data-slot='form']");
      await expect(formElement).toHaveAttribute("aria-busy", "false");
      for (const label of form.required) {
        await expect(page.getByLabel(label, { exact: true })).toBeVisible();
      }

      // Scoped to the form: the page chrome (for example Base UI's 1px
      // aria-hidden Select input) is not part of the credential form.
      const inputs = formElement.locator("input");
      const count = await inputs.count();
      expect(count).toBeGreaterThanOrEqual(form.required.length);

      for (let index = 0; index < count; index += 1) {
        const labelled = await inputs.nth(index).evaluate((element) => {
          const input = element as HTMLInputElement;
          return (
            (input.labels !== null && input.labels.length > 0) ||
            input.hasAttribute("aria-label") ||
            input.hasAttribute("aria-labelledby")
          );
        });
        expect(labelled, `input ${index} on ${form.path} has no associated label`).toBe(true);
      }

      // The visible labels resolve through getByLabel, and the required
      // fields carry the native required state assistive tech announces.
      for (const label of form.required) {
        const field = page.getByLabel(label, { exact: true });
        await expect(field).toHaveCount(1);
        await expect(field).toHaveAttribute("required", "");
      }
    });
  }
});

test("Tab reaches email, then password, then submit, each with a visible focus indicator", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");

  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password", { exact: true });
  await expect(email).toBeVisible();
  // The form fields live in a disabled fieldset until hydration completes, so
  // tabbing before then would skip them entirely.
  await expect(page.locator("form[data-slot='form']")).toHaveAttribute("aria-busy", "false");

  const emailId = await email.getAttribute("id");
  const passwordId = await password.getAttribute("id");
  expect(emailId).not.toBeNull();
  expect(passwordId).not.toBeNull();

  // Walk the document tab order from the top until the email field is reached.
  // A loop instead of a fixed count keeps the test honest about the chrome
  // (header controls, OAuth buttons) that currently precedes the form.
  let reachedEmail = false;
  for (let press = 0; press < 80 && !reachedEmail; press += 1) {
    await page.keyboard.press("Tab");
    const active = await focusedElement(page);
    reachedEmail = active.tag === "input" && active.id === emailId;
  }
  expect(reachedEmail, "Tab never reached the email field").toBe(true);
  expect((await focusedElement(page)).hasVisibleIndicator, "email has no focus indicator").toBe(
    true,
  );

  await page.keyboard.press("Tab");
  const onPassword = await focusedElement(page);
  expect(onPassword.tag).toBe("input");
  expect(onPassword.id).toBe(passwordId);
  expect(onPassword.hasVisibleIndicator, "password has no focus indicator").toBe(true);

  // The visibility toggle sits inside the password field, before the submit.
  await page.keyboard.press("Tab");
  const onToggle = await focusedElement(page);
  expect(onToggle.tag).toBe("button");
  expect(onToggle.label).toBe("Show password");
  expect(onToggle.hasVisibleIndicator, "password toggle has no focus indicator").toBe(true);

  await page.keyboard.press("Tab");
  const onSubmit = await focusedElement(page);
  expect(onSubmit.tag).toBe("button");
  expect(onSubmit.text).toContain("Sign in");
  expect(onSubmit.hasVisibleIndicator, "submit has no focus indicator").toBe(true);
});

test("Enter submits the form and the validation error is associated with the field", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");

  // Wait for hydration: the form reports aria-busy until it is interactive.
  await expect(page.locator("form[data-slot='form']")).toHaveAttribute("aria-busy", "false");

  const email = page.getByLabel("Email");
  await email.fill("not-an-email");
  await page.getByLabel("Password", { exact: true }).fill("password123");
  await email.press("Enter");

  const error = page.getByText("Enter a valid email address.");
  await expect(error).toBeVisible();
  // Validation, not a credential submission: the route did not change.
  await expect(page).toHaveURL(/\/auth\/sign-in$/);

  const errorId = await error.getAttribute("id");
  expect(errorId).not.toBeNull();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  const describedBy = (await email.getAttribute("aria-describedby")) ?? "";
  expect(describedBy.split(/\s+/)).toContain(errorId);
});

test.describe("mobile navigation dialog", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("focus moves into the dialog, Escape closes it and focus returns to the trigger", async ({
    page,
  }) => {
    await page.goto("/");

    const trigger = page.getByRole("button", { name: "Open navigation" });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();

    // The open modal hides the rest of the page from the accessibility tree,
    // so the trigger is read from the DOM rather than through getByRole.
    expect(
      await page.evaluate(() =>
        document.querySelector('[aria-haspopup="dialog"]')?.getAttribute("aria-expanded"),
      ),
    ).toBe("true");

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Focus lands on the dialog itself or on a control inside it.
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const popup = document.querySelector('[role="dialog"]');
          const active = document.activeElement;
          return Boolean(popup && active && popup.contains(active));
        }),
      )
      .toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  for (const path of ["/", "/pricing"] as const) {
    test(`${path} still renders its content`, async ({ page }) => {
      await page.goto(path);

      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });
  }
});

test("a skip link, when the shell provides one, is visible on focus and targets main", async ({
  page,
}) => {
  await page.goto("/");

  const skipLink = page.getByRole("link", { name: /skip to (main|content)/i });
  if ((await skipLink.count()) === 0) {
    // The shell currently renders no skip link, so there is nothing to focus.
    // The single main landmark is asserted in "public page structure"; this
    // test starts exercising the skip link the day one is added.
    await expect(page.getByRole("main")).toHaveCount(1);
    return;
  }

  await skipLink.focus();
  await expect(skipLink).toBeVisible();
  const href = await skipLink.getAttribute("href");
  expect(href).toBeTruthy();
  const target = page.locator(href ?? "");
  await expect(target).toHaveCount(1);
  const targetsMain = await target.evaluate(
    (element) => element.tagName === "MAIN" || Boolean(element.closest("main")),
  );
  expect(targetsMain).toBe(true);
});
