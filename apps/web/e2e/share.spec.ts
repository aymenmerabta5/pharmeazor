import { expect, test } from "@playwright/test";

/**
 * Shared conversations.
 *
 * A share link is a public, read-only snapshot. The only state reachable
 * without a real share row is the error path: the route calls `notFound()`
 * when the token is unknown or malformed, so both cases must land on the
 * not-found page rather than a broken transcript.
 *
 * The route streams through a Suspense boundary, so the 404 UI arrives inside
 * an already-committed response: the HTTP status is 200 and the not-found page
 * is what a visitor actually sees. The assertions therefore target the page,
 * not the status line.
 */
test.use({ locale: "en-US" });

test.describe("shared conversation", () => {
  test("a malformed token renders the not-found page", async ({ page }) => {
    await page.goto("/share/this-token-does-not-exist");

    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await expect(
      page.getByText("The page you are looking for does not exist or was moved."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to home" })).toHaveAttribute("href", "/");
  });

  test("a well-formed token with no share also renders the not-found page", async ({ page }) => {
    // 40 characters from the token alphabet: the lookup reaches the database
    // and finds nothing, instead of being rejected on shape alone.
    await page.goto(`/share/${"a".repeat(40)}`);

    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  });
});
