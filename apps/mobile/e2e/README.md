# Mobile end-to-end suite

Playwright drives the Expo app through its web target (react-native-web served
by Metro) and talks to the real Next.js API. The specs cover the public landing
pages, the authentication screens, the signed-in tab shell, the dashboard and
assistant, billing, settings, workspace, and user administration. They never
submit valid credentials, start a checkout, approve a payment, or call a model
provider.

## Prerequisites

- Bun 1.4.5 and the installed dependencies.
- The development infrastructure from `docker-compose.yml` (Postgres, Redis)
  started with the root `.env.local`.
- A migrated and seeded database:
  `bun run db:ensure-extensions && bun run db:push && bun run seed:rbac-demo`.
- Two servers, started from the repository root with `.env.local`:
  - the web app and API on `http://localhost:3000` (`bun run dev:web`);
  - Expo web on `http://localhost:19000`
    (`cd apps/mobile && bun --env-file=../../.env.local run web`).
- The Chromium browser: `bunx playwright install chromium` (from `apps/web`).

`@playwright/test` belongs to `apps/web`; the mobile suite reuses it from there
and does not add a dependency to `apps/mobile`.

## Running

```bash
cd apps/web
bunx playwright test --config ../mobile/playwright.config.ts --workers=1
```

One file:

```bash
cd apps/web
bunx playwright test --config ../mobile/playwright.config.ts --workers=1 ../mobile/e2e/tabs.spec.ts
```

When nothing answers on `:19000`, Playwright starts Expo web itself
(`bun --env-file=../../.env.local run web` from `apps/mobile`) and waits up to
five minutes. Set `E2E_SKIP_WEBSERVER=1` to never start it.

## Sign-in and demo accounts

`auth.setup.ts` runs first and stores a session per role in `e2e/.auth/`
(gitignored). It signs in through the Better Auth endpoint - the exact request
the sign-in form submits - because the form carries a Turnstile challenge, and
it reuses a stored session that still answers `/api/auth/get-session`. The
three sign-ins are serialized and back off for 11 seconds on a `429`, since
Better Auth allows three per window.

| Role       | Account                       | State              |
| ---------- | ----------------------------- | ------------------ |
| guest      | `guest@pharmeazor.local`      | no subscription    |
| subscriber | `subscriber@pharmeazor.local` | active Pro plan    |
| admin      | `admin@pharmeazor.local`      | administrator role |

The shared password is `Pharmeazor!Demo2026` (override with
`E2E_DEMO_PASSWORD`). A spec picks a role with:

```ts
test.use({ storageState: storageStatePath("admin") });
```

## Origin notes

The Expo web bundle is served from `:19000` while the API answers on `:3000`.
The development API trusts only its configured origin and rejects cross-origin
browser mutations, so the shared `page` fixture relays API requests with the
API's own origin metadata. The replayed request makes the server answer with
`Access-Control-Allow-Origin: http://localhost:3000`, which the browser refuses
to expose to the `:19000` page, so the relay rewrites that response header
back to the page origin (and sets `Access-Control-Allow-Credentials: true`,
which the credentialed auth fetch also requires) when it fulfills the response.
The request goes to the real server and the response is the real one.
