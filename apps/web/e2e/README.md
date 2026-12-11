# Web end-to-end suite

Playwright drives the real Next.js app against the development infrastructure
(Postgres and Redis). The specs assert pages, route guards, billing surfaces,
and API contracts; they never call a payment, email, analytics, or model
provider for real.

## Prerequisites

- Bun 1.4.5 and the frozen dependencies (`bun install --frozen-lockfile`).
- The development services from `docker-compose.yml` (Postgres, Redis, and the
  Upstash-compatible REST proxy) started with the root `.env.local`.
- A migrated and seeded database:
  `bun run db:ensure-extensions && bun run db:push && bun run seed:rbac-demo`.
- The Chromium browser: `bunx playwright install chromium` (from `apps/web`).

## Running

```bash
# everything (reuses a dev server that already listens on :3000)
bun run --cwd apps/web e2e

# one file
bun run --cwd apps/web e2e --workers=1 e2e/guards.spec.ts

# against a server you manage yourself
E2E_SKIP_WEBSERVER=1 bun run --cwd apps/web e2e
```

Without `E2E_SKIP_WEBSERVER`, Playwright starts `bun --env-file=../../.env.local
run dev:web` and waits for `http://localhost:3000`. In CI (`CI=1`) it always
starts its own server, runs with one worker, and retries twice.

## Sign-in and demo accounts

`auth.setup.ts` runs before the browser specs. It signs in the accounts created
by `bun run seed:rbac-demo` through the Better Auth API and writes their cookie
jars to `e2e/.auth/` (gitignored):

| Role       | Account                       | State              |
| ---------- | ----------------------------- | ------------------ |
| guest      | `guest@pharmeazor.local`      | no subscription    |
| subscriber | `subscriber@pharmeazor.local` | active Pro plan    |
| admin      | `admin@pharmeazor.local`      | administrator role |

A spec picks a role with:

```ts
test.use({ storageState: storageStatePath("admin") });
```

The default context is anonymous, and a still-valid stored session is reused,
so repeated local runs do not touch the rate-limited sign-in endpoint. The
shared password is `Pharmeazor!Demo2026` (override with `E2E_DEMO_PASSWORD`).

## Conventions

- Prefer accessible selectors (`getByRole`, `getByLabel`, `getByText`) that
  match the real UI copy.
- Specs must pass on a fresh database that only holds the demo accounts and
  the billing plan catalog. Create any other row a test needs, with unique
  values, and never modify the seeded accounts.
- Do not assert on third-party provider pages. With placeholder credentials the
  rails render their unavailable state, and a test must never create a real
  provider checkout.
- Keep each spec independent: no test may depend on another test's mutations.
