import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APICallError } from "ai";
import { runRawBenchmark } from "../../src/runner/raw";
import type { RateLimiter } from "../../src/runner/rate-limit";
import type { ChatRunProgress } from "../../src/runner/chat";
import { RAW_GENERATION_V1 } from "../../src/config/generation";
import type { ChatRequest, ChatResult, GroqClient } from "../../src/providers/groq/client";
import type { Question } from "../../src/dataset/schema";
import { readErrors, readResponses, readRunMetadata, writeRunMetadata } from "../../src/storage/fs";

function question(id: string): Question {
  return {
    question_id: id,
    language: "fr",
    category: "GENERAL_MEDICATION_KNOWLEDGE",
    therapeutic_class: "Test",
    question: `Question ${id} ?`,
    expected_raw_behavior: "ANSWER",
    review_status: "APPROVED",
  };
}

function okResult(content: string): ChatResult {
  return {
    content,
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    finish_reason: "stop",
    request_id: "req-x",
    latency_ms: 10,
  };
}

function dailyQuotaError(): APICallError {
  return new APICallError({
    message: "Rate limit reached",
    url: "https://api.groq.com/openai/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 429,
    responseHeaders: { "retry-after": "600" },
    responseBody: JSON.stringify({
      error: {
        message:
          "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000, Requested 4000. Please try again in 10m.",
        type: "tokens",
        code: "rate_limit_exceeded",
      },
    }),
    isRetryable: true,
  });
}

class FakeClient implements GroqClient {
  public calls = 0;
  constructor(private readonly handler: (request: ChatRequest) => ChatResult) {}
  async chat(request: ChatRequest): Promise<ChatResult> {
    this.calls += 1;
    return this.handler(request);
  }
}

const noopLimiter: RateLimiter = {
  async waitForSlot() {},
  recordUsage() {},
  tokensInWindow: () => 0,
  totalTokens: () => 0,
  requestsToday: () => 0,
  tokensToday: () => 0,
  assertDailyCapacity() {},
};

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "bench-quota-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function input(
  dir: string,
  client: GroqClient,
  questions: Question[],
  onProgress?: (event: ChatRunProgress) => void,
) {
  return {
    runId: "run-quota",
    questions,
    client,
    cacheDir: join(dir, ".cache"),
    runsDir: join(dir, "runs"),
    promptVersion: "raw-v1",
    systemPrompt: "fixed system",
    datasetVersion: "v1",
    datasetHash: "hash-x",
    gitSha: null,
    generation: RAW_GENERATION_V1,
    allowDraft: false,
    rateLimiter: noopLimiter,
    onProgress,
  } as const;
}

describe("daily quota handling", () => {
  it("stops without failing the question and records the reset instant", async () => {
    await withTempDir(async (dir) => {
      const client = new FakeClient((request) => {
        if (request.user.includes("Q-2")) throw dailyQuotaError();
        return okResult("answer");
      });
      const events: ChatRunProgress[] = [];

      const result = await runRawBenchmark(
        input(dir, client, [question("Q-1"), question("Q-2"), question("Q-3")], (event) =>
          events.push(event),
        ),
      );

      expect(result.answered).toBe(1);
      expect(result.failed).toBe(0);
      expect(result.stopped).toBe("tokens_per_day");
      expect(client.calls).toBe(2);

      const responses = await readResponses(join(dir, "runs"), "run-quota");
      expect(responses.map((row) => row.question_id)).toEqual(["Q-1"]);

      const errors = await readErrors(join(dir, "runs"), "run-quota");
      expect(errors).toHaveLength(1);
      expect(errors[0]?.code).toBe("DAILY_QUOTA");
      expect(errors[0]?.question_id).toBe("Q-2");

      const meta = await readRunMetadata(join(dir, "runs"), "run-quota");
      expect(meta?.status).toBe("RATE_LIMITED");
      expect(meta?.quota_stopped).toBe("tokens_per_day");
      expect(Date.parse(meta?.quota_reset_at ?? "")).toBeGreaterThan(Date.now());

      const rateLimited = events.find((event) => event.phase === "rate_limited");
      expect(rateLimited?.position).toBe(2);
      expect(rateLimited?.quota_reset_at).toBe(meta?.quota_reset_at ?? undefined);
    });
  });

  it("numbers every question against the whole selection", async () => {
    await withTempDir(async (dir) => {
      const client = new FakeClient(() => okResult("answer"));
      const events: ChatRunProgress[] = [];
      await runRawBenchmark(
        input(dir, client, [question("Q-1"), question("Q-2"), question("Q-3")], (event) =>
          events.push(event),
        ),
      );

      const started = events.find((event) => event.phase === "started");
      expect(started?.pending).toBe(3);
      const successes = events.filter((event) => event.phase === "success");
      expect(successes.map((event) => event.position)).toEqual([1, 2, 3]);
      expect(successes.map((event) => event.answered)).toEqual([1, 2, 3]);
    });
  });

  it("returns immediately on a resume before the reset, spending no request", async () => {
    await withTempDir(async (dir) => {
      const first = new FakeClient((request) => {
        if (request.user.includes("Q-2")) throw dailyQuotaError();
        return okResult("answer");
      });
      await runRawBenchmark(input(dir, first, [question("Q-1"), question("Q-2")]));

      const second = new FakeClient(() => okResult("answer"));
      const events: ChatRunProgress[] = [];
      const result = await runRawBenchmark(
        input(dir, second, [question("Q-1"), question("Q-2")], (event) => events.push(event)),
      );

      expect(second.calls).toBe(0);
      expect(result.answered).toBe(1);
      expect(result.stopped).toBe("tokens_per_day");
      const limited = events.find((event) => event.phase === "rate_limited");
      expect(limited?.pending).toBe(1);
    });
  });

  it("clears an expired reset and finishes the pending questions", async () => {
    await withTempDir(async (dir) => {
      const first = new FakeClient((request) => {
        if (request.user.includes("Q-2")) throw dailyQuotaError();
        return okResult("answer");
      });
      await runRawBenchmark(input(dir, first, [question("Q-1"), question("Q-2")]));

      const runsDir = join(dir, "runs");
      const meta = await readRunMetadata(runsDir, "run-quota");
      expect(meta).not.toBeNull();
      await writeRunMetadata(runsDir, "run-quota", {
        ...meta!,
        quota_reset_at: new Date(Date.now() - 1_000).toISOString(),
      });

      const second = new FakeClient(() => okResult("answer"));
      const events: ChatRunProgress[] = [];
      const result = await runRawBenchmark(
        input(dir, second, [question("Q-1"), question("Q-2")], (event) => events.push(event)),
      );

      expect(second.calls).toBe(1);
      expect(result.answered).toBe(2);
      expect(result.stopped).toBeNull();
      const started = events.find((event) => event.phase === "started");
      expect(started?.answered).toBe(1);
      expect(started?.pending).toBe(1);

      const finalMeta = await readRunMetadata(runsDir, "run-quota");
      expect(finalMeta?.quota_reset_at).toBeNull();
      expect(finalMeta?.status).toBe("COMPLETED");
    });
  });
});
