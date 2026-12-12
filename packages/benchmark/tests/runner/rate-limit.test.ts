import { describe, expect, it } from "bun:test";
import {
  createRateLimiter,
  minimumIntervalMs,
  RateLimitExceededError,
} from "../../src/runner/rate-limit";
import {
  RATE_LIMITS_FREE_TIER,
  scaleRateLimits,
  type RateLimitConfig,
} from "../../src/config/generation";
import { estimatePromptTokens } from "../../src/runner/chat";

const config: RateLimitConfig = {
  max_requests_per_minute: 30,
  max_requests_per_day: 2,
  max_tokens_per_minute: 8000,
  max_tokens_per_day: 1000,
  window_ms: 60_000,
  target_max_tokens_per_call: 4000,
  min_interval_between_calls_ms: 0,
};

describe("createRateLimiter daily caps", () => {
  it("counts requests and tokens against the day", async () => {
    const limiter = createRateLimiter(config, () => 1_000);
    await limiter.waitForSlot(100);
    limiter.recordUsage(200);
    expect(limiter.requestsToday()).toBe(1);
    expect(limiter.tokensToday()).toBe(200);
  });

  it("throws before exceeding the daily request cap", async () => {
    const limiter = createRateLimiter(config, () => 1_000);
    await limiter.waitForSlot(100);
    await limiter.waitForSlot(100);
    expect(() => limiter.assertDailyCapacity(100)).toThrow(RateLimitExceededError);
  });

  it("throws before exceeding the daily token cap", () => {
    const limiter = createRateLimiter(config, () => 1_000);
    limiter.recordUsage(950);
    expect(() => limiter.assertDailyCapacity(100)).toThrow(RateLimitExceededError);
  });

  it("resets at the UTC day boundary", async () => {
    let now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const limiter = createRateLimiter(config, () => now);
    await limiter.waitForSlot(100);
    await limiter.waitForSlot(100);
    expect(() => limiter.assertDailyCapacity(100)).toThrow(RateLimitExceededError);

    now = Date.UTC(2026, 0, 2, 0, 0, 1);
    expect(limiter.requestsToday()).toBe(0);
    expect(() => limiter.assertDailyCapacity(100)).not.toThrow();
  });
});

describe("estimate ceiling wiring", () => {
  it("uses target_max_tokens_per_call from the rate-limit config as the single-source ceiling", () => {
    expect(RATE_LIMITS_FREE_TIER.target_max_tokens_per_call).toBe(4000);
    expect(estimatePromptTokens("x".repeat(40_000), "", 2048)).toBe(
      RATE_LIMITS_FREE_TIER.target_max_tokens_per_call,
    );
    expect(estimatePromptTokens("abcd", "", 100)).toBe(101);
  });

  it("does not scale the per-call ceiling with the key ring", () => {
    expect(scaleRateLimits(config, 6).target_max_tokens_per_call).toBe(
      config.target_max_tokens_per_call,
    );
  });
});

describe("scaleRateLimits", () => {
  it("multiplies the per-account ceilings by the key count", () => {
    const scaled = scaleRateLimits(config, 3);
    expect(scaled.max_requests_per_minute).toBe(90);
    expect(scaled.max_requests_per_day).toBe(6);
    expect(scaled.max_tokens_per_minute).toBe(24_000);
    expect(scaled.max_tokens_per_day).toBe(3_000);
    expect(scaled.min_interval_between_calls_ms).toBe(config.min_interval_between_calls_ms);
    expect(scaled.window_ms).toBe(config.window_ms);
  });

  it("returns the same object for a single key", () => {
    expect(scaleRateLimits(config, 1)).toBe(config);
  });

  it("treats a non-positive or non-finite count as one key", () => {
    expect(scaleRateLimits(config, 0)).toBe(config);
    expect(scaleRateLimits(config, -2)).toBe(config);
    expect(scaleRateLimits(config, Number.NaN)).toBe(config);
  });
});

describe("minimumIntervalMs", () => {
  it("keeps the configured floor when token pacing is off", () => {
    expect(minimumIntervalMs({ ...config, min_interval_between_calls_ms: 2000 }, 2400)).toBe(2000);
  });

  it("spreads a single key's token budget across the minute", () => {
    const paced = { ...config, min_interval_between_calls_ms: 0, pace_by_tokens: true };
    expect(minimumIntervalMs(paced, 2400)).toBe(18_000);
  });

  it("spreads the ring's budget across the minute", () => {
    const paced = { ...config, min_interval_between_calls_ms: 0, pace_by_tokens: true };
    const ring = scaleRateLimits(paced, 6);
    expect(minimumIntervalMs(ring, 2400)).toBe(3_000);
  });

  it("never goes below the configured floor", () => {
    const paced = { ...config, min_interval_between_calls_ms: 5000, pace_by_tokens: true };
    expect(minimumIntervalMs(paced, 100)).toBe(5000);
  });
});

describe("ring pacing", () => {
  it("spends a six-key budget in short waits, not a minute-long stall", async () => {
    let now = 1_000_000;
    const waits: number[] = [];
    const limiter = createRateLimiter(
      scaleRateLimits(RATE_LIMITS_FREE_TIER, 6),
      () => now,
      async (ms) => {
        waits.push(ms);
        now += ms;
      },
    );

    for (let call = 0; call < 50; call += 1) {
      await limiter.waitForSlot(2_400);
      limiter.recordUsage(2_400);
    }

    // The old fixed 2 s interval filled the 8 K TPM window after three calls
    // and then slept for the rest of the minute. With six keys and token
    // pacing, every wait stays inside one sustainable slot.
    expect(waits.length).toBeGreaterThan(0);
    expect(Math.max(...waits)).toBeLessThanOrEqual(5_000);
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(200_000);
  });

  it("reports the wait before sleeping and clamps one sleep to a window", async () => {
    let now = 1_000_000;
    const observed: number[] = [];
    const windowConfig: RateLimitConfig = {
      ...config,
      max_tokens_per_minute: 1_000,
      max_tokens_per_day: 1_000_000,
      min_interval_between_calls_ms: 0,
      pace_by_tokens: false,
    };
    const limiter = createRateLimiter(
      windowConfig,
      () => now,
      async (ms) => {
        observed.push(ms);
        now += ms;
      },
      (ms) => observed.push(ms),
    );

    limiter.recordUsage(900);
    await limiter.waitForSlot(500);

    // The first wait is reported and slept; the second iteration sees the
    // expired event and returns without another sleep.
    expect(observed.length).toBe(2);
    expect(observed[0]).toBeLessThanOrEqual(windowConfig.window_ms + 1_000);
    expect(observed.every((ms) => ms >= 25)).toBe(true);
  });

  it("throws instead of spinning when the wait is not finite", async () => {
    const limiter = createRateLimiter(
      config,
      () => 1_000,
      async () => {
        throw new Error("the limiter must reject before sleeping");
      },
    );

    await expect(limiter.waitForSlot(Number.NaN)).rejects.toThrow(/finite/);
  });
});
