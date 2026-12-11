import fs from "node:fs";
import path from "node:path";
import {
  API_ORIGIN,
  DEMO_ACCOUNTS,
  expect,
  test as setup,
  storageStatePath,
  type DemoRole,
} from "./fixtures";

/**
 * Signs every seeded demo account in once and stores the session for the
 * browser specs.
 *
 * The sign-in is done against the Better Auth endpoint rather than the
 * `/auth/sign-in` form: the form carries a Turnstile challenge, and the API
 * origin is not reachable from the Expo web origin without the relay fixture.
 * The endpoint is the exact request the form submits, so the stored session is
 * the same one a person gets after signing in.
 *
 * A stored session that is still valid is reused, so repeated local runs never
 * touch the rate-limited endpoint. Better Auth allows three sign-ins per
 * window, so a 429 waits for the window to roll over before retrying.
 */
const RATE_LIMIT_BACKOFF_MS = 11_000;
const MAX_SIGN_IN_ATTEMPTS = 5;

for (const role of Object.keys(DEMO_ACCOUNTS) as DemoRole[]) {
  setup(`authenticate as ${role}`, async ({ playwright, request }) => {
    const statePath = storageStatePath(role);

    if (fs.existsSync(statePath)) {
      const stored = await playwright.request.newContext({
        baseURL: API_ORIGIN,
        storageState: statePath,
      });
      try {
        const session = await stored.get("/api/auth/get-session");
        const payload = session.ok() ? ((await session.json()) as { user?: unknown } | null) : null;
        if (payload?.user) return;
      } finally {
        await stored.dispose();
      }
    }

    const account = DEMO_ACCOUNTS[role];
    let response = await request.post(`${API_ORIGIN}/api/auth/sign-in/email`, {
      data: { email: account.email, password: account.password },
    });
    for (let attempt = 1; attempt < MAX_SIGN_IN_ATTEMPTS && response.status() === 429; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_BACKOFF_MS));
      response = await request.post(`${API_ORIGIN}/api/auth/sign-in/email`, {
        data: { email: account.email, password: account.password },
      });
    }
    const body = await response.text();
    expect(response.ok(), `sign-in for ${role} failed: ${response.status()} ${body}`).toBeTruthy();

    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    await request.storageState({ path: statePath });
  });
}

/**
 * Compile the Expo web entry bundle once before the specs run.
 *
 * Metro builds on demand; without this the first spec page pays the whole
 * compile inside its own timeout.
 */
setup("warm the Expo web bundle", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Verify medicines/ })).toBeVisible();
});
