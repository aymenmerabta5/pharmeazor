import path from "node:path";

/**
 * Shared e2e fixtures.
 *
 * The demo accounts are created by `bun run seed:rbac-demo`:
 *
 *   guest@pharmeazor.local        role "user"   no subscription
 *   subscriber@pharmeazor.local   role "user"   active Pro subscription
 *   admin@pharmeazor.local        role "admin"  no subscription
 *
 * `auth.setup.ts` signs each one in once and stores the session cookie, so a
 * spec selects a role with `test.use({ storageState: storageStatePath("admin") })`
 * instead of replaying the sign-in form.
 */
export const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "Pharmeazor!Demo2026";

export const DEMO_ACCOUNTS = {
  guest: { email: "guest@pharmeazor.local", password: DEMO_PASSWORD },
  subscriber: { email: "subscriber@pharmeazor.local", password: DEMO_PASSWORD },
  admin: { email: "admin@pharmeazor.local", password: DEMO_PASSWORD },
} as const;

export type DemoRole = keyof typeof DEMO_ACCOUNTS;

/**
 * Absolute path of the storage state written by the setup project.
 *
 * `__dirname` is used on purpose: Playwright transpiles the specs to CommonJS,
 * where `import.meta` is not available.
 */
export function storageStatePath(role: DemoRole): string {
  return path.join(__dirname, ".auth", `${role}.json`);
}
