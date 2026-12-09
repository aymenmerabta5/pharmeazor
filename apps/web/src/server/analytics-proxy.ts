import { env } from "@repo/config/server";
import { clientRateLimitKey } from "@/server/client-ip";
import {
  consumeSharedRateLimit,
  SharedRateLimitExceededError,
  SharedRateLimitUnavailableError,
} from "@/server/shared-rate-limit";

/**
 * The bounded same-origin analytics relay.
 *
 * Both `/api/ingest` routes and the `/ingest/:path*` rewrite go through this
 * module, so a hardening change cannot miss one copy. It bounds the request and
 * response bodies, admits a limited number of concurrent upstream requests,
 * rejects cross-origin callers, and counts requests per client IP against the
 * shared rate-limit store. It speaks the standard Request/Response API so it
 * stays a server application module rather than route transport.
 */

const MAX_REQUEST_BODY_SIZE = 1_000_000;
const MAX_RESPONSE_BODY_SIZE = 5_000_000;
const BODY_READ_TIMEOUT_MS = 10_000;
const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_PROXY_REQUESTS = 8;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_REQUESTS = 240;
let activeProxyRequests = 0;
let rateLimitWarningLogged = false;

class ProxyBodyLimitError extends Error {
  constructor(readonly source: "request" | "response") {
    super(source + " body exceeded its configured limit");
  }
}

class ProxyBodyTimeoutError extends Error {
  constructor(readonly source: "request" | "response") {
    super(source + " body exceeded its read deadline");
  }
}

function getPostHogHost(): string {
  return env.POSTHOG_HOST ?? "";
}

function jsonError(message: string, status: number, headers?: HeadersInit): Response {
  return Response.json({ error: message }, { status, headers });
}

function declaredBodyTooLarge(value: string | null, limit: number): boolean {
  if (value === null) return false;
  if (!/^\d+$/.test(value)) return true;
  const parsed = Number(value);
  return !Number.isSafeInteger(parsed) || parsed > limit;
}

function admitProxyRequest(): (() => void) | undefined {
  if (activeProxyRequests >= MAX_CONCURRENT_PROXY_REQUESTS) return undefined;
  activeProxyRequests += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeProxyRequests = Math.max(0, activeProxyRequests - 1);
  };
}

async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  source: "request" | "response",
): Promise<ArrayBuffer> {
  if (!body) return new ArrayBuffer(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void reader.cancel("body read timeout").catch(() => undefined);
  }, BODY_READ_TIMEOUT_MS);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        void reader.cancel("body limit exceeded").catch(() => undefined);
        throw new ProxyBodyLimitError(source);
      }
      chunks.push(value);
    }
    if (timedOut) throw new ProxyBodyTimeoutError(source);
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}

function safeUpstreamLogData(error: unknown): Record<string, string> {
  return {
    provider: "posthog",
    error: error instanceof Error ? error.name : "UnknownError",
  };
}

const ALLOWLIST = [
  "https://us.i.posthog.com",
  "https://eu.i.posthog.com",
  "https://app.posthog.com",
  "https://us-assets.i.posthog.com",
  "https://eu-assets.i.posthog.com",
] as const;

function isAllowlistedHost(host: string): boolean {
  try {
    const parsed = new URL(host);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    if (parsed.pathname !== "/" && parsed.pathname !== "") return false;
    return ALLOWLIST.some((allowed) => parsed.origin === allowed);
  } catch {
    return false;
  }
}

function resolveTargetHost(): string {
  const configured = getPostHogHost();
  if (!configured) return "https://us.i.posthog.com";
  if (configured.startsWith("/")) return "https://us.i.posthog.com";
  if (isAllowlistedHost(configured)) return new URL(configured).origin;
  console.warn(
    "[analytics:proxy] POSTHOG_HOST is not allowlisted; using the default PostHog ingest host",
  );
  return "https://us.i.posthog.com";
}

function targetPath(request: Request, extraPath?: string): string {
  if (extraPath !== undefined) return "/" + extraPath;
  const pathname = new URL(request.url).pathname;
  // Works for both the public `/ingest/*` path and the rewritten
  // `/api/ingest/*` destination.
  const index = pathname.indexOf("/ingest");
  if (index === -1) return "/";
  return pathname.slice(index + "/ingest".length) || "/";
}

/**
 * The relay only serves this application's own pages.
 *
 * Browsers send `Origin` on cross-origin writes and `Sec-Fetch-Site` on modern
 * requests. When either is present it must name this origin; requests without
 * them (server-side analytics clients) stay allowed because the relay carries
 * no credentials and only forwards to the PostHog allowlist.
 */
function isSameOriginRequest(request: Request): boolean {
  const requestOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin !== null) {
    if (origin === "null") return false;
    try {
      if (new URL(origin).origin !== requestOrigin) return false;
    } catch {
      return false;
    }
  } else {
    const referer = request.headers.get("referer");
    if (referer) {
      try {
        if (new URL(referer).origin !== requestOrigin) return false;
      } catch {
        return false;
      }
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  return true;
}

async function admitClient(request: Request): Promise<Response | undefined> {
  try {
    await consumeSharedRateLimit(
      clientRateLimitKey(request, "analytics:ingest"),
      RATE_LIMIT_REQUESTS,
      RATE_LIMIT_WINDOW_MS,
    );
    return undefined;
  } catch (error) {
    if (error instanceof SharedRateLimitExceededError) {
      return jsonError("Too many analytics requests", 429, { "Retry-After": "1" });
    }
    if (error instanceof SharedRateLimitUnavailableError) {
      // Analytics is not worth failing closed over: the body limits and the
      // concurrency semaphore still bound the upstream work.
      if (!rateLimitWarningLogged) {
        rateLimitWarningLogged = true;
        console.warn("[analytics:proxy] shared rate limiter unavailable; continuing bounded", {
          error: error.name,
        });
      }
      return undefined;
    }
    throw error;
  }
}

export async function proxyAnalyticsRequest(
  request: Request,
  extraPath?: string,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return jsonError("Cross-origin analytics requests are not allowed", 403);
  }
  const rateLimited = await admitClient(request);
  if (rateLimited) return rateLimited;

  const targetHost = resolveTargetHost();
  const targetUrl = targetHost + targetPath(request, extraPath) + new URL(request.url).search;
  if (!isAllowlistedHost(new URL(targetUrl).origin)) {
    return jsonError("Invalid target host", 400);
  }

  const release = admitProxyRequest();
  if (!release) {
    return jsonError("Analytics proxy is busy", 503, { "Retry-After": "1" });
  }
  try {
    const contentEncoding = request.headers.get("content-encoding")?.trim().toLowerCase();
    if (contentEncoding && contentEncoding !== "identity") {
      return jsonError("Compressed request bodies are not supported", 415);
    }
    if (declaredBodyTooLarge(request.headers.get("content-length"), MAX_REQUEST_BODY_SIZE)) {
      return jsonError("Payload too large", 413);
    }
    let rawBody: ArrayBuffer | undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      rawBody = await readBoundedBody(request.body, MAX_REQUEST_BODY_SIZE, "request");
    }

    const headers: Record<string, string> = {};
    const forwardHeaders = [
      "content-type",
      "accept",
      "user-agent",
      "x-posthog-lib",
      "x-posthog-lib-version",
    ];
    for (const name of forwardHeaders) {
      const value = request.headers.get(name);
      if (value) headers[name] = value;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let upstream: Response;
    let resBody: ArrayBuffer;
    try {
      upstream = await fetch(targetUrl, {
        method: request.method,
        headers,
        body: rawBody,
        cache: "no-store",
        redirect: "manual",
        signal: controller.signal,
      });
      if (declaredBodyTooLarge(upstream.headers.get("content-length"), MAX_RESPONSE_BODY_SIZE)) {
        void upstream.body?.cancel("response body limit exceeded").catch(() => undefined);
        throw new ProxyBodyLimitError("response");
      }
      resBody = await readBoundedBody(upstream.body, MAX_RESPONSE_BODY_SIZE, "response");
    } finally {
      clearTimeout(timeout);
    }
    // No CORS headers: the relay is same-origin only.
    const responseHeaders = new Headers();
    for (const name of ["content-type", "cache-control"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    return new Response(resBody, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    if (error instanceof ProxyBodyLimitError && error.source === "request") {
      return jsonError("Payload too large", 413);
    }
    if (error instanceof ProxyBodyTimeoutError && error.source === "request") {
      return jsonError("Request body timeout", 408);
    }
    console.error("[analytics:proxy] Upstream fetch failed", safeUpstreamLogData(error));
    const status =
      error instanceof ProxyBodyTimeoutError ||
      (error instanceof Error && error.name === "AbortError")
        ? 504
        : 502;
    return jsonError("Upstream error", status);
  } finally {
    release();
  }
}

export function analyticsProxyOptionsResponse(): Response {
  return new Response(null, { status: 204, headers: { Allow: "GET, HEAD, POST, OPTIONS" } });
}
