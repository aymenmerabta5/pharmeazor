import { expect, test } from "./fixtures";

/**
 * Shared conversations on the mobile web target.
 *
 * A share link is a public, read-only snapshot. The states reachable without
 * a real share row are the missing ones: a malformed token is refused by
 * shape on the device, and a well-formed token with no share answers 404 from
 * `GET /api/agent/shares/[token]`. Both land on the missing state rather than
 * a broken transcript, mirroring the web spec.
 */

test.describe("shared conversation", () => {
  test("a malformed token renders the missing state", async ({ page }) => {
    await page.goto("/share/this-token-does-not-exist");

    await expect(page.getByText("Page not found")).toBeVisible();
    await expect(page.getByText("This shared conversation is unavailable.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to home" })).toBeVisible();
  });

  test("a well-formed token with no share also renders the missing state", async ({ page }) => {
    // 40 characters from the token alphabet: the lookup reaches the server
    // and finds nothing, instead of being rejected on shape alone.
    await page.goto(`/share/${"a".repeat(40)}`);

    await expect(page.getByText("This shared conversation is unavailable.")).toBeVisible();
  });
});
