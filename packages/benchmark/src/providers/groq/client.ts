import { createGroq } from "@ai-sdk/groq";
import { generateText } from "ai";
import type { GenerationConfig } from "../../config/generation";
import {
  classifyGroqError,
  GroqKeyRingExhaustedError,
  GroqRingRateLimitedError,
  isDailyQuota,
  type ClassifiedError,
} from "./errors";

/**
 * Hard ceiling for one HTTP call.
 *
 * A provider connection that never answers must not park the run: the abort
 * surfaces as a transient timeout and the ring fails over to the next key.
 * `openai/gpt-oss-120b` answers in seconds, so two minutes is already
 * pathological.
 */
export const GROQ_REQUEST_TIMEOUT_MS = 120_000;

/** Upper bound on a single ring cooldown wait. Groq windows are 60 s. */
const MAX_RING_COOLDOWN_MS = 65_000;

export interface ChatRequest {
  system: string;
  user: string;
  generation: GenerationConfig;
}

export interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ChatResult {
  content: string;
  usage: ChatUsage;
  finish_reason: string;
  request_id: string;
  /** Model revision reported by the provider, when available. */
  response_model?: string;
  latency_ms: number;
}

/**
 * Minimal Groq client interface. Implementations must be swappable so
 * unit tests can use a fake without touching `@ai-sdk/groq`.
 */
export interface GroqClient {
  chat(request: ChatRequest): Promise<ChatResult>;
  /**
   * Number of API keys this client can spend. The runner uses it to scale the
   * per-account rate ceiling. Fakes that predate the key ring omit it, which
   * is treated as one key.
   */
  readonly keyCount?: number;
}

class AiSdkGroqClient implements GroqClient {
  readonly keyCount = 1;
  private readonly groq;

  constructor(apiKey: string) {
    this.groq = createGroq({ apiKey });
  }

  async chat({ system, user, generation }: ChatRequest): Promise<ChatResult> {
    const startedAt = Date.now();

    // TODO(P3-verify): confirm `providerOptions.groq.reasoningEffort` is the
    // correct key for the installed @ai-sdk/groq version and the current
    // GPT-OSS API. If the field is rejected or ignored, this block is the
    // single place to change.
    const { text, usage, finishReason, response } = await generateText({
      model: this.groq(generation.model_id),
      system,
      prompt: user,
      maxOutputTokens: generation.max_output_tokens,
      // A provider connection that never answers must not park the run
      // forever. The runner classifies the abort as transient and retries.
      abortSignal: AbortSignal.timeout(GROQ_REQUEST_TIMEOUT_MS),
      // The runner owns retries so every attempt is counted, audited and
      // backed off with the provider's `retry-after`. SDK-level retries would
      // spend quota invisibly and could not stop cleanly on a daily limit.
      maxRetries: 0,
      providerOptions: {
        groq: {
          reasoningEffort: generation.reasoning_effort,
        },
      },
    });

    return {
      content: text,
      usage: {
        prompt_tokens: usage?.inputTokens,
        completion_tokens: usage?.outputTokens,
        total_tokens: usage?.totalTokens,
      },
      finish_reason: String(finishReason ?? "unknown"),
      request_id: response?.id ?? "",
      response_model: response?.modelId ?? undefined,
      latency_ms: Date.now() - startedAt,
    };
  }
}

export interface GroqKeyEntry {
  readonly apiKey: string;
  readonly client: GroqClient;
}

export interface GroqKeyRingStats {
  readonly keys: number;
  readonly active: number;
  readonly cooling: number;
  readonly failovers: number;
}

/**
 * Round-robin over several Groq accounts.
 *
 * Each call starts at the next key, so quota is spread evenly instead of
 * burning one account until it returns 429. A rejected credential (401) or a
 * daily quota disables that key for the rest of the process. A per-minute 429
 * puts the key on cooldown for its `retry-after` and fails over immediately.
 * When every key is cooling the client throws `GroqRingRateLimitedError` with
 * the shortest remaining cooldown, so the runner can report the wait and sleep
 * exactly that long. When every key is disabled it throws
 * `GroqKeyRingExhaustedError`, which stops the run with the remaining
 * questions pending instead of failing them one by one.
 */
export class RoundRobinGroqClient implements GroqClient {
  readonly keyCount: number;
  private readonly entries: readonly GroqKeyEntry[];
  private readonly disabled = new Set<number>();
  private readonly cooldownUntil = new Map<number, number>();
  private readonly now: () => number;
  private cursor = 0;
  private failovers = 0;

  constructor(entries: readonly GroqKeyEntry[], now: () => number = Date.now) {
    if (entries.length === 0) {
      throw new Error("RoundRobinGroqClient needs at least one key");
    }
    this.entries = [...entries];
    this.keyCount = entries.length;
    this.now = now;
  }

  stats(): GroqKeyRingStats {
    const now = this.now();
    let cooling = 0;
    for (const [index, until] of this.cooldownUntil) {
      if (until > now && !this.disabled.has(index)) cooling += 1;
    }
    return {
      keys: this.entries.length,
      active: this.entries.length - this.disabled.size,
      cooling,
      failovers: this.failovers,
    };
  }

  async chat(request: ChatRequest): Promise<ChatResult> {
    const tried = new Set<number>();
    let lastError: unknown = null;

    while (tried.size < this.entries.length) {
      const index = this.nextCandidate(tried);
      if (index === null) break;

      tried.add(index);
      try {
        return await this.entries[index]!.client.chat(request);
      } catch (error) {
        lastError = error;
        const classified = classifyGroqError(error);
        if (!this.shouldFailOver(classified)) throw error;

        this.failovers += 1;
        if (classified.status_code === 429) {
          const retryAfter = Math.max(classified.retry_after_ms ?? 60_000, 1_000);
          this.cooldownUntil.set(index, this.now() + retryAfter);
        }
        if (isKeyDead(classified)) this.disabled.add(index);
      }
    }

    // A key that failed this call is fresher information than a previous
    // call's limit, so it wins. Every key was tried and rejected: hand the
    // real provider error to the runner, which knows the daily-quota stop.
    if (lastError !== null) throw lastError;

    // No key was tried: either all are disabled, or all are cooling from
    // earlier calls. Neither case may sit here silently.
    const cooldown = this.remainingCooldownMs();
    if (cooldown !== null) {
      throw new GroqRingRateLimitedError(Math.min(cooldown, MAX_RING_COOLDOWN_MS));
    }
    throw new GroqKeyRingExhaustedError(this.entries.length);
  }

  /** Next enabled key the current call has not tried yet and that is not cooling. */
  private nextCandidate(tried: ReadonlySet<number>): number | null {
    const now = this.now();
    for (let step = 0; step < this.entries.length; step += 1) {
      const index = (this.cursor + step) % this.entries.length;
      if (this.disabled.has(index) || tried.has(index)) continue;

      const until = this.cooldownUntil.get(index);
      if (until !== undefined) {
        if (until > now) continue;
        this.cooldownUntil.delete(index);
      }

      this.cursor = (index + 1) % this.entries.length;
      return index;
    }
    return null;
  }

  /** Shortest remaining cooldown among enabled keys, or `null` when none is cooling. */
  private remainingCooldownMs(): number | null {
    const now = this.now();
    let shortest: number | null = null;
    for (const [index, until] of this.cooldownUntil) {
      if (this.disabled.has(index)) continue;
      const remaining = until - now;
      if (remaining <= 0) {
        this.cooldownUntil.delete(index);
        continue;
      }
      if (shortest === null || remaining < shortest) shortest = remaining;
    }
    return shortest;
  }

  private shouldFailOver(error: ClassifiedError): boolean {
    if (error.status_code === 401 || error.status_code === 403) return true;
    if (error.status_code === 429) return true;
    return isDailyQuota(error);
  }
}

/** A rejected credential or an exhausted daily quota cannot recover by waiting. */
function isKeyDead(error: ClassifiedError): boolean {
  // 403 is deliberately not permanent: the same status is what a Cloudflare
  // network block returns, so disabling every key on it would turn a transient
  // network problem into a dead run. A truly forbidden key costs one failover
  // per rotation instead.
  return error.status_code === 401 || isDailyQuota(error);
}

/**
 * Build a client for one key or a ring for several.
 *
 * A single key keeps the original behaviour exactly: one SDK client, no
 * rotation. Two or more keys get one SDK client each and round-robin request
 * assignment with failover.
 */
export function createGroqClient(apiKeys: string | readonly string[]): GroqClient {
  const keys = (typeof apiKeys === "string" ? [apiKeys] : [...apiKeys])
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
  const unique = [...new Set(keys)];

  if (unique.length === 0) {
    throw new Error("createGroqClient needs at least one API key");
  }
  if (unique.length === 1) {
    return new AiSdkGroqClient(unique[0]!);
  }

  return new RoundRobinGroqClient(
    unique.map((apiKey) => ({ apiKey, client: new AiSdkGroqClient(apiKey) })),
  );
}
