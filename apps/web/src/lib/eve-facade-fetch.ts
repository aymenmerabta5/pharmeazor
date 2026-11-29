/**
 * Canonical browser transport for the Eve facade.
 *
 * The Eve React client treats `baseUrl` as a mount prefix and always appends
 * its protocol prefix (`/eve/v1`) to every request. Pointing it at the
 * application-owned facade therefore produces
 * `/api/agent/harness/v1/eve/v1/session` in the browser.
 *
 * The facade contract is `/api/agent/harness/v1/*`, so the browser rewrites
 * only that doubled prefix on same-origin requests before they leave. Every
 * other request passes through untouched, and the Eve SDK keeps owning
 * streaming, subscriptions and cancellation.
 */

const EVE_FACADE_PATH = "/api/agent/harness/v1";
const EVE_SDK_ROUTE_PREFIX = "/eve/v1";
const EVE_SDK_FACADE_PATH = EVE_FACADE_PATH + EVE_SDK_ROUTE_PREFIX;
const INSTALLED = Symbol.for("pharmeazor.eve-facade-fetch");

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type FetchLocation = {
  readonly href: string;
  readonly origin: string;
};

type FetchScope = {
  fetch: FetchLike;
  readonly location: FetchLocation;
};

/**
 * Maps an SDK-built facade path to the canonical facade path. Returns `null`
 * for every other path so unrelated requests pass through untouched.
 */
export function canonicalEveFacadePath(pathname: string): string | null {
  if (pathname === EVE_SDK_FACADE_PATH) return EVE_FACADE_PATH;
  if (!pathname.startsWith(EVE_SDK_FACADE_PATH + "/")) return null;
  return EVE_FACADE_PATH + pathname.slice(EVE_SDK_FACADE_PATH.length);
}

function rewrittenInput(
  input: RequestInfo | URL,
  location: FetchLocation,
): RequestInfo | URL | null {
  let url: URL;
  try {
    url =
      typeof input === "string"
        ? new URL(input, location.href)
        : input instanceof URL
          ? new URL(input.href)
          : new URL(input.url);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  const canonical = canonicalEveFacadePath(url.pathname);
  if (canonical === null) return null;
  url.pathname = canonical;
  if (typeof input === "string" || input instanceof URL) return url;
  try {
    return new Request(url, input);
  } catch {
    return null;
  }
}

/**
 * Installs the one-time browser transport rewrite. Safe to call on the server
 * and more than once. The optional scope exists so the rewrite can be tested
 * without a DOM.
 */
export function installEveFacadeFetch(scope?: FetchScope): void {
  const target = (scope ?? (typeof window === "undefined" ? null : window)) as
    | (FetchScope & { [INSTALLED]?: true })
    | null;
  if (target === null || target[INSTALLED]) return;
  target[INSTALLED] = true;

  const originalFetch = target.fetch.bind(target);
  target.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rewritten = rewrittenInput(input, target.location);
    return rewritten === null ? originalFetch(input, init) : originalFetch(rewritten, init);
  };
}
