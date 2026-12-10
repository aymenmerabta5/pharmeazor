import type { NextConfig } from "next";
import { createHash } from "node:crypto";
import { withEve, type WithEveConfigFunction } from "eve/next";
import createNextIntlPlugin from "next-intl/plugin";
import { LEGACY_BILLING_REDIRECTS } from "./src/features/app-shell/navigation-model";
import {
  INLINE_SCRIPT_LOCALES,
  LOCALE_BOOTSTRAP_SCRIPT,
  THEME_BOOTSTRAP_SCRIPT,
  localeRequestScript,
} from "./src/lib/inline-scripts";

function inlineScriptHash(script: string): string {
  return "'sha256-" + createHash("sha256").update(script, "utf8").digest("base64") + "'";
}

/**
 * CSP hashes for the inline scripts the root layout owns (the locale request
 * script has one variant per locale). They are derived from the same constants
 * the layout renders, so they cannot drift from the page.
 */
const INLINE_SCRIPT_HASHES = [
  THEME_BOOTSTRAP_SCRIPT,
  LOCALE_BOOTSTRAP_SCRIPT,
  ...INLINE_SCRIPT_LOCALES.map((locale) => localeRequestScript(locale)),
].map(inlineScriptHash);

const config: NextConfig = {
  // Cache Components keeps static shells and Partial Prerendering available.
  // On self-hosted horizontal replicas, configure and verify the appropriate
  // Next.js cacheHandler/cacheHandlers against shared storage. --cache redis
  // configures the application cache only; it does not configure Next.js.
  cacheComponents: true,
  // Prefetch the shared App Shell instead of duplicating a full route payload
  // for every visible link. The app has no `prefetch={true}` navigations that
  // rely on the legacy full-route prefetch, so every link uses the default
  // App Shell contract.
  partialPrefetching: true,
  experimental: {
    // Limit local prerender worker copies; CI keeps Next's default parallelism.
    ...(process.env.CI ? {} : { cpus: 2 }),
    // Reclaim persisted compiler cache between local development snapshots.
    turbopackMemoryEviction:
      process.env.NODE_ENV === "development" && !process.env.CI ? "full" : "auto",
  },
  // Native SDK loading avoids compiling large provider graphs on unrelated routes.
  serverExternalPackages: ["stripe", "@chargily/chargily-pay"],
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    // Next.js and the locale bootstrap emit inline hydration scripts. A
    // per-request nonce would force every route to be dynamic and, per the
    // Next.js CSP guide, is incompatible with Partial Prerendering, which
    // Cache Components keeps enabled: a prerendered shell cannot carry a
    // request nonce for Next's own bootstrap scripts. A hash list covering
    // only the three scripts this layout owns would also silently drop
    // 'unsafe-inline' (CSP3 ignores it when any hash is present) and block
    // Next's scripts, so the hashes are opt-in until framework scripts are
    // covered by a nonce/hash path. See INLINE_SCRIPT_HASHES above.
    // React needs unsafe-eval only in dev.
    // Test runners can launch the development server with NODE_ENV=test, so
    // treat that explicit non-production mode as development diagnostics too.
    const allowsDevelopmentDiagnostics =
      process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
    const convexConnectSources = "";
    const inlineScriptSources =
      process.env.CSP_INLINE_SCRIPT_HASHES === "true"
        ? INLINE_SCRIPT_HASHES.join(" ")
        : "'unsafe-inline'";

    // Cloudflare Turnstile loads its widget script and renders the challenge
    // in an iframe, so the challenge host is allowed explicitly.
    const turnstileSources = "https://challenges.cloudflare.com";
    const contentSecurityPolicy =
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' " +
      inlineScriptSources +
      " " +
      turnstileSources +
      (allowsDevelopmentDiagnostics ? " 'unsafe-eval'" : "") +
      "; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; worker-src 'self' blob:; connect-src 'self' https://us.i.posthog.com " +
      turnstileSources +
      convexConnectSources +
      "; frame-src " +
      turnstileSources +
      "; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';";
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-XSS-Protection",
            value: "0",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
          },
          {
            key: "Strict-Transport-Security",
            // preload omitted by default — see securityHeaders comment
            value: "max-age=63072000; includeSubDomains",
          },
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy,
          },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [],
  },
  outputFileTracingIncludes: {
    "/api/pdf": [
      "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf",
      "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf",
      "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSerif.ttf",
      "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSerif-Bold.ttf",
    ],
  },
  async redirects() {
    return [
      { source: "/plans", destination: "/pricing", permanent: false },
      ...LEGACY_BILLING_REDIRECTS.map(({ path, destination }) => ({
        source: path,
        destination,
        permanent: false,
      })),
    ];
  },
  async rewrites() {
    return [
      {
        // The analytics SDK talks to a same-origin path. Send it through the
        // bounded handler in src/app/api/ingest instead of proxying straight to
        // PostHog: the handler owns the body limits, concurrency admission,
        // same-origin check and per-client rate limit.
        source: "/ingest/:path*",
        destination: "/api/ingest/:path*",
      },
    ];
  },
  transpilePackages: [
    "@repo/analytics",
    "@repo/api",
    "@repo/auth",
    "@repo/billing",
    "@repo/config",
    "@repo/contracts",
    "@repo/database",
    "@repo/email",
    "@repo/kernel",
    "@repo/modules",
    "@repo/observability",
    "@repo/services",
    "@repo/ui",
  ],
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const withEveConfig = withEve(withNextIntl(config), {
  eveRoot: "../harness",
});

// Eve returns a Next config function, so resolve it before normalizing fields.
const nextConfig: WithEveConfigFunction<NextConfig> = async (phase, context) => {
  const resolved = await withEveConfig(phase, context);
  const experimental = resolved.experimental;
  if (!experimental || !Reflect.has(experimental, "turbo")) return resolved;
  const normalizedExperimental = { ...experimental };
  Reflect.deleteProperty(normalizedExperimental, "turbo");
  return { ...resolved, experimental: normalizedExperimental };
};

export default nextConfig;
