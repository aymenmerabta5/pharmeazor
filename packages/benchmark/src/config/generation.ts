export interface GenerationConfig {
  model_id: string;
  provider: "groq";
  reasoning_effort: "low" | "medium" | "high";
  concurrency: number;
  max_output_tokens: number;
}

/**
 * Frozen generation settings for the raw-model experiment.
 *
 * - model: professor-approved `openai/gpt-oss-120b` served by Groq
 * - reasoning_effort: `medium` (as approved)
 * - concurrency: 1 (as approved)
 * - temperature: NOT set until compatibility with the current GPT-OSS
 *   endpoint is verified; see STATUS.md
 * - max_output_tokens: bounded to keep a single answer from blowing the
 *   token budget on verbose responses
 *
 * Changing any value here changes the request hash and therefore the cache
 * key, so previous cached responses are not silently reused.
 */
export const RAW_GENERATION_V1: GenerationConfig = Object.freeze({
  model_id: "openai/gpt-oss-120b",
  provider: "groq",
  reasoning_effort: "medium",
  concurrency: 1,
  max_output_tokens: 2048,
});

/**
 * Groq free-tier constraints, per account, recorded as hard policy.
 * See STATUS.md §"Groq free-tier constraints" and the professor's
 * usage rules. Any change here changes what a run is allowed to consume.
 */
export interface RateLimitConfig {
  max_requests_per_minute: number;
  max_requests_per_day: number;
  max_tokens_per_minute: number;
  max_tokens_per_day: number;
  /** Sliding-window length. Production: 60_000. Tests override to shorten. */
  window_ms: number;
  /**
   * Per-call token estimate ceiling used for quota admission and pacing
   * estimates (`estimatePromptTokens` and the pacing estimate in
   * `runner/chat.ts`). This is the single source for that ceiling; it is a
   * per-call bound, so `scaleRateLimits` deliberately does not multiply it.
   */
  target_max_tokens_per_call: number;
  min_interval_between_calls_ms: number;
  /**
   * Pace calls so the token window is spent evenly instead of in bursts that
   * fill it and then sleep. Production enables it; tests that inject a frozen
   * clock leave it off so they never wait on real timers.
   */
  pace_by_tokens?: boolean;
}

export const RATE_LIMITS_FREE_TIER: RateLimitConfig = Object.freeze({
  max_requests_per_minute: 30,
  max_requests_per_day: 1000,
  max_tokens_per_minute: 8000,
  max_tokens_per_day: 200000,
  window_ms: 60_000,
  target_max_tokens_per_call: 4000,
  min_interval_between_calls_ms: 2000,
  // Spread the token budget over the minute instead of bursting and stalling.
  pace_by_tokens: true,
});

/**
 * Scale the per-account free-tier ceiling by the number of keys in the ring.
 *
 * Every Groq key carries its own quota, so a six-key ring may legitimately
 * spend six times the single-account budget. The per-call pacing
 * (`min_interval_between_calls_ms`) stays unchanged: it is a safety margin on
 * request bursts, not a per-account quota.
 */
export function scaleRateLimits(config: RateLimitConfig, keyCount: number): RateLimitConfig {
  const multiplier = Number.isFinite(keyCount) ? Math.max(1, Math.trunc(keyCount)) : 1;
  if (multiplier === 1) return config;

  return {
    ...config,
    max_requests_per_minute: config.max_requests_per_minute * multiplier,
    max_requests_per_day: config.max_requests_per_day * multiplier,
    max_tokens_per_minute: config.max_tokens_per_minute * multiplier,
    max_tokens_per_day: config.max_tokens_per_day * multiplier,
  };
}
