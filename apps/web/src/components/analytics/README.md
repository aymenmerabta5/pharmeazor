# Analytics components

The analytics components live in `packages/analytics/src/client` and are
consumed through `@repo/analytics/client`:

- provider.tsx — PostHogProvider wrapping the app, bootstraps flags via SSR.
- pageview.tsx — captures $pageview on pathname/search changes.
- components.tsx — feature flag gates, experiment gates, toolbar debug, consent banner.

Usage monorepo:

```tsx
import { PostHogProvider } from "@repo/analytics/client";
import { PostHogPageView } from "@repo/analytics/client";

<PostHogProvider bootstrapFlags={flags} distinctId={userId}>
  <PostHogPageView />
  {children}
</PostHogProvider>;
```

Proxy: Client sends to /api/ingest, which proxies to PostHog with SSRF allowlist.
