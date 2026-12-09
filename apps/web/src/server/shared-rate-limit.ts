/**
 * Shared fixed-window rate limiting for route handlers.
 *
 * The application's rate-limit policy in `packages/services` counts against
 * the Upstash Redis REST store under the `ghostinit:api-rate:` namespace. This
 * module speaks to the same store and namespace so a web route shares capacity
 * with the rest of the deployment instead of keeping a per-process counter
 * that multiplies by the replica count. It is a small local mirror, not a
 * second store.
 *
 * When Redis is not configured (local development and tests) an in-process
 * fixed window keeps the route bounded. Callers that must fail closed in
 * production handle `SharedRateLimitUnavailableError` themselves.
 */

const LOCAL_BUCKET_LIMIT = 10_000;
const MAX_KEY_LENGTH = 512;
const MAX_POLICY_LIMIT = 1_000_000;
const MAX_WINDOW_MS = 86_400_000;
const REDIS_DEADLINE_MS = 2_500;
const KEY_PREFIX = "ghostinit:api-rate:";

const localHits = new Map<string, { count: number; resetAt: number }>();

// INCR and the first PEXPIRE run atomically, so a replica cannot read a
// counter without an expiry or extend a window it does not own.
const redisScript = [
  "local window = tonumber(ARGV[1])",
  "if not window or window < 1 then return redis.error_reply('invalid window') end",
  "local count = redis.call('INCR', KEYS[1])",
  "local ttl = redis.call('PTTL', KEYS[1])",
  "if count == 1 or ttl < 0 then",
  "  redis.call('PEXPIRE', KEYS[1], window)",
  "  ttl = window",
  "end",
  "return { count, ttl }",
].join("\n");

export class SharedRateLimitExceededError extends Error {
  constructor() {
    super("Too many requests. Try again later.");
    this.name = "SharedRateLimitExceededError";
  }
}

export class SharedRateLimitUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SharedRateLimitUnavailableError";
  }
}

interface RedisTarget {
  readonly endpoint: URL;
  readonly token: string;
}

function permitsLoopbackHttp(): boolean {
  const environment = process.env.NODE_ENV;
  return environment === "development" || environment === "test";
}

function sharedRedis(): RedisTarget | null {
  const rawUrl = process.env.UPSTASH_REDIS_REST_URL ?? "";
  const rawToken = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
  const url = rawUrl.trim();
  const token = rawToken.trim();
  const urlConfigured = Boolean(url && !url.startsWith("REPLACE_WITH"));
  const tokenConfigured = Boolean(token && !token.startsWith("REPLACE_WITH"));
  if (!urlConfigured && !tokenConfigured) return null;
  if (!urlConfigured || !tokenConfigured) {
    throw new SharedRateLimitUnavailableError(
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be configured together",
    );
  }
  let base: URL;
  try {
    base = new URL(url);
  } catch {
    throw new SharedRateLimitUnavailableError("UPSTASH_REDIS_REST_URL is invalid");
  }
  const loopbackDevelopment =
    permitsLoopbackHttp() && base.protocol === "http:" && isLoopback(base.hostname);
  if (base.protocol !== "https:" && !loopbackDevelopment) {
    throw new SharedRateLimitUnavailableError(
      "UPSTASH_REDIS_REST_URL must use HTTPS; loopback HTTP is development-only",
    );
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new SharedRateLimitUnavailableError("UPSTASH_REDIS_REST_URL must be a bare origin");
  }
  return { endpoint: new URL("/pipeline", base), token };
}

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "[::1]" || host === "::1" || host === "127.0.0.1";
}

function validatePolicy(key: string, limit: number, windowMs: number): void {
  if (
    !key ||
    key.length > MAX_KEY_LENGTH ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_POLICY_LIMIT ||
    !Number.isSafeInteger(windowMs) ||
    windowMs < 1 ||
    windowMs > MAX_WINDOW_MS
  ) {
    throw new SharedRateLimitUnavailableError("Rate-limit policy is invalid");
  }
}

function checkLocal(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const current = localHits.get(key);
  if (!current || now >= current.resetAt) {
    if (!current && localHits.size >= LOCAL_BUCKET_LIMIT) {
      for (const [candidate, bucket] of localHits) {
        if (now >= bucket.resetAt) localHits.delete(candidate);
      }
      if (localHits.size >= LOCAL_BUCKET_LIMIT) {
        throw new SharedRateLimitUnavailableError("Local rate-limit capacity is exhausted");
      }
    }
    localHits.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  current.count += 1;
  if (current.count > limit) throw new SharedRateLimitExceededError();
}

async function checkShared(
  redis: RedisTarget,
  key: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(redis.endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + redis.token,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify([["EVAL", redisScript, 1, KEY_PREFIX + key, String(windowMs)]]),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(REDIS_DEADLINE_MS),
    });
  } catch {
    throw new SharedRateLimitUnavailableError("Shared rate limiter is unavailable");
  }
  if (!response.ok) {
    throw new SharedRateLimitUnavailableError("Shared rate limiter rejected the request");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new SharedRateLimitUnavailableError("Shared rate limiter returned invalid JSON");
  }
  if (
    !Array.isArray(payload) ||
    payload.length !== 1 ||
    typeof payload[0] !== "object" ||
    !payload[0]
  ) {
    throw new SharedRateLimitUnavailableError("Shared rate limiter returned an invalid envelope");
  }
  const entry = payload[0] as Record<string, unknown>;
  if (typeof entry.error === "string") {
    throw new SharedRateLimitUnavailableError("Shared rate limiter rejected the atomic command");
  }
  const result = entry.result;
  if (!Array.isArray(result) || result.length !== 2) {
    throw new SharedRateLimitUnavailableError("Shared rate limiter returned an invalid result");
  }
  const count = typeof result[0] === "number" ? result[0] : Number.NaN;
  const ttl = typeof result[1] === "number" ? result[1] : Number.NaN;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new SharedRateLimitUnavailableError("Shared rate limiter returned an invalid counter");
  }
  if (!Number.isSafeInteger(ttl) || ttl < 0 || ttl > windowMs) {
    throw new SharedRateLimitUnavailableError("Shared rate limiter returned an invalid expiry");
  }
  if (count > limit) throw new SharedRateLimitExceededError();
}

/**
 * Count one request against `key`.
 *
 * Resolves when the request fits the window. Throws
 * `SharedRateLimitExceededError` when the budget is spent and
 * `SharedRateLimitUnavailableError` when the policy or store cannot be used.
 */
export async function consumeSharedRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  validatePolicy(key, limit, windowMs);
  const redis = sharedRedis();
  if (redis) {
    await checkShared(redis, key, limit, windowMs);
    return;
  }
  checkLocal(key, limit, windowMs);
}
