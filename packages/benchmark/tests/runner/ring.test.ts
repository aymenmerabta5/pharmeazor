import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runRawBenchmark } from "../../src/runner/raw";
import { createRateLimiter, type RateLimiter } from "../../src/runner/rate-limit";
import type { ChatRunProgress } from "../../src/runner/chat";
import {
  RAW_GENERATION_V1,
  RATE_LIMITS_FREE_TIER,
  scaleRateLimits,
} from "../../src/config/generation";
import {
  GroqKeyRingExhaustedError,
  GroqRingRateLimitedError,
} from "../../src/providers/groq/errors";
import type { ChatRequest, ChatResult, GroqClient } from "../../src/providers/groq/client";
import type { Question } from "../../src/dataset/schema";
import { readErrors, readResponses, readRunMetadata } from "../../src/storage/fs";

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
  const dir = await mkdtemp(join(tmpdir(), "bench-ring-"));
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
  rateLimiter: RateLimiter = noopLimiter,
) {
  return {
    runId: "run-ring",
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
    rateLimiter,
    backoffBaseMs: 1,
    onProgress,
  } as const;
}

describe("key-ring stops", () => {
  it("stops the run with pending questions when every key is dead", async () => {
    await withTempDir(async (dir) => {
      const client = new FakeClient(() => {
        throw new GroqKeyRingExhaustedError(6);
      });
      const events: ChatRunProgress[] = [];

      const result = await runRawBenchmark(
        input(dir, client, [question("Q-1"), question("Q-2"), question("Q-3")], (event) =>
          events.push(event),
        ),
      );

      // The first question hits the dead ring; the other two are never failed.
      expect(result.answered).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.stopped).toBe("groq_keys_exhausted");
      expect(client.calls).toBe(1);

      const responses = await readResponses(join(dir, "runs"), "run-ring");
      expect(responses).toHaveLength(0);
      const errors = await readErrors(join(dir, "runs"), "run-ring");
      expect(errors).toHaveLength(1);
      expect(errors[0]?.code).toBe("KEYS_EXHAUSTED");

      const meta = await readRunMetadata(join(dir, "runs"), "run-ring");
      expect(meta?.status).toBe("RATE_LIMITED");
      expect(meta?.quota_stopped).toBe("groq_keys_exhausted");

      const rateLimited = events.find((event) => event.phase === "rate_limited");
      expect(rateLimited?.stop_reason).toBe("groq_keys_exhausted");
      expect(rateLimited?.pending).toBe(3);
    });
  });

  it("waits for the ring cooldown, reports it, then finishes the question", async () => {
    await withTempDir(async (dir) => {
      const client = new FakeClient((request) => {
        if (request.user.includes("Q-1") && client.calls === 1) {
          throw new GroqRingRateLimitedError(25);
        }
        return okResult("answer");
      });
      const events: ChatRunProgress[] = [];

      const result = await runRawBenchmark(
        input(dir, client, [question("Q-1"), question("Q-2")], (event) => events.push(event)),
      );

      expect(result.answered).toBe(2);
      expect(result.failed).toBe(0);
      expect(result.stopped).toBeNull();
      expect(client.calls).toBe(3);

      const waiting = events.find((event) => event.phase === "waiting");
      expect(waiting).toBeDefined();
      expect(waiting!.wait_ms).toBeGreaterThanOrEqual(25);
      expect(waiting!.wait_ms).toBeLessThan(1000);
      expect(waiting!.position).toBe(1);
    });
  });

  it("runs 50 questions on the six-key production budget without a long stall", async () => {
    await withTempDir(async (dir) => {
      // Real free-tier config scaled to six keys, with a virtual clock so the
      // test proves the schedule without spending minutes sleeping.
      let now = 1_000_000;
      const waits: number[] = [];
      const reported: number[] = [];
      const limiter = createRateLimiter(
        scaleRateLimits(RATE_LIMITS_FREE_TIER, 6),
        () => now,
        async (ms) => {
          waits.push(ms);
          now += ms;
        },
        (ms) => reported.push(ms),
      );
      const client = new FakeClient(() => ({
        content: "answer",
        // A realistic reasoning answer: ~900 completion tokens, ~600 input.
        usage: { prompt_tokens: 600, completion_tokens: 900, total_tokens: 1_500 },
        finish_reason: "stop",
        request_id: "req",
        latency_ms: 10,
      }));
      const questions = Array.from({ length: 50 }, (_, index) => question(`Q-${index + 1}`));

      const result = await runRawBenchmark(input(dir, client, questions, undefined, limiter));

      expect(result.answered).toBe(50);
      expect(result.failed).toBe(0);
      expect(result.stopped).toBeNull();

      // The old single-key schedule filled the 8 K TPM window after three
      // calls and then slept for the remaining minute. Nothing here waits
      // anywhere near a minute, and the whole run fits in a few minutes.
      expect(waits.length).toBeGreaterThan(0);
      expect(reported.length).toBe(waits.length);
      expect(Math.max(...waits)).toBeLessThanOrEqual(5_000);
      expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(180_000);
    });
  });
});
