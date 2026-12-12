/**
 * Mobile end-to-end configuration.
 *
 * The Expo app is driven through its web target (react-native-web served by
 * Metro on :19000). The specs live beside the app in `e2e/`, and the session
 * setup project signs the seeded demo accounts in once so the specs start
 * from a stored state instead of replaying the sign-in form.
 *
 * Run it from `apps/web`, which owns the `@playwright/test` dependency:
 *
 *   bunx playwright test --config ../mobile/playwright.config.ts
 *
 * The config is a plain object on purpose: `@playwright/test` is not a
 * dependency of `apps/mobile`, so a bare `import` here would not resolve.
 */
export default {
  testDir: "./e2e",
  // Keep every generated file under the ignored e2e/artifacts directory.
  outputDir: "./e2e/artifacts/test-results",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // Metro serves one bundle at a time, so the suite stays serial.
  workers: 1,
  // One local retry absorbs a Metro recompile triggered by an edit made while
  // the suite runs; CI gets the usual two.
  retries: process.env.CI ? 2 : 1,
  // Metro compiles each route on first request; a fresh bundle can take a
  // minute or more.
  timeout: 120_000,
  expect: { timeout: 60_000 },
  reporter: process.env.CI
    ? [
        ["list"],
        ["html", { open: "never", outputFolder: "e2e/artifacts/html-report" }],
        ["junit", { outputFile: "e2e/artifacts/junit.xml" }],
      ]
    : "list",
  use: {
    baseURL: "http://localhost:19000",
    browserName: "chromium",
    deviceScaleFactor: 1,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // Video encoding is expensive next to a Metro server that compiles on
    // demand; the trace on the first retry carries the same evidence.
    video: "off",
  },
  projects: [
    // Signs in the seeded demo accounts once and writes their storage state.
    // Serial on purpose: `/sign-in/email` is rate-limited, so the three
    // sign-ins must not race each other.
    { name: "setup", testMatch: /auth\.setup\.ts/, fullyParallel: false },
    // Desktop web target: keeps the wide layout honest.
    {
      name: "chromium",
      dependencies: ["setup"],
      use: {
        viewport: { width: 1280, height: 720 },
        isMobile: false,
        hasTouch: false,
      },
    },
    // Phone web target: the viewport, touch and mobile meta-viewport behavior
    // the Expo web build actually ships to.
    {
      name: "phone",
      dependencies: ["setup"],
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: process.env.E2E_SKIP_WEBSERVER
    ? undefined
    : {
        command: "bun --env-file=../../.env.local run web",
        url: "http://localhost:19000",
        reuseExistingServer: !process.env.CI,
        timeout: 300_000,
        stdout: "ignore",
        stderr: "pipe",
      },
};
