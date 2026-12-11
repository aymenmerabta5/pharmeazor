import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end configuration.
 *
 * The suite runs against a real Next.js server backed by the development
 * infrastructure (Postgres, Redis). Authentication is performed once per role
 * in the `setup` project and reused through storage state, so specs start from
 * a signed-in context instead of replaying the sign-in form.
 *
 * Run it from `apps/web`:
 *
 *   bun run e2e                 # local, reuses a running dev server
 *   CI=1 bun run e2e            # CI, starts its own server and retries
 */
const baseURL =
  process.env.E2E_BASE_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // One worker keeps the dev server's on-demand compilation deterministic and
  // avoids two specs racing the same database rows.
  workers: process.env.CI ? 1 : undefined,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    // Signs in the seeded demo accounts once and writes their storage state.
    // Serial on purpose: `/sign-in/email` is rate-limited, so the three
    // sign-ins must not race each other.
    { name: "setup", testMatch: /auth\.setup\.ts/, fullyParallel: false },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
  ],
  webServer: process.env.E2E_SKIP_WEBSERVER
    ? undefined
    : {
        // The same command the repository uses in development: it loads the
        // root environment file, starts Next.js with Turbopack, and keeps the
        // Eve development worker beside it.
        command: "bun --env-file=../../.env.local run dev:web",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
        stdout: "ignore",
        stderr: "pipe",
      },
});
