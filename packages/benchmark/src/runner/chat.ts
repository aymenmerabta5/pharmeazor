import type { Question, EvidencePassage } from "../dataset/schema";
import { filterApprovedForScoredRun } from "../dataset/loader";
import { buildCacheKey, readCache, writeCache, CacheCorruptionError } from "./cache";
import { createRateLimiter, RateLimitExceededError, type RateLimiter } from "./rate-limit";
import type { ChatRequest, GroqClient, ChatResult } from "../providers/groq/client";
import {
  classifyGroqError,
  GroqKeyRingExhaustedError,
  isDailyQuota,
  type ClassifiedError,
} from "../providers/groq/errors";
import type { RunStopReason } from "./stop";
import {
  appendErrorLine,
  appendResponseLine,
  ensureRunDir,
  readAnsweredQuestionIds,
  readRunMetadata,
  writeRunMetadata,
  type CumulativeUsage,
  type RunMetadata,
} from "../storage/fs";
import {
  RATE_LIMITS_FREE_TIER,
  scaleRateLimits,
  type GenerationConfig,
} from "../config/generation";
import { buildProvenance } from "../config/provenance";
import { ARM_LABELS, isRetrievalArm, type BenchmarkArm } from "../arms";

export type { BenchmarkArm };

export interface ChatBenchmarkInput {
  runId: string;
  mode: BenchmarkArm;
  questions: readonly Question[];
  client: GroqClient;
  cacheDir: string;
  runsDir: string;
  promptVersion: string;
  systemPrompt: string;
  datasetVersion: string;
  datasetHash: string;
  gitSha: string | null;
  generation: GenerationConfig;
  allowDraft: boolean;
  onProgress?: (event: ChatRunProgress) => void;
  /**
   * Optional rate limiter override. Tests inject a fast/no-op limiter so
   * retry tests do not pay the production pacing interval. Production always
   * falls back to `createRateLimiter(scaleRateLimits(RATE_LIMITS_FREE_TIER,
   * keyCount))` so the ring's aggregate quota is usable.
   */
  rateLimiter?: RateLimiter;
  /** Base retry delay for transient errors. Tests set 1 ms; production uses 2 s. */
  backoffBaseMs?: number;
  annotationsHash?: string | null;
  /** Evidence arm: passages keyed by question id (oracle or a retrieval arm). */
  evidenceByQuestionId?: ReadonlyMap<string, readonly EvidencePassage[]>;
  evidenceHash?: string | null;
  /** Retrieval arms only: hash of the recorded retrieval configuration. */
  retrievalConfigHash?: string | null;
  /** Builds the single user message for a question. */
  buildUserMessage: (question: Question) => string;
  temperature?: number | null;
  seed?: number | null;
}

export interface ChatRunProgress {
  answered: number;
  failed: number;
  skipped: number;
  total: number;
  /** 1-based position in the selected order; 0 on the opening event. */
  position: number;
  /** Questions still waiting when the run started or resumed. */
  pending: number;
  /** HTTP attempt for the current question, starting at 1. */
  attempt?: number;
  /** ISO instant the provider said the quota resets, on `rate_limited`. */
  quota_reset_at?: string;
  /** Milliseconds the run is about to wait, on `waiting`. */
  wait_ms?: number;
  /** Why the run stopped, on `rate_limited`. */
  stop_reason?: RunStopReason;
  current_question_id: string;
  phase: "started" | "cache_hit" | "api_call" | "waiting" | "success" | "error" | "rate_limited";
}

export interface ChatRunResult {
  run_id: string;
  mode: BenchmarkArm;
  answered: number;
  failed: number;
  skipped: number;
  total: number;
  cache_hits: number;
  api_calls: number;
  total_tokens: number;
  live_total_tokens: number;
  replay_total_tokens: number;
  /** `null` when the run finished its selection; otherwise why it stopped. */
  stopped: RunStopReason | null;
}

const MAX_ATTEMPTS = 4;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 60_000;
const BACKOFF_JITTER_MS = 250;
// The estimate ceiling lives in RATE_LIMITS_FREE_TIER.target_max_tokens_per_call
// (config/generation.ts) so the admission ceiling has a single source.
/**
 * Wall-clock budget for one question, including retries and backoff.
 *
 * The provider timeout already bounds one call; this bounds the whole retry
 * chain so a saturated key ring can never hold a question for longer than a
 * few minutes. Whatever is left stays pending for a resume.
 */
const MAX_QUESTION_MS = 5 * 60_000;

/** The stored selection and the requested selection describe different runs. */
export class SelectionMismatchError extends Error {
  constructor(
    public readonly runId: string,
    public readonly requested: readonly string[],
    public readonly stored: readonly string[],
  ) {
    super(
      `run ${runId} was started with a different question selection; ` +
        `requested ${requested.length} questions, stored ${stored.length}. ` +
        `Resume with the stored selection or start a new run.`,
    );
    this.name = "SelectionMismatchError";
  }
}

function emptyUsage(): CumulativeUsage {
  return {
    api_calls: 0,
    cache_hits: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    live_prompt_tokens: 0,
    live_completion_tokens: 0,
    live_total_tokens: 0,
    replay_prompt_tokens: 0,
    replay_completion_tokens: 0,
    replay_total_tokens: 0,
    failed_attempts: 0,
  };
}

/** A cheap upper bound used for quota admission, never for billing. */
export function estimatePromptTokens(
  systemPrompt: string,
  userMessage: string,
  maxOutputTokens: number,
): number {
  const inputTokens = Math.ceil((systemPrompt.length + userMessage.length) / 4);
  return Math.min(inputTokens + maxOutputTokens, RATE_LIMITS_FREE_TIER.target_max_tokens_per_call);
}

function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function selectQuestions(input: ChatBenchmarkInput): {
  scope: Question[];
  selected: Question[];
  skipped: string[];
} {
  const eligible = input.allowDraft
    ? [...input.questions]
    : filterApprovedForScoredRun(input.questions);

  if (input.mode === "raw") return { scope: eligible, selected: eligible, skipped: [] };

  const selected: Question[] = [];
  const skipped: string[] = [];
  for (const question of eligible) {
    const evidence = input.evidenceByQuestionId?.get(question.question_id);
    if (evidence && evidence.length > 0) selected.push(question);
    else skipped.push(question.question_id);
  }
  return { scope: eligible, selected, skipped };
}

export async function runChatBenchmark(input: ChatBenchmarkInput): Promise<ChatRunResult> {
  const { scope, selected, skipped } = selectQuestions(input);

  if (selected.length === 0) {
    throw new Error(
      input.mode === "oracle"
        ? "no question has oracle evidence; curate evidence_bundle entries before an oracle run"
        : isRetrievalArm(input.mode)
          ? `no question has retrieved passages for the ${ARM_LABELS[input.mode]} arm; regenerate its retrieval trace before running it`
          : input.allowDraft
            ? "no questions available in the dataset"
            : "no APPROVED questions are available; a pharmacist must approve at least one question before a scored run. Use --allow-draft to run on draft questions for pipeline testing only.",
    );
  }

  await ensureRunDir(input.runsDir, input.runId);

  const existingMeta = await readRunMetadata(input.runsDir, input.runId);
  const selectedIds = scope.map((q) => q.question_id);

  if (
    existingMeta?.selected_question_ids &&
    !sameSelection(existingMeta.selected_question_ids, selectedIds)
  ) {
    throw new SelectionMismatchError(input.runId, selectedIds, existingMeta.selected_question_ids);
  }

  const cumulative: CumulativeUsage = existingMeta?.cumulative_usage
    ? { ...emptyUsage(), ...existingMeta.cumulative_usage }
    : emptyUsage();

  const alreadyAnswered = await readAnsweredQuestionIds(input.runsDir, input.runId);
  const pending = selected.filter((q) => !alreadyAnswered.has(q.question_id));
  const positionById = new Map(selected.map((q, index) => [q.question_id, index + 1]));

  // A resume before the provider's reset instant cannot succeed; return
  // without spending a request to rediscover the same 429.
  const storedResetAt = existingMeta?.quota_reset_at
    ? Date.parse(existingMeta.quota_reset_at)
    : Number.NaN;
  if (Number.isFinite(storedResetAt) && storedResetAt > Date.now()) {
    const stoppedQuota = existingMeta?.quota_stopped ?? "tokens_per_day";
    input.onProgress?.({
      answered: alreadyAnswered.size,
      failed: 0,
      skipped: skipped.length,
      total: scope.length,
      position: 0,
      pending: pending.length,
      current_question_id: "",
      phase: "rate_limited",
      quota_reset_at: existingMeta?.quota_reset_at ?? undefined,
    });
    return {
      run_id: input.runId,
      mode: input.mode,
      answered: alreadyAnswered.size,
      failed: 0,
      skipped: skipped.length,
      total: scope.length,
      cache_hits: 0,
      api_calls: 0,
      total_tokens: 0,
      live_total_tokens: 0,
      replay_total_tokens: 0,
      stopped: stoppedQuota,
    };
  }

  const nowIso = new Date().toISOString();
  const provenance = buildProvenance({
    systemPrompt: input.systemPrompt,
    selectedQuestionIds: selectedIds,
    temperature: input.temperature ?? null,
    seed: input.seed ?? null,
  });

  const initialMeta: RunMetadata = {
    ...existingMeta,
    run_id: input.runId,
    started_at: existingMeta?.started_at ?? nowIso,
    updated_at: nowIso,
    status: "RUNNING",
    model_id: input.generation.model_id,
    provider: input.generation.provider,
    reasoning_effort: input.generation.reasoning_effort,
    prompt_version: input.promptVersion,
    dataset_version: input.datasetVersion,
    dataset_hash: input.datasetHash,
    git_sha: input.gitSha,
    generation: { ...input.generation },
    total_questions: scope.length,
    allow_draft: input.allowDraft,
    run_mode: input.mode,
    annotations_hash: input.annotationsHash ?? existingMeta?.annotations_hash ?? null,
    selection_hash: provenance.selection_hash,
    selected_question_ids: [...selectedIds],
    skipped_question_ids: skipped,
    provenance,
    evidence_hash: input.evidenceHash ?? null,
    retrieval_config_hash: isRetrievalArm(input.mode) ? (input.retrievalConfigHash ?? null) : null,
    cumulative_usage: cumulative,
    quota_reset_at: null,
    quota_stopped: null,
  };

  await writeRunMetadata(input.runsDir, input.runId, initialMeta);

  let answered = selected.filter((q) => alreadyAnswered.has(q.question_id)).length;
  let failed = 0;
  let stopped: ChatRunResult["stopped"] = null;
  let modelRevision: string | null = null;
  let quotaResetAt: string | null = null;
  let dailyQuotaError: ClassifiedError | null = null;
  let keyRingError: GroqKeyRingExhaustedError | null = null;

  // The limiter's wait callback fires before a sleep, so the CLI can show
  // "pacing 3.2s" instead of looking hung. Updated at each question.
  let currentPosition = 0;
  let currentQuestionId = "";

  const emit = (
    event: Omit<ChatRunProgress, "answered" | "failed" | "skipped" | "total" | "pending">,
  ): void => {
    input.onProgress?.({
      answered,
      failed,
      skipped: skipped.length,
      total: scope.length,
      pending: pending.length,
      ...event,
    });
  };

  const limiter =
    input.rateLimiter ??
    createRateLimiter(
      scaleRateLimits(RATE_LIMITS_FREE_TIER, input.client.keyCount ?? 1),
      Date.now,
      (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      (ms) => {
        emit({
          position: currentPosition,
          current_question_id: currentQuestionId,
          phase: "waiting",
          wait_ms: Math.round(ms),
        });
      },
    );

  // Pacing tracks what the provider actually returned, not the output ceiling:
  // pacing on `max_output_tokens` would idle for seconds after calls that
  // answered in a few hundred tokens. Daily admission still uses the
  // conservative ceiling.
  let observedCompletionTokens = 0;
  let observedCompletionCalls = 0;
  const pacingEstimate = (systemPrompt: string, userMessage: string): number => {
    const inputTokens = Math.ceil((systemPrompt.length + userMessage.length) / 4);
    const completion =
      observedCompletionCalls > 0
        ? Math.ceil(observedCompletionTokens / observedCompletionCalls)
        : input.generation.max_output_tokens;
    return Math.min(inputTokens + completion, RATE_LIMITS_FREE_TIER.target_max_tokens_per_call);
  };

  emit({ position: 0, current_question_id: "", phase: "started" });

  for (const question of pending) {
    const position = positionById.get(question.question_id) ?? 0;
    currentPosition = position;
    currentQuestionId = question.question_id;
    const questionStartedAt = Date.now();

    const userMessage = input.buildUserMessage(question);
    const cacheKey = buildCacheKey({
      mode: input.mode,
      model_id: input.generation.model_id,
      prompt_version: input.promptVersion,
      system_prompt: input.systemPrompt,
      user_message: userMessage,
      generation: input.generation,
      payload_hash: input.evidenceHash ?? null,
    });

    let cached: ChatResult | null = null;
    try {
      cached = await readCache(input.cacheDir, cacheKey);
    } catch (err) {
      if (!(err instanceof CacheCorruptionError)) throw err;
      await appendErrorLine(input.runsDir, input.runId, {
        question_id: question.question_id,
        cache_key: cacheKey,
        class: "permanent",
        code: "CACHE_CORRUPT",
        message: err.message,
        attempts: 0,
        recorded_at: new Date().toISOString(),
      });
      failed += 1;
      emit({ position, current_question_id: question.question_id, phase: "error" });
      continue;
    }

    if (cached) {
      await appendResponseLine(input.runsDir, input.runId, {
        question_id: question.question_id,
        cache_key: cacheKey,
        source: "cache",
        content: cached.content,
        usage: cached.usage,
        finish_reason: cached.finish_reason,
        request_id: cached.request_id,
        latency_ms: cached.latency_ms,
        answered_at: new Date().toISOString(),
      });
      answered += 1;
      cumulative.cache_hits += 1;
      // Replayed usage is recorded separately. It was already billed when the
      // cache entry was created; adding it to the live total would misstate
      // what this run actually spent.
      cumulative.replay_prompt_tokens =
        (cumulative.replay_prompt_tokens ?? 0) + (cached.usage.prompt_tokens ?? 0);
      cumulative.replay_completion_tokens =
        (cumulative.replay_completion_tokens ?? 0) + (cached.usage.completion_tokens ?? 0);
      cumulative.replay_total_tokens =
        (cumulative.replay_total_tokens ?? 0) + (cached.usage.total_tokens ?? 0);
      cumulative.prompt_tokens += cached.usage.prompt_tokens ?? 0;
      cumulative.completion_tokens += cached.usage.completion_tokens ?? 0;
      cumulative.total_tokens += cached.usage.total_tokens ?? 0;
      emit({ position, current_question_id: question.question_id, phase: "cache_hit" });
      continue;
    }

    const request: ChatRequest = {
      system: input.systemPrompt,
      user: userMessage,
      generation: input.generation,
    };

    let result: ChatResult | null = null;
    let lastError: unknown = null;
    let attempts = 0;
    let questionTimedOut = false;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      // The whole retry chain is bounded, not just one HTTP call. A question
      // that cannot finish inside the budget is recorded and the run moves on.
      if (Date.now() - questionStartedAt > MAX_QUESTION_MS) {
        lastError = new Error(
          `question exceeded its ${Math.round(MAX_QUESTION_MS / 1000)}s budget`,
        );
        questionTimedOut = true;
        break;
      }
      emit({
        position,
        current_question_id: question.question_id,
        phase: "api_call",
        attempt,
      });
      try {
        const estimated = estimatePromptTokens(
          input.systemPrompt,
          userMessage,
          input.generation.max_output_tokens,
        );
        // Stop before queuing when today's quota cannot fit the call. The
        // pending questions stay unanswered so a later resume continues them.
        limiter.assertDailyCapacity(estimated);
        // Proactive throttle: hold the request until the free-tier window
        // has room for this call. Pacing uses observed output, so the wait
        // reflects the provider instead of the output ceiling.
        await limiter.waitForSlot(pacingEstimate(input.systemPrompt, userMessage));
        // From here on an HTTP request will be made. Count the attempt even
        // if it throws a 429 or 5xx, because the attempt consumed a request
        // slot on Groq's side and belongs in the audit total.
        attempts += 1;
        cumulative.api_calls += 1;
        result = await input.client.chat(request);
        modelRevision = modelRevision ?? result.response_model ?? null;
        cumulative.live_prompt_tokens =
          (cumulative.live_prompt_tokens ?? 0) + (result.usage.prompt_tokens ?? 0);
        cumulative.live_completion_tokens =
          (cumulative.live_completion_tokens ?? 0) + (result.usage.completion_tokens ?? 0);
        cumulative.live_total_tokens =
          (cumulative.live_total_tokens ?? 0) + (result.usage.total_tokens ?? 0);
        cumulative.prompt_tokens += result.usage.prompt_tokens ?? 0;
        cumulative.completion_tokens += result.usage.completion_tokens ?? 0;
        cumulative.total_tokens += result.usage.total_tokens ?? 0;
        limiter.recordUsage(result.usage.total_tokens ?? 0);
        if ((result.usage.completion_tokens ?? 0) > 0) {
          observedCompletionTokens += result.usage.completion_tokens ?? 0;
          observedCompletionCalls += 1;
        }
        break;
      } catch (err) {
        if (err instanceof RateLimitExceededError) {
          stopped = err.kind === "tokens_per_day" ? "tokens_per_day" : "requests_per_day";
          break;
        }
        if (err instanceof GroqKeyRingExhaustedError) {
          stopped = "groq_keys_exhausted";
          keyRingError = err;
          break;
        }
        lastError = err;
        cumulative.failed_attempts = (cumulative.failed_attempts ?? 0) + 1;
        const classified = classifyGroqError(err);
        // A daily quota cannot recover by waiting seconds. Stop before burning
        // the remaining attempts and leave the question pending for a resume.
        if (isDailyQuota(classified)) {
          stopped = classified.limit_kind === "requests" ? "requests_per_day" : "tokens_per_day";
          dailyQuotaError = classified;
          quotaResetAt = new Date(
            Date.now() + Math.max(classified.retry_after_ms ?? 60_000, 60_000),
          ).toISOString();
          break;
        }
        if (classified.class === "permanent" || attempt === MAX_ATTEMPTS) break;
        const backoff =
          classified.retry_after_ms ??
          Math.min(MAX_BACKOFF_MS, (input.backoffBaseMs ?? BASE_BACKOFF_MS) * 2 ** (attempt - 1));
        const jitter = Math.floor(Math.random() * BACKOFF_JITTER_MS);
        const remaining = Math.max(MAX_QUESTION_MS - (Date.now() - questionStartedAt), 0);
        const wait = Math.min(Math.min(backoff, MAX_BACKOFF_MS) + jitter, remaining);
        if (wait > 0) {
          emit({
            position,
            current_question_id: question.question_id,
            phase: "waiting",
            wait_ms: Math.round(wait),
          });
          await sleep(wait);
        }
      }
    }

    if (stopped) {
      if (dailyQuotaError || keyRingError) {
        await appendErrorLine(input.runsDir, input.runId, {
          question_id: question.question_id,
          cache_key: cacheKey,
          class: "transient",
          code: keyRingError ? "KEYS_EXHAUSTED" : "DAILY_QUOTA",
          status_code: dailyQuotaError?.status_code,
          message: keyRingError?.message ?? dailyQuotaError?.message ?? "quota stopped the run",
          attempts,
          recorded_at: new Date().toISOString(),
        });
        emit({
          position,
          current_question_id: question.question_id,
          phase: "rate_limited",
          quota_reset_at: quotaResetAt ?? undefined,
          stop_reason: stopped,
        });
      }
      break;
    }

    if (!result) {
      const classified = classifyGroqError(lastError);
      await appendErrorLine(input.runsDir, input.runId, {
        question_id: question.question_id,
        cache_key: cacheKey,
        class: classified.class,
        code: questionTimedOut ? "QUESTION_TIMEOUT" : undefined,
        status_code: classified.status_code,
        message: classified.message,
        attempts,
        recorded_at: new Date().toISOString(),
      });
      failed += 1;
      emit({ position, current_question_id: question.question_id, phase: "error" });
      continue;
    }

    await writeCache(input.cacheDir, cacheKey, result);
    await appendResponseLine(input.runsDir, input.runId, {
      question_id: question.question_id,
      cache_key: cacheKey,
      source: "api",
      content: result.content,
      usage: result.usage,
      finish_reason: result.finish_reason,
      request_id: result.request_id,
      latency_ms: result.latency_ms,
      answered_at: new Date().toISOString(),
    });
    answered += 1;
    emit({ position, current_question_id: question.question_id, phase: "success" });
  }

  const finalMeta = await readRunMetadata(input.runsDir, input.runId);
  if (finalMeta) {
    await writeRunMetadata(input.runsDir, input.runId, {
      ...finalMeta,
      updated_at: new Date().toISOString(),
      status: stopped ? "RATE_LIMITED" : failed === 0 ? "COMPLETED" : "COMPLETED_WITH_ERRORS",
      provenance: buildProvenance({
        systemPrompt: input.systemPrompt,
        selectedQuestionIds: selectedIds,
        temperature: input.temperature ?? null,
        seed: input.seed ?? null,
        modelRevision,
      }),
      cumulative_usage: cumulative,
      quota_reset_at: quotaResetAt,
      quota_stopped: stopped,
    });
  }

  return {
    run_id: input.runId,
    mode: input.mode,
    answered,
    failed,
    skipped: skipped.length,
    total: scope.length,
    cache_hits: cumulative.cache_hits,
    api_calls: cumulative.api_calls,
    total_tokens: cumulative.total_tokens,
    live_total_tokens: cumulative.live_total_tokens ?? 0,
    replay_total_tokens: cumulative.replay_total_tokens ?? 0,
    stopped,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
