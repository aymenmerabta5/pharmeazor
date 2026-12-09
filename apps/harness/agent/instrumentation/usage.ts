import { defineInstrumentation } from "eve/instrumentation";

import { createBackgroundQueue } from "../lib/background-queue.ts";
import { signedInternalPost } from "../lib/internal-request.ts";

/**
 * Per-call token metering.
 *
 * Groq reports usage on each completion but exposes no account-usage API, so
 * the only honest source is the framework's own `model.call.settled` event.
 * Each completed call is posted to the application's signed internal route,
 * which resolves the owning user from the durable session and stores one row
 * keyed by the provider-call idempotency key.
 *
 * The post runs on a bounded background queue instead of inline: metering must
 * never add latency to a turn, and a slow or unreachable application must not
 * hold the model. The queue retries with backoff, drops when full, and is
 * flushed before the session goes idle and on shutdown, so a normal lifecycle
 * still delivers what it accepted.
 *
 * A failed post never fails the turn: the dashboard is an estimate, and a
 * missing usage row must not cost a customer their answer.
 */

const USAGE_PATH = "/api/agent/internal/ai-usage";
const POST_TIMEOUT_MS = 2_500;
const RUNTIME_PRINCIPAL = "eve-agent-runtime";

interface ModelRef {
  readonly provider: string;
  readonly model: string;
}

interface UsageRecord {
  readonly idempotencyKey: string;
  readonly sessionId: string;
  readonly rootSessionId: string;
  readonly runId: string;
  readonly attempt: number;
  readonly turnId?: string;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd?: number;
  readonly finishReason?: string;
  readonly occurredAt: string;
}

const usageQueue = createBackgroundQueue<UsageRecord>(
  async (record) => {
    await signedInternalPost({
      path: USAGE_PATH,
      label: "AI usage metering",
      principalId: RUNTIME_PRINCIPAL,
      timeoutMs: POST_TIMEOUT_MS,
      payload: { ...record },
    });
  },
  {
    name: "ai-usage-metering",
    maxPending: 128,
    concurrency: 2,
    maxAttempts: 4,
    circuitFailureThreshold: 5,
    circuitCooldownMs: 60_000,
    onDrop: (reason, attempts) => {
      console.warn("usage instrumentation: usage record dropped", { reason, attempts });
    },
  },
);

function readModelRef(value: unknown): ModelRef | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const provider = Reflect.get(value, "provider");
  const model = Reflect.get(value, "model");
  return typeof provider === "string" && typeof model === "string" ? { provider, model } : null;
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export default defineInstrumentation({
  events: {
    "model.call.started"(event, ctx) {
      ctx.state.set({ provider: event.model.provider, model: event.model.modelId });
    },
    "model.call.settled"(event, ctx) {
      if (event.outcome !== "completed") return;
      const usage = event.usage;
      const inputTokens = tokenCount(usage.inputTokens);
      const outputTokens = tokenCount(usage.outputTokens);
      const cacheReadTokens = tokenCount(usage.inputTokenDetails?.cacheReadTokens);
      const cacheWriteTokens = tokenCount(usage.inputTokenDetails?.cacheWriteTokens);
      if (inputTokens === 0 && outputTokens === 0) return;
      const model = readModelRef(ctx.state.get());
      if (!model) return;
      usageQueue.enqueue({
        idempotencyKey: event.idempotencyKey,
        sessionId: event.scope.sessionId,
        rootSessionId: event.scope.rootSessionId,
        runId: event.scope.runId,
        attempt: event.scope.attempt,
        ...(event.scope.turnId ? { turnId: event.scope.turnId } : {}),
        provider: model.provider,
        model: model.model,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        ...(typeof usage.costUsd === "number" ? { costUsd: usage.costUsd } : {}),
        ...(event.finishReason ? { finishReason: event.finishReason } : {}),
        occurredAt: new Date().toISOString(),
      });
    },
  },
  flush() {
    return usageQueue.flush();
  },
  shutdown() {
    return usageQueue.flush();
  },
});
