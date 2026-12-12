import path from "node:path";
import { expect, test as base } from "../../web/node_modules/@playwright/test";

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

/**
 * The suite runs against the real browser policy.
 *
 * The Expo web bundle is served from :19000 while the API answers on :3000.
 * The development API trusts loopback origins and answers their CORS
 * preflights (see `trustedOrigins` in `packages/auth` and the API CORS
 * boundary in `apps/web/src/proxy.ts`), so the specs need no request relay:
 * the browser sends the stored session cookie exactly as a user's would.
 */
export const test = base;
