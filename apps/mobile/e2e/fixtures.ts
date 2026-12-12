import path from "node:path";
import { expect, test as base, type Page } from "../../web/node_modules/@playwright/test";

/**
 * Shared mobile e2e fixtures.
 *
 * `@playwright/test` is a dependency of `apps/web`, not of `apps/mobile`, so
 * this suite reuses it through the workspace path instead of adding a second
 * copy to the mobile package. Run the suite from `apps/web`:
 *
 *   bunx playwright test --config ../mobile/playwright.config.ts
 *
 * The demo accounts are created by `bun run seed:rbac-demo`:
 *
 *   guest@pharmeazor.local        role "user"   no subscription
 *   subscriber@pharmeazor.local   role "user"   active Pro subscription
 *   admin@pharmeazor.local        role "admin"  no subscription
 *
 * `auth.setup.ts` signs each one in once and stores the session, so a spec
 * selects a role with `test.use({ storageState: storageStatePath("admin") })`
 * instead of replaying the sign-in form.
 */
export { expect };

export const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "Pharmeazor!Demo2026";

export const DEMO_ACCOUNTS = {
  guest: { email: "guest@pharmeazor.local", password: DEMO_PASSWORD },
  subscriber: { email: "subscriber@pharmeazor.local", password: DEMO_PASSWORD },
  admin: { email: "admin@pharmeazor.local", password: DEMO_PASSWORD },
} as const;

export type DemoRole = keyof typeof DEMO_ACCOUNTS;

/** Absolute path of the storage state written by the setup project. */
export function storageStatePath(role: DemoRole): string {
  return path.join(__dirname, ".auth", `${role}.json`);
}

/** The Next.js application origin that also serves the API the app calls. */
export const API_ORIGIN = "http://localhost:3000";

/** The Expo web origin the specs drive (the Playwright `baseURL`). */
export const EXPO_WEB_ORIGIN = "http://localhost:19000";

/**
 * The suite runs against the real browser policy.
 *
 * The Expo web bundle is served from :19000 while the API answers on :3000.
 * The development API trusts loopback origins and answers their CORS
 * preflights (see `trustedOrigins` in `packages/auth` and the API CORS
 * boundary in `apps/web/src/proxy.ts`), so the shared page fixture needs no
 * request relay: the browser sends the stored session cookie exactly as a
 * user's would.
 */

/**
 * Relay API calls through Playwright with the API's own origin metadata.
 *
 * Kept for a spec that deliberately replays a request with same-origin
 * headers. Because the replayed request carries the API origin, the server
 * answers with `Access-Control-Allow-Origin: <API origin>`, which the browser
 * refuses to expose to the :19000 page - fulfilling the response through
 * Playwright does not bypass that check, so the relay rewrites the
 * allow-origin back to the page origin for the response it actually served.
 *
 * A request cancelled by a navigation is aborted silently: the page has moved
 * on and there is nobody left to receive the response.
 */
export async function relayApiRequests(page: Page): Promise<void> {
  await page.route(`${API_ORIGIN}/**`, async (route) => {
    const headers = { ...route.request().headers() };
    headers.origin = API_ORIGIN;
    headers["sec-fetch-site"] = "same-origin";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await route.fetch({ headers });
        await route.fulfill({
          response,
          headers: {
            "access-control-allow-origin": EXPO_WEB_ORIGIN,
            "access-control-allow-credentials": "true",
          },
        });
        return;
      } catch {
        if (attempt === 1) await route.abort().catch(() => undefined);
      }
    }
  });
}

export const test = base;
