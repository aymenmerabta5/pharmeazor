import "server-only";
import { inArray } from "drizzle-orm";
import { agentAiUsage, db, eveAgentSessions } from "@repo/database";
import {
  privateOk,
  privateResponse,
  readSignedEnvelope,
  type JsonObject,
} from "./internal-envelope";

/**
 * Trusted ingestion for one model call's token usage.
 *
 * Groq has no account-usage API, so the harness meters each `model.call.settled`
 * event and posts it here. The signed envelope proves the sender is the agent
 * runtime; the *user* is resolved from the durable session mapping in
 * `eve_agent_sessions`, never from the payload. The idempotency key is the
 * provider-call identity, so a retried callback cannot double-count tokens.
 */

const MAX_CALLBACK_BYTES = 8 * 1024;
const MAX_KEY_LENGTH = 256;
const MAX_NAME_LENGTH = 200;

function text(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function optionalText(value: unknown, maxLength: number): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  return text(value, maxLength);
}

function tokenCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

function optionalCostMicros(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  // Provider cost arrives in dollars; persist micro-dollars so the column stays
  // an integer and a fraction of a cent survives the round trip.
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value * 1_000_000));
}

interface UsageRecord {
  readonly idempotencyKey: string;
  readonly eveSessionId: string;
  readonly rootSessionId: string;
  readonly runId: string;
  readonly attempt: number;
  readonly turnId: string | undefined;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly providerCostUsdMicros: number | undefined;
  readonly finishReason: string | undefined;
  readonly occurredAt: Date;
}

function parseUsage(request: JsonObject): UsageRecord | null {
  const idempotencyKey = text(request.idempotencyKey, MAX_KEY_LENGTH);
  const eveSessionId = text(request.sessionId, MAX_KEY_LENGTH);
  const rootSessionId = text(request.rootSessionId, MAX_KEY_LENGTH);
  const runId = text(request.runId, MAX_KEY_LENGTH);
  const provider = text(request.provider, 64);
  const model = text(request.model, MAX_NAME_LENGTH);
  const attempt = tokenCount(request.attempt);
  const inputTokens = tokenCount(request.inputTokens);
  const outputTokens = tokenCount(request.outputTokens);
  const cacheReadTokens = tokenCount(request.cacheReadTokens);
  const cacheWriteTokens = tokenCount(request.cacheWriteTokens);
  const occurredAtValue = text(request.occurredAt, 64);
  const turnId = optionalText(request.turnId, MAX_KEY_LENGTH);
  const finishReason = optionalText(request.finishReason, 64);
  const providerCostUsdMicros = optionalCostMicros(request.costUsd);
  if (
    !idempotencyKey ||
    !eveSessionId ||
    !rootSessionId ||
    !runId ||
    !provider ||
    !model ||
    attempt === null ||
    inputTokens === null ||
    outputTokens === null ||
    cacheReadTokens === null ||
    cacheWriteTokens === null ||
    !occurredAtValue ||
    turnId === null ||
    finishReason === null ||
    providerCostUsdMicros === null
  ) {
    return null;
  }
  const occurredAt = new Date(occurredAtValue);
  if (!Number.isFinite(occurredAt.getTime())) return null;
  return {
    idempotencyKey,
    eveSessionId,
    rootSessionId,
    runId,
    attempt,
    turnId,
    provider,
    model,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    providerCostUsdMicros,
    finishReason,
    occurredAt,
  };
}

/**
 * Resolve the owning user from the durable session, preferring the exact
 * session over its root so a subagent call still bills the human who started
 * the conversation.
 */
async function resolveOwner(record: UsageRecord): Promise<string | null> {
  const ids =
    record.rootSessionId === record.eveSessionId
      ? [record.eveSessionId]
      : [record.eveSessionId, record.rootSessionId];
  const rows = await db
    .select({ eveSessionId: eveAgentSessions.eveSessionId, userId: eveAgentSessions.userId })
    .from(eveAgentSessions)
    .where(inArray(eveAgentSessions.eveSessionId, ids));
  return (
    rows.find((row) => row.eveSessionId === record.eveSessionId)?.userId ??
    rows.find((row) => row.eveSessionId === record.rootSessionId)?.userId ??
    null
  );
}

export async function handleEveAiUsageCallback(request: Request): Promise<Response> {
  const envelope = await readSignedEnvelope(request, MAX_CALLBACK_BYTES);
  if (!envelope.ok) return envelope.response;
  const payload = envelope.value.request;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return privateResponse(400, "invalid_usage_event", "Invalid usage event.");
  }
  const record = parseUsage(payload as JsonObject);
  if (!record) {
    return privateResponse(400, "invalid_usage_event", "Invalid usage event.");
  }
  try {
    const userId = await resolveOwner(record);
    await db
      .insert(agentAiUsage)
      .values({
        idempotencyKey: record.idempotencyKey,
        eveSessionId: record.eveSessionId,
        userId,
        turnId: record.turnId ?? null,
        runId: record.runId,
        attempt: record.attempt,
        provider: record.provider,
        model: record.model,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
        cacheReadTokens: record.cacheReadTokens,
        cacheWriteTokens: record.cacheWriteTokens,
        providerCostUsdMicros: record.providerCostUsdMicros ?? null,
        finishReason: record.finishReason ?? null,
        occurredAt: record.occurredAt,
      })
      .onConflictDoNothing({ target: agentAiUsage.idempotencyKey });
  } catch {
    return privateResponse(503, "eve_usage_unavailable", "Eve usage storage is unavailable.");
  }
  return privateOk();
}
