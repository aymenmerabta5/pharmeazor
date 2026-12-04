import "server-only";

/**
 * Groq reasoning adapter.
 *
 * This is the same provider and model the Eve agent already uses
 * (`openai/gpt-oss-120b` with `GROQ_API_KEY`), but the reasoning path is
 * deliberately non-streaming: the complete structured answer must be validated
 * before the service returns it. There is no retry loop here; a failure is
 * handled by the deterministic fallback in the service.
 */

export const GROQ_REASONING_MODEL = "openai/gpt-oss-120b";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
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
}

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
  if (!apiKey) throw new Error("GROQ_API_KEY is required for graph reasoning");
  const endpoint = options.endpoint ?? GROQ_ENDPOINT;
  const model = options.model ?? GROQ_REASONING_MODEL;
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
            reasoning_effort: "low",
            response_format: { type: "json_object" },
            stream: false,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (isAbort(error)) {
          throw new GroqReasoningError("timeout", "Groq reasoning request timed out");
        }
        throw new GroqReasoningError("network", "Groq reasoning request failed");
      }

      if (!response.ok) {
        throw new GroqReasoningError(
          "http",
          `Groq reasoning request failed with status ${response.status}`,
          response.status,
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new GroqReasoningError("invalid_response", "Groq returned a non-JSON response");
      }
      const text = contentFromBody(body);
      if (!text) {
        throw new GroqReasoningError("empty", "Groq returned an empty completion");
      }
      return { text, model };
    },
  };
}
