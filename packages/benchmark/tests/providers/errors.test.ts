import { describe, expect, it } from "bun:test";
import { APICallError } from "ai";
import {
  classifyGroqError,
  isDailyQuota,
  parseDurationMs,
  parseLimit,
  parseRetryAfterMs,
} from "../../src/providers/groq/errors";

function rateLimitError(options: { body: string; retryAfter?: string }): APICallError {
  return new APICallError({
    message: "Rate limit reached",
    url: "https://api.groq.com/openai/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 429,
    responseHeaders: options.retryAfter ? { "retry-after": options.retryAfter } : {},
    responseBody: JSON.stringify({
      error: { message: options.body, type: "tokens", code: "rate_limit_exceeded" },
    }),
    isRetryable: true,
  });
}

describe("parseRetryAfterMs", () => {
  it("reads integer seconds", () => {
    expect(parseRetryAfterMs("2")).toBe(2_000);
    expect(parseRetryAfterMs(" 410 ")).toBe(410_000);
  });

  it("reads an HTTP date", () => {
    const target = new Date(Date.now() + 30_000).toUTCString();
    const parsed = parseRetryAfterMs(target);
    expect(parsed).toBeGreaterThan(25_000);
    expect(parsed).toBeLessThanOrEqual(31_000);
  });

  it("rejects empty and garbage values", () => {
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
    expect(parseRetryAfterMs("")).toBeUndefined();
    expect(parseRetryAfterMs("soon")).toBeUndefined();
  });
});

describe("parseDurationMs", () => {
  it("reads the compact duration Groq puts in a 429 body", () => {
    expect(parseDurationMs("Please try again in 4.1s.")).toBe(4_100);
    expect(parseDurationMs("Please try again in 6m50.832s.")).toBe(410_832);
    expect(parseDurationMs("Please try again in 1h2m3s.")).toBe(3_723_000);
  });

  it("does not read a dose as a duration", () => {
    expect(parseDurationMs("Take 5mg once daily")).toBeUndefined();
  });
});

describe("parseLimit", () => {
  it("names the quota kind and window", () => {
    expect(parseLimit("on tokens per minute (TPM): Limit 8000")).toEqual({
      kind: "tokens",
      scope: "minute",
    });
    expect(parseLimit("on requests per day (RPD): Limit 1000")).toEqual({
      kind: "requests",
      scope: "day",
    });
  });

  it("falls back to the TPM/TPD code", () => {
    expect(parseLimit("quota TPD exhausted")).toEqual({ kind: "tokens", scope: "day" });
  });

  it("returns undefined when no quota is named", () => {
    expect(parseLimit("upstream unavailable")).toBeUndefined();
  });
});

describe("classifyGroqError", () => {
  it("extracts retry-after and the daily window from a 429", () => {
    const error = rateLimitError({
      retryAfter: "410",
      body: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000, Requested 4000. Please try again in 6m50.832s.",
    });
    const classified = classifyGroqError(error);
    expect(classified.class).toBe("transient");
    expect(classified.status_code).toBe(429);
    expect(classified.retry_after_ms).toBe(410_000);
    expect(classified.limit_kind).toBe("tokens");
    expect(classified.limit_scope).toBe("day");
    expect(isDailyQuota(classified)).toBe(true);
  });

  it("treats a per-minute 429 as retryable, not a daily stop", () => {
    const error = rateLimitError({
      retryAfter: "4",
      body: "Rate limit reached on tokens per minute (TPM): Limit 8000, Used 7600, Requested 950. Please try again in 4.1s.",
    });
    const classified = classifyGroqError(error);
    expect(classified.retry_after_ms).toBe(4_000);
    expect(classified.limit_scope).toBe("minute");
    expect(isDailyQuota(classified)).toBe(false);
  });

  it("falls back to the body duration when retry-after is missing", () => {
    const error = rateLimitError({
      body: "Rate limit reached on requests per minute (RPM). Please try again in 12s.",
    });
    expect(classifyGroqError(error).retry_after_ms).toBe(12_000);
  });

  it("treats a long wait without a named window as a daily quota", () => {
    const error = rateLimitError({ retryAfter: "600", body: "Rate limit reached" });
    expect(isDailyQuota(classifyGroqError(error))).toBe(true);
  });

  it("keeps 400 permanent", () => {
    const error = new APICallError({
      message: "bad request",
      url: "https://api.groq.com/openai/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 400,
      responseBody: "{}",
      isRetryable: false,
    });
    expect(classifyGroqError(error).class).toBe("permanent");
  });
});
