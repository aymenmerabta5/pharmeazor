import "server-only";

// Sync obligation: keep pinned model ids in parity across every allowlist site; guarded by apps/harness/tests/model-allowlist-parity.test.ts.
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const OPENROUTER_MODEL = "google/gemma-4-31b-it:free";
const OPENROUTER_MODEL_ALTERNATIVE = "nvidia/nemotron-3.5-super-vl:free";
const TITLE_TIMEOUT_MS = 8_000;
const MAX_PROMPT_CHARS = 2_000;
const MAX_TITLE_CHARS = 64;

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** A usable history label even when the model call is unavailable. */
export function fallbackConversationTitle(prompt: string): string {
  const text = normalize(prompt);
  if (!text) return "New conversation";
  return text.length > MAX_TITLE_CHARS ? `${text.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : text;
}

/**
 * Turns a model reply into a bounded history label.
 *
 * Titles are display text, not instructions: strip the framing models like to
 * add, keep one line, and cap the length so the sidebar never receives a
 * paragraph.
 */
export function sanitizeConversationTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let text = normalize(value);
  if (!text) return null;
  text = text.replace(/^title\s*:\s*/i, "").trim();
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  text = text.replace(/[.!?;:,]+$/, "").trim();
  if (!text) return null;
  return text.length > MAX_TITLE_CHARS ? `${text.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : text;
}

function titleFromChatResponse(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const choices = Reflect.get(value, "choices");
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0];
  if (typeof first !== "object" || first === null || Array.isArray(first)) return null;
  const message = Reflect.get(first, "message");
  if (typeof message !== "object" || message === null || Array.isArray(message)) return null;
  return sanitizeConversationTitle(Reflect.get(message, "content"));
}

interface TitleChatTarget {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly maxTokens: number;
  readonly reasoningEffortLow: boolean;
}

/**
 * Resolves the chat-completions target from the selected agent provider
 * (`AGENT_MODEL_PROVIDER`, default `openrouter`, mirroring the harness).
 * An explicit `AGENT_MODEL_ID` must be allowlisted for that provider;
 * anything else — or a missing/placeholder key — yields no target and the
 * caller keeps the local fallback title.
 */
function titleChatTarget(): TitleChatTarget | null {
  const provider = process.env.AGENT_MODEL_PROVIDER?.trim().toLowerCase() || "openrouter";
  const configuredModel = process.env.AGENT_MODEL_ID?.trim() || undefined;

  if (provider === "groq") {
    if (configuredModel && configuredModel !== GROQ_MODEL) return null;
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey || apiKey.startsWith("REPLACE_WITH")) return null;
    return {
      endpoint: GROQ_ENDPOINT,
      apiKey,
      model: GROQ_MODEL,
      maxTokens: 200,
      reasoningEffortLow: true,
    };
  }

  if (provider !== "openrouter") return null;
  const model = configuredModel ?? OPENROUTER_MODEL;
  if (model !== OPENROUTER_MODEL && model !== OPENROUTER_MODEL_ALTERNATIVE) return null;
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith("REPLACE_WITH")) return null;
  const baseUrl = (process.env.OPENROUTER_BASE_URL?.trim() || OPENROUTER_DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  return {
    endpoint: `${baseUrl}/chat/completions`,
    apiKey,
    model,
    // Allowlisted OpenRouter models may spend tokens on reasoning before the
    // visible title; 200 was sized for Groq's explicit low effort instead.
    maxTokens: 512,
    reasoningEffortLow: false,
  };
}

/**
 * Asks the selected provider's model (the same selection that powers the
 * agent) for a short conversation title. Failure is never fatal: the first
 * prompt is already a useful label.
 */
export async function generateConversationTitle(prompt: string): Promise<string> {
  const fallback = fallbackConversationTitle(prompt);
  const target = titleChatTarget();
  if (!target) return fallback;

  try {
    const response = await fetch(target.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${target.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: target.model,
        messages: [
          {
            role: "system",
            content:
              "You write short conversation titles for a pharmacy assistant. Reply with only the title, 3 to 6 words, in the language of the question, with no quotes and no trailing punctuation.",
          },
          {
            role: "user",
            content: `First question: ${normalize(prompt).slice(0, MAX_PROMPT_CHARS)}`,
          },
        ],
        max_tokens: target.maxTokens,
        temperature: 0.2,
        // gpt-oss is a reasoning model. Without a low effort budget it spends
        // the completion on hidden reasoning and returns empty content. The
        // OpenRouter models do not take this Groq-namespaced parameter, so it
        // is sent only on the Groq branch.
        ...(target.reasoningEffortLow ? { reasoning_effort: "low" } : {}),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
    });
    if (!response.ok) return fallback;
    return titleFromChatResponse(await response.json()) ?? fallback;
  } catch {
    return fallback;
  }
}
