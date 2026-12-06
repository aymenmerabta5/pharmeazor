import { APICallError } from "ai";

/**
 * Every key in the ring is cooling down after a per-minute 429.
 *
 * The wait is short (one provider window at most) and the request can succeed
 * afterwards, so this is a transient rate limit. It is a distinct type so the
 * runner can report the wait instead of silently stalling on it.
 */
export class GroqRingRateLimitedError extends Error {
  constructor(public readonly retryAfterMs: number) {
    super(`every Groq API key is rate limited; retry in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = "GroqRingRateLimitedError";
  }
}

/**
 * Every key is disabled for the rest of the process: rejected credentials or
 * exhausted daily quota. Waiting cannot help; the run must stop and keep the
 * remaining questions pending until the operator fixes or adds keys.
 */
export class GroqKeyRingExhaustedError extends Error {
  constructor(public readonly keys: number) {
    super(`all ${keys} Groq API keys are disabled (rejected or daily quota exhausted)`);
    this.name = "GroqKeyRingExhaustedError";
  }
}

export type ErrorClass = "transient" | "permanent";
export type LimitKind = "requests" | "tokens";
export type LimitScope = "minute" | "day";

export interface ClassifiedError {
  class: ErrorClass;
  status_code?: number;
  message: string;
  raw: unknown;
  /** Server-provided wait from `retry-after`, in milliseconds. */
  retry_after_ms?: number;
  /** Which Groq quota tripped, when the body names it. */
  limit_kind?: LimitKind;
  /** Window of the tripped quota. `day` means retrying today cannot help. */
  limit_scope?: LimitScope;
}

/**
 * A wait at least this long cannot come from a per-minute window, so it is
 * treated as a daily quota even when the body does not name the window.
 */
export const DAILY_LIMIT_RETRY_MS = 120_000;

function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/**
 * Parse an HTTP `retry-after` value. Groq sends integer seconds; HTTP also
 * allows an absolute date, so both forms are accepted.
 */
export function parseRetryAfterMs(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));

  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());

  return undefined;
}

/**
 * Parse the human duration Groq puts in a 429 body, for example
 * `Please try again in 6m50.832s` or `Please try again in 4.1s`.
 */
export function parseDurationMs(text: string): number | undefined {
  // Compact Groq durations put the next unit immediately after the number,
  // as in `6m50.832s`, so the unit may be followed by a digit but not a letter.
  const pattern = /(\d+(?:\.\d+)?)\s*(ms|h|m|s)(?![a-z])/gi;
  let total = 0;
  let matched = false;
  for (const match of text.matchAll(pattern)) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    const unit = match[2]!.toLowerCase();
    const factor = unit === "ms" ? 1 : unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : 1_000;
    total += amount * factor;
    matched = true;
  }
  return matched ? Math.round(total) : undefined;
}

/** Extract the quota kind and window from a Groq 429 message. */
export function parseLimit(text: string): { kind: LimitKind; scope: LimitScope } | undefined {
  const named = /on\s+(tokens|requests)\s+per\s+(minute|day)/i.exec(text);
  if (named) {
    return {
      kind: named[1]!.toLowerCase() === "requests" ? "requests" : "tokens",
      scope: named[2]!.toLowerCase() === "day" ? "day" : "minute",
    };
  }

  const code = /\b([TR])(PM|PD)\b/i.exec(text);
  if (code) {
    return {
      kind: code[1]!.toUpperCase() === "R" ? "requests" : "tokens",
      scope: code[2]!.toUpperCase() === "PD" ? "day" : "minute",
    };
  }

  return undefined;
}

/**
 * A daily quota was exhausted. Retrying cannot succeed until the window
 * resets, so the runner stops and leaves the remaining questions pending.
 */
export function isDailyQuota(error: ClassifiedError): boolean {
  if (error.limit_scope === "day") return true;
  if (error.limit_scope === "minute") return false;
  return (error.retry_after_ms ?? 0) >= DAILY_LIMIT_RETRY_MS;
}

/**
 * Classify an error thrown by the AI SDK.
 *
 * Transient: worth retrying within a bounded budget.
 *   - HTTP 429 (rate limit)
 *   - HTTP 5xx (server / upstream failures)
 *   - network errors without a status
 *   - abort / timeout
 *   - provider returned unparseable output
 *
 * Permanent: do not retry.
 *   - HTTP 4xx other than 429 (bad request, unauthorized, forbidden, etc.)
 *   - anything the SDK marks as not retryable
 */
export function classifyGroqError(err: unknown): ClassifiedError {
  if (err instanceof GroqKeyRingExhaustedError) {
    return { class: "permanent", message: err.message, raw: err };
  }
  if (err instanceof GroqRingRateLimitedError) {
    return {
      class: "transient",
      status_code: 429,
      message: err.message,
      raw: err,
      retry_after_ms: err.retryAfterMs,
      limit_kind: "requests",
      limit_scope: "minute",
    };
  }
  if (err instanceof APICallError) {
    const status = err.statusCode;
    if (typeof status === "number") {
      if (status === 429 || status >= 500) {
        const body = typeof err.responseBody === "string" ? err.responseBody : "";
        const text = `${err.message}\n${body}`;
        const limit = parseLimit(text);
        const retryAfter =
          parseRetryAfterMs(headerValue(err.responseHeaders, "retry-after")) ??
          parseDurationMs(text);
        return {
          class: "transient",
          status_code: status,
          message: err.message,
          raw: err,
          retry_after_ms: retryAfter,
          limit_kind: limit?.kind,
          limit_scope: limit?.scope,
        };
      }
      if (status >= 400) {
        return { class: "permanent", status_code: status, message: err.message, raw: err };
      }
    }
    if (err.isRetryable === false) {
      return { class: "permanent", status_code: status, message: err.message, raw: err };
    }
    return { class: "transient", status_code: status, message: err.message, raw: err };
  }

  if (err instanceof Error) {
    if (err.name === "AbortError" || err.name === "TimeoutError") {
      return { class: "transient", message: err.message, raw: err };
    }
    return { class: "transient", message: err.message, raw: err };
  }

  return { class: "permanent", message: String(err), raw: err };
}
