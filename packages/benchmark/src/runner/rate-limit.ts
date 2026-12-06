import type { RateLimitConfig } from "../config/generation";

export type RateLimitKind = "requests_per_minute" | "requests_per_day" | "tokens_per_day";

/**
 * The next call would exceed a hard quota. The runner stops the run and leaves
 * the remaining questions pending so a later resume can continue them.
 */
export class RateLimitExceededError extends Error {
  constructor(
    public readonly kind: RateLimitKind,
    public readonly limit: number,
    public readonly used: number,
  ) {
    super(`rate limit ${kind} reached: used ${used} of ${limit}`);
    this.name = "RateLimitExceededError";
  }
}

export interface RateLimiter {
  /** Block until the next call is safe under the per-minute limits. */
  waitForSlot(estimatedTokens: number): Promise<void>;
  /** Record actual tokens used by a call, after it returns. */
  recordUsage(tokens: number): void;
  /** Tokens used in the current 60 s sliding window. */
  tokensInWindow(): number;
  /** Total tokens used since this limiter was created. */
  totalTokens(): number;
  /** Requests counted against today's quota. */
  requestsToday(): number;
  /** Tokens counted against today's quota. */
  tokensToday(): number;
  /**
   * Throws `RateLimitExceededError` when one more call cannot fit inside the
   * daily request or token ceiling. Call before `waitForSlot`, so a run stops
   * instead of queuing forever.
   */
  assertDailyCapacity(estimatedTokens: number): void;
}

/** A sleep shorter than this can spin without advancing the clock measurably. */
const MIN_SLEEP_MS = 25;
/** No single sleep may exceed one window plus this slack. */
const WINDOW_SLACK_MS = 1_000;

function utcDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Minimum spacing between two calls.
 *
 * With `pace_by_tokens` the limiter spends the per-minute token budget evenly
 * over the window instead of firing a burst until the window is full and then
 * sleeping for the remainder of the minute. The configured interval remains a
 * floor, and the sliding-window check remains as a backstop when the estimate
 * undershoots actual usage.
 */
export function minimumIntervalMs(config: RateLimitConfig, estimatedTokens: number): number {
  const floor = config.min_interval_between_calls_ms;
  if (config.pace_by_tokens !== true || config.max_tokens_per_minute <= 0) return floor;

  const sustainable =
    (Math.max(estimatedTokens, 0) * config.window_ms) / config.max_tokens_per_minute;
  return Math.max(floor, sustainable);
}

/**
 * Sliding-window rate limiter for Groq's free tier.
 *
 * Enforces:
 *   - min_interval_between_calls_ms (request pacing)
 *   - max_requests_per_minute (request-rate ceiling)
 *   - max_tokens_per_minute over a 60 s sliding window (token-rate ceiling)
 *   - max_requests_per_day / max_tokens_per_day (daily ceiling)
 *
 * The token window is the binding constraint for this benchmark: at
 * ~2000 tokens per call, 30 calls/min would use ~60 K tokens/min, which
 * is 7.5x the free-tier ceiling. The min interval alone is not enough.
 */
export function createRateLimiter(
  config: RateLimitConfig,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onWait?: (ms: number) => void,
): RateLimiter {
  const windowEvents: { ts: number; tokens: number }[] = [];
  const requestTimes: number[] = [];
  let lastCallTs = 0;
  let total = 0;

  let dayKey = utcDayKey(now());
  let dailyRequests = 0;
  let dailyTokens = 0;

  function rollDay(current: number): void {
    const key = utcDayKey(current);
    if (key !== dayKey) {
      dayKey = key;
      dailyRequests = 0;
      dailyTokens = 0;
    }
  }

  function prune(current: number): void {
    const cutoff = current - config.window_ms;
    while (windowEvents.length > 0 && windowEvents[0]!.ts < cutoff) {
      windowEvents.shift();
    }
    while (requestTimes.length > 0 && requestTimes[0]! < cutoff) {
      requestTimes.shift();
    }
  }

  return {
    async waitForSlot(estimatedTokens: number): Promise<void> {
      // A non-finite estimate cannot be bounded, and sleeping on it would
      // either spin or park forever. Reject it before the loop.
      if (!Number.isFinite(estimatedTokens) || estimatedTokens < 0) {
        throw new Error("rate limiter needs a finite token estimate");
      }
      while (true) {
        const current = now();
        rollDay(current);
        const sinceLast = current - lastCallTs;
        const waitMinInterval = Math.max(0, minimumIntervalMs(config, estimatedTokens) - sinceLast);

        prune(current);
        const windowUsed = windowEvents.reduce((sum, e) => sum + e.tokens, 0);
        const waitTokenBudget =
          windowUsed + estimatedTokens > config.max_tokens_per_minute
            ? windowEvents[0]
              ? windowEvents[0].ts + config.window_ms - current + 50
              : 0
            : 0;

        const waitRequestBudget =
          requestTimes.length >= config.max_requests_per_minute
            ? (requestTimes[0] ?? current) + config.window_ms - current + 50
            : 0;

        const waitMs = Math.max(waitMinInterval, waitTokenBudget, waitRequestBudget);
        if (!Number.isFinite(waitMs)) {
          throw new Error(
            "rate limiter produced a non-finite wait; check the rate-limit configuration",
          );
        }
        if (waitMs <= 0) {
          lastCallTs = now();
          requestTimes.push(lastCallTs);
          dailyRequests += 1;
          return;
        }
        // Bound one sleep and never spin on a sub-millisecond remainder. The
        // loop re-evaluates, so a clamped sleep can never overshoot the window.
        const bounded = Math.min(
          Math.max(waitMs, MIN_SLEEP_MS),
          config.window_ms + WINDOW_SLACK_MS,
        );
        onWait?.(bounded);
        await sleep(bounded);
      }
    },

    recordUsage(tokens: number): void {
      if (tokens <= 0) return;
      const current = now();
      rollDay(current);
      windowEvents.push({ ts: current, tokens });
      total += tokens;
      dailyTokens += tokens;
    },

    tokensInWindow(): number {
      prune(now());
      return windowEvents.reduce((sum, e) => sum + e.tokens, 0);
    },

    totalTokens(): number {
      return total;
    },

    requestsToday(): number {
      rollDay(now());
      return dailyRequests;
    },

    tokensToday(): number {
      rollDay(now());
      return dailyTokens;
    },

    assertDailyCapacity(estimatedTokens: number): void {
      rollDay(now());
      if (dailyRequests + 1 > config.max_requests_per_day) {
        throw new RateLimitExceededError(
          "requests_per_day",
          config.max_requests_per_day,
          dailyRequests,
        );
      }
      if (dailyTokens + estimatedTokens > config.max_tokens_per_day) {
        throw new RateLimitExceededError("tokens_per_day", config.max_tokens_per_day, dailyTokens);
      }
    },
  };
}
