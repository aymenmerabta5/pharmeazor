import fs from "node:fs";
import { expect, test as setup } from "@playwright/test";
import { DEMO_ACCOUNTS, storageStatePath, type DemoRole } from "./fixtures";

/**
 * Signs every seeded demo account in through the Better Auth endpoint and
 * saves the resulting cookie jar. The browser specs consume those files, so
 * this runs once per suite instead of once per test.
 *
 * A stored session that is still valid is reused: repeated local runs then
 * never touch the rate-limited sign-in endpoint. Better Auth allows three
 * sign-ins per window, so a 429 waits for the window to roll over before the
 * request is repeated.
 */
const RATE_LIMIT_BACKOFF_MS = 11_000;
const MAX_SIGN_IN_ATTEMPTS = 5;

for (const role of Object.keys(DEMO_ACCOUNTS) as DemoRole[]) {
  setup(`authenticate as ${role}`, async ({ baseURL, playwright, request }) => {
    const statePath = storageStatePath(role);

    if (fs.existsSync(statePath)) {
      const stored = await playwright.request.newContext({ baseURL, storageState: statePath });
      try {
        const session = await stored.get("/api/auth/get-session");
        const payload = session.ok() ? ((await session.json()) as { user?: unknown } | null) : null;
        if (payload?.user) return;
      } finally {
        await stored.dispose();
      }
    }

    const account = DEMO_ACCOUNTS[role];
    let response = await request.post("/api/auth/sign-in/email", {
      data: { email: account.email, password: account.password },
    });
    for (let attempt = 1; attempt < MAX_SIGN_IN_ATTEMPTS && response.status() === 429; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_BACKOFF_MS));
      response = await request.post("/api/auth/sign-in/email", {
        data: { email: account.email, password: account.password },
      });
    }
    const body = await response.text();
    expect(response.ok(), `sign-in for ${role} failed: ${response.status()} ${body}`).toBeTruthy();
    await request.storageState({ path: statePath });
  });
}
