import { describe, expect, it } from "bun:test";
import { APICallError } from "ai";
import {
  RoundRobinGroqClient,
  createGroqClient,
  type ChatRequest,
  type ChatResult,
  type GroqClient,
} from "../../../src/providers/groq/client";
import {
  GroqKeyRingExhaustedError,
  GroqRingRateLimitedError,
  classifyGroqError,
  isDailyQuota,
} from "../../../src/providers/groq/errors";
import { RAW_GENERATION_V1 } from "../../../src/config/generation";

const request: ChatRequest = {
  system: "system",
  user: "question",
  generation: RAW_GENERATION_V1,
};

function ok(content: string): ChatResult {
  return {
    content,
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    finish_reason: "stop",
    request_id: `req-${content}`,
    latency_ms: 1,
  };
}

function apiError(
  status: number,
  message = "err",
  responseHeaders: Record<string, string> = {},
): APICallError {
  return new APICallError({
    message,
    url: "https://api.groq.com/test",
    requestBodyValues: {},
    statusCode: status,
    responseHeaders,
  });
}

class ScriptedClient implements GroqClient {
  calls = 0;

  constructor(private readonly script: (call: number) => ChatResult | Error) {}

  async chat(): Promise<ChatResult> {
    this.calls += 1;
    const outcome = this.script(this.calls);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  }
}

function entry(apiKey: string, client: GroqClient) {
  return { apiKey, client };
}

describe("RoundRobinGroqClient", () => {
  it("rotates keys in order across calls", async () => {
    const a = new ScriptedClient(() => ok("a"));
    const b = new ScriptedClient(() => ok("b"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    expect((await ring.chat(request)).content).toBe("a");
    expect((await ring.chat(request)).content).toBe("b");
    expect((await ring.chat(request)).content).toBe("a");
    expect(ring.stats()).toEqual({ keys: 2, active: 2, cooling: 0, failovers: 0 });
  });

  it("fails over a per-minute 429 to the next key and honors the cooldown", async () => {
    const a = new ScriptedClient(() =>
      apiError(429, "Rate limit reached on requests per minute", { "retry-after": "60" }),
    );
    const b = new ScriptedClient(() => ok("b"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    expect((await ring.chat(request)).content).toBe("b");
    expect(a.calls).toBe(1);
    expect(ring.stats()).toMatchObject({ active: 2, cooling: 1, failovers: 1 });

    // The cooling key is skipped on the next call instead of being retried.
    expect((await ring.chat(request)).content).toBe("b");
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(2);
  });

  it("disables a key that reports a daily quota", async () => {
    const a = new ScriptedClient(() => apiError(429, "Rate limit reached on tokens per day (TPD)"));
    const b = new ScriptedClient(() => ok("b"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    expect((await ring.chat(request)).content).toBe("b");
    expect(ring.stats().active).toBe(1);
    expect((await ring.chat(request)).content).toBe("b");
    expect(a.calls).toBe(1);
  });

  it("disables a rejected credential", async () => {
    const a = new ScriptedClient(() => apiError(401, "invalid api key"));
    const b = new ScriptedClient(() => ok("b"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    expect((await ring.chat(request)).content).toBe("b");
    expect(ring.stats().active).toBe(1);
    expect((await ring.chat(request)).content).toBe("b");
    expect(a.calls).toBe(1);
  });

  it("fails over a 403 without disabling the key", async () => {
    // A 403 is also what a Cloudflare network block returns; disabling the
    // whole ring on it would turn a transient network problem into a dead run.
    const a = new ScriptedClient(() => apiError(403, "Access denied"));
    const b = new ScriptedClient(() => ok("b"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    expect((await ring.chat(request)).content).toBe("b");
    expect(ring.stats().active).toBe(2);
    expect((await ring.chat(request)).content).toBe("b");
    expect(a.calls).toBe(2);
    expect(ring.stats().failovers).toBe(2);
  });

  it("throws the provider 429 only after every key is rate limited", async () => {
    let now = 1_000_000;
    const a = new ScriptedClient((call) =>
      call === 1 ? apiError(429, "Rate limit reached on requests per minute") : ok("a"),
    );
    const b = new ScriptedClient((call) =>
      call === 1 ? apiError(429, "Rate limit reached on requests per minute") : ok("b"),
    );
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)], () => now);

    await expect(ring.chat(request)).rejects.toBeInstanceOf(APICallError);
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(1);
    expect(ring.stats().failovers).toBe(2);

    // Nothing can run until a cooldown expires. The ring reports the shortest
    // remaining wait instead of sitting silent; the provider error is not reused.
    now += 10_000;
    const limited = await ring.chat(request).catch((error: unknown) => error);
    expect(limited).toBeInstanceOf(GroqRingRateLimitedError);
    expect((limited as GroqRingRateLimitedError).retryAfterMs).toBe(50_000);
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(1);

    // Once that cooldown expires the key is used again, without a restart.
    now += 50_000;
    expect((await ring.chat(request)).content).toBe("a");
  });

  it("stops with a typed error when every key is disabled", async () => {
    const a = new ScriptedClient(() => apiError(401, "invalid api key"));
    const b = new ScriptedClient(() => apiError(401, "invalid api key"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    // The first call burns both keys and surfaces the real provider error.
    await expect(ring.chat(request)).rejects.toBeInstanceOf(APICallError);
    expect(ring.stats()).toMatchObject({ active: 0, failovers: 2 });

    // The next call has nothing to try; this must not be retried as transient.
    await expect(ring.chat(request)).rejects.toBeInstanceOf(GroqKeyRingExhaustedError);
  });

  it("does not fail over on a permanent 400", async () => {
    const a = new ScriptedClient(() => apiError(400, "bad request"));
    const b = new ScriptedClient(() => ok("b"));
    const ring = new RoundRobinGroqClient([entry("a", a), entry("b", b)]);

    await expect(ring.chat(request)).rejects.toBeInstanceOf(APICallError);
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(0);
    expect(ring.stats().failovers).toBe(0);
  });
});

describe("createGroqClient", () => {
  it("keeps a single key as one client", () => {
    expect(createGroqClient("gsk_one").keyCount).toBe(1);
  });

  it("builds a ring for several keys and drops duplicates", () => {
    expect(createGroqClient(["gsk_one", "gsk_two", "gsk_one"]).keyCount).toBe(2);
  });

  it("rejects an empty list", () => {
    expect(() => createGroqClient([])).toThrow();
    expect(() => createGroqClient("   ")).toThrow();
  });
});

describe("ring errors are classified", () => {
  it("treats a cooldown as a per-minute rate limit, not a daily stop", () => {
    const classified = classifyGroqError(new GroqRingRateLimitedError(1_500));
    expect(classified).toMatchObject({
      class: "transient",
      status_code: 429,
      retry_after_ms: 1_500,
      limit_kind: "requests",
      limit_scope: "minute",
    });
    expect(isDailyQuota(classified)).toBe(false);
  });

  it("treats a dead ring as permanent so the run stops instead of retrying", () => {
    expect(classifyGroqError(new GroqKeyRingExhaustedError(6)).class).toBe("permanent");
  });
});
