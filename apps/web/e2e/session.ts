import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Waits for a signed-in surface, recovering from a throttled session read.
 *
 * Better Auth rate-limits `/api/auth/get-session` per IP address (100 requests
 * in a minute) and the whole suite shares one address, so under load a page can
 * render without an account. While the read is in error the header offers
 * "Retry loading account"; when it silently resolved to no user, reloading asks
 * again. The target still has to appear, so this only absorbs the transient
 * throttle - a page that is really broken fails the same way, just later.
 *
 * The retries are spaced past the rate-limit window so a fresh request has a
 * chance to succeed instead of burning the remaining budget.
 */
export async function expectSignedInSurface(page: Page, target: Locator): Promise<void> {
  await expect(async () => {
    if (await target.first().isVisible()) return;
    const retry = page.getByRole("button", { name: "Retry loading account" }).first();
    if (await retry.isVisible()) {
      await retry.click();
    } else {
      await page.reload();
    }
    await expect(target.first()).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000, 11_000, 11_000, 11_000] });
}
