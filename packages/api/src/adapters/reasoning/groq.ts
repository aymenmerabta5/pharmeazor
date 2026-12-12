import "server-only";

/**
 * OpenAI-compatible reasoning adapter (Groq or OpenRouter).
 *
 * The Eve agent defaults to OpenRouter (`google/gemma-4-31b-it:free`) and can
 * select Groq `openai/gpt-oss-120b`; this adapter follows the same selected
 * provider so graph reasoning does not silently stay Groq-only while the
 * agent runs elsewhere. The path is deliberately non-streaming: the complete
 * structured answer must be validated before the service returns it. There is
 * no retry loop here; a failure is handled by the deterministic fallback in
 * the service.
 */

// Sync obligation: keep pinned model ids in parity across every allowlist site; guarded by apps/harness/tests/model-allowlist-parity.test.ts.
export const GROQ_REASONING_MODEL = "openai/gpt-oss-120b";
export const OPENROUTER_REASONING_MODEL = "google/gemma-4-31b-it:free";
export const OPENROUTER_REASONING_MODEL_ALTERNATIVE = "nvidia/nemotron-3.5-super-vl:free";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_TOKENS = 1_800;

export interface ReasoningModelRequest {
  readonly system: string;
  readonly user: string;
  readonly timeoutMs?: number;
}

export interface ReasoningModelResponse {
  readonly text: string;
  readonly model: string;
}

export interface ReasoningModelPort {
  complete(input: ReasoningModelRequest): Promise<ReasoningModelResponse>;
}

export type GroqReasoningErrorCode = "timeout" | "network" | "http" | "invalid_response" | "empty";

export class GroqReasoningError extends Error {
  constructor(
    readonly code: GroqReasoningErrorCode,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "GroqReasoningError";
  }
}

export interface GroqReasoningClientOptions {
  readonly apiKey: string;
  readonly endpoint?: string;
  readonly model?: string;
  readonly fetchImpl?: typeof fetch;
  /** Label used in error messages; defaults to "Groq" for the Groq client. */
  readonly providerLabel?: string;
  /** Variable named when the key is missing; defaults to "GROQ_API_KEY". */
  readonly apiKeyVariable?: string;
  /**
   * Groq/gpt-oss `reasoning_effort` value, or `null` to omit it. Defaults to
   * `"low"` (the Groq client); OpenRouter models do not take this parameter.
   */
  readonly reasoningEffort?: "low" | "medium" | "high" | null;
}

export type OpenRouterReasoningClientOptions = GroqReasoningClientOptions;

interface ChatCompletionBody {
  readonly choices?: readonly {
    readonly message?: { readonly content?: unknown };
  }[];
}

function contentFromBody(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const choices = (body as ChatCompletionBody).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const content = choices[0]?.message?.content;
  return typeof content === "string" && content.trim() ? content.trim() : null;
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "TimeoutError")
  );
}

export function createGroqReasoningClient(options: GroqReasoningClientOptions): ReasoningModelPort {
  const apiKey = options.apiKey.trim();
  const providerLabel = options.providerLabel ?? "Groq";
  if (!apiKey) {
    throw new Error(`${options.apiKeyVariable ?? "GROQ_API_KEY"} is required for graph reasoning`);
  }
  const endpoint = options.endpoint ?? GROQ_ENDPOINT;
  const model = options.model ?? GROQ_REASONING_MODEL;
  const reasoningEffort = options.reasoningEffort === undefined ? "low" : options.reasoningEffort;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async complete(input: ReasoningModelRequest): Promise<ReasoningModelResponse> {
      const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: input.system },
              { role: "user", content: input.user },
            ],
            temperature: 0.1,
            max_tokens: MAX_OUTPUT_TOKENS,
            // gpt-oss always reasons. A low budget keeps the completion from
            // being consumed by hidden reasoning and returning empty content.
            // Only Groq takes this parameter; OpenRouter omits it.
            ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
            response_format: { type: "json_object" },
            stream: false,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (isAbort(error)) {
          throw new GroqReasoningError("timeout", `${providerLabel} reasoning request timed out`);
        }
        throw new GroqReasoningError("network", `${providerLabel} reasoning request failed`);
      }

      if (!response.ok) {
        throw new GroqReasoningError(
          "http",
          `${providerLabel} reasoning request failed with status ${response.status}`,
          response.status,
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new GroqReasoningError(
          "invalid_response",
          `${providerLabel} returned a non-JSON response`,
        );
      }
      const text = contentFromBody(body);
      if (!text) {
        throw new GroqReasoningError("empty", `${providerLabel} returned an empty completion`);
      }
      return { text, model };
    },
  };
}

/**
 * OpenRouter variant of the same OpenAI-compatible client: pinned default
 * model, OpenRouter chat-completions endpoint, and no Groq-only
 * `reasoning_effort` parameter unless the caller explicitly sets one.
 */
export function createOpenRouterReasoningClient(
  options: OpenRouterReasoningClientOptions,
): ReasoningModelPort {
  return createGroqReasoningClient({
    ...options,
    endpoint: options.endpoint ?? OPENROUTER_ENDPOINT,
    model: options.model ?? OPENROUTER_REASONING_MODEL,
    providerLabel: options.providerLabel ?? "OpenRouter",
    apiKeyVariable: options.apiKeyVariable ?? "OPENROUTER_API_KEY",
    reasoningEffort: options.reasoningEffort ?? null,
  });
}
