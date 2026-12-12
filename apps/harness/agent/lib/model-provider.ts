import { createGroq } from "@ai-sdk/groq";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { EveLanguageModel } from "eve";

/**
 * Model provider selection for the durable agent.
 *
 * The harness can run the same agent on Groq or OpenRouter. The provider, the
 * model id and the context window are configuration, not code, so switching a
 * deployment between them is an `.env.local` change:
 *
 *   AGENT_MODEL_PROVIDER=openrouter
 *   AGENT_MODEL_ID=google/gemma-4-31b-it:free
 *   OPENROUTER_API_KEY=...
 *
 * OpenRouter is the default when no provider is set, pinned to the named
 * free model `google/gemma-4-31b-it:free` (262,144-token context, tool
 * calling confirmed on its live OpenRouter endpoint, multilingual support
 * across 140+ languages including French and Arabic) instead of the rotating
 * `openrouter/free` router. Set `AGENT_MODEL_PROVIDER=groq` to run Groq
 * `openai/gpt-oss-120b`; that branch is maintained alongside OpenRouter, not
 * replaced by it, and stays the benchmark's measured model. The credential is
 * validated lazily, on the first model call, so a build with a placeholder key
 * still compiles; `instrumentation/startup.ts` also checks it when the server
 * starts.
 *
 * Model ids are allowlisted per provider: an explicit `AGENT_MODEL_ID`
 * outside the selected provider's list is rejected rather than silently
 * passed through, so a typo cannot route the agent to an unintended model.
 */

export const AGENT_MODEL_PROVIDERS = ["groq", "openrouter"] as const;
export type AgentModelProvider = (typeof AGENT_MODEL_PROVIDERS)[number];

interface ProviderDefaults {
  readonly modelId: string;
  readonly contextWindowTokens: number;
  readonly apiKeyVariable: string;
}

export const GROQ_AGENT_MODEL_ID = "openai/gpt-oss-120b" as const;
export const OPENROUTER_AGENT_MODEL_ID = "google/gemma-4-31b-it:free" as const;

/**
 * Researched OpenRouter alternative: 1M context and tool calling with
 * structured outputs; French is a documented supported language, Arabic
 * appears only in pretraining data, so it stays an explicit opt-in rather
 * than the default.
 */
export const OPENROUTER_AGENT_MODEL_ALTERNATIVE_ID = "nvidia/nemotron-3.5-super-vl:free" as const;

// Sync obligation: keep pinned model ids in parity across every allowlist site; guarded by apps/harness/tests/model-allowlist-parity.test.ts.
/** Model ids accepted per provider. Anything else is rejected. */
export const AGENT_MODEL_ALLOWLIST: Record<AgentModelProvider, readonly string[]> = {
  groq: [GROQ_AGENT_MODEL_ID],
  openrouter: [OPENROUTER_AGENT_MODEL_ID, OPENROUTER_AGENT_MODEL_ALTERNATIVE_ID],
};

/** Known context windows for allowlisted models, used when no override is set. */
const MODEL_CONTEXT_WINDOWS: Readonly<Record<string, number>> = {
  [GROQ_AGENT_MODEL_ID]: 131_072,
  [OPENROUTER_AGENT_MODEL_ID]: 262_144,
  [OPENROUTER_AGENT_MODEL_ALTERNATIVE_ID]: 1_000_000,
};

const PROVIDER_DEFAULTS: Record<AgentModelProvider, ProviderDefaults> = {
  groq: {
    modelId: GROQ_AGENT_MODEL_ID,
    contextWindowTokens: 131_072,
    apiKeyVariable: "GROQ_API_KEY",
  },
  openrouter: {
    // Pinned named free model (see header): Gemma 4 31B on OpenRouter,
    // 262,144-token context, native function calling, 140+ languages.
    modelId: OPENROUTER_AGENT_MODEL_ID,
    contextWindowTokens: 262_144,
    apiKeyVariable: "OPENROUTER_API_KEY",
  },
};

function assertModelAllowed(provider: AgentModelProvider, modelId: string): void {
  const allowed = AGENT_MODEL_ALLOWLIST[provider];
  if (!allowed.includes(modelId)) {
    throw new Error(
      `AGENT_MODEL_ID "${modelId}" is not allowlisted for AGENT_MODEL_PROVIDER=${provider}. ` +
        `Allowed models: ${allowed.join(", ")}.`,
    );
  }
}

export interface AgentModelConfig {
  readonly provider: AgentModelProvider;
  readonly modelId: string;
  readonly contextWindowTokens: number;
}

function parseProvider(raw: string | undefined): AgentModelProvider {
  const value = raw?.trim().toLowerCase();
  if (!value) return "openrouter";
  if (value === "groq" || value === "openrouter") return value;
  throw new Error(`AGENT_MODEL_PROVIDER must be "groq" or "openrouter"; received "${raw ?? ""}".`);
}

/**
 * Resolve the selected provider and its model settings.
 *
 * The model id and context window have provider-specific defaults. An explicit
 * `AGENT_MODEL_ID` must be on the provider allowlist, and
 * `AGENT_MODEL_CONTEXT_WINDOW` overrides the selected model's known window.
 */
export function resolveAgentModelConfig(env: NodeJS.ProcessEnv = process.env): AgentModelConfig {
  const provider = parseProvider(env.AGENT_MODEL_PROVIDER);
  const defaults = PROVIDER_DEFAULTS[provider];
  const modelId = env.AGENT_MODEL_ID?.trim() || defaults.modelId;
  assertModelAllowed(provider, modelId);

  const rawContextWindow = env.AGENT_MODEL_CONTEXT_WINDOW?.trim();
  const contextWindowTokens = rawContextWindow
    ? Number(rawContextWindow)
    : (MODEL_CONTEXT_WINDOWS[modelId] ?? defaults.contextWindowTokens);
  if (!Number.isInteger(contextWindowTokens) || contextWindowTokens <= 0) {
    throw new Error("AGENT_MODEL_CONTEXT_WINDOW must be a positive integer number of tokens.");
  }

  return { provider, modelId, contextWindowTokens };
}

/**
 * Read the credential for the selected provider, or fail with an actionable
 * message. The value is never included in the error.
 */
export function requireAgentModelApiKey(
  config: AgentModelConfig,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const variable = PROVIDER_DEFAULTS[config.provider].apiKeyVariable;
  const value = env[variable]?.trim();
  if (!value || value.startsWith("REPLACE_WITH")) {
    throw new Error(
      `${variable} is not configured. Set a real key for ` +
        `AGENT_MODEL_PROVIDER=${config.provider} in the server environment before starting an Eve turn.`,
    );
  }
  return value;
}

/**
 * Wrap a provider model so the selected credential is checked immediately
 * before each call. The provider is constructed eagerly with whatever value
 * exists, which keeps `eve build` working with a placeholder; the check runs
 * on the first real call instead.
 */
function withCredentialCheck(
  delegate: EveLanguageModel,
  config: AgentModelConfig,
  env: NodeJS.ProcessEnv,
): EveLanguageModel {
  return {
    specificationVersion: delegate.specificationVersion,
    provider: delegate.provider,
    modelId: delegate.modelId,
    doGenerate(options) {
      requireAgentModelApiKey(config, env);
      return delegate.doGenerate(options);
    },
    doStream(options) {
      requireAgentModelApiKey(config, env);
      return delegate.doStream(options);
    },
  };
}

/** Build the Eve model for the selected provider. */
export function createAgentModel(
  config: AgentModelConfig,
  env: NodeJS.ProcessEnv = process.env,
): EveLanguageModel {
  if (config.provider === "openrouter") {
    const openrouter = createOpenRouter({
      apiKey: env.OPENROUTER_API_KEY,
      ...(env.OPENROUTER_BASE_URL?.trim() ? { baseURL: env.OPENROUTER_BASE_URL.trim() } : {}),
      appName: env.OPENROUTER_APP_TITLE?.trim() || "Pharmeazor",
      ...(env.OPENROUTER_HTTP_REFERER?.trim() || env.BETTER_AUTH_URL?.trim()
        ? { appUrl: (env.OPENROUTER_HTTP_REFERER ?? env.BETTER_AUTH_URL)?.trim() }
        : {}),
      // OpenRouter asks clients to use strict compatibility so stream options
      // and provider metadata are sent in the OpenRouter wire format.
      compatibility: "strict",
    });
    return withCredentialCheck(openrouter.languageModel(config.modelId), config, env);
  }

  const groq = createGroq({ apiKey: env.GROQ_API_KEY });
  return withCredentialCheck(groq.languageModel(config.modelId), config, env);
}

/**
 * Provider-specific model options.
 *
 * `reasoningFormat: "parsed"` is a Groq option: gpt-oss always reasons and Groq
 * otherwise inlines the reasoning channel markers in the answer text. Other
 * providers must not receive a Groq-namespaced option object.
 */
export function agentModelOptions(config: AgentModelConfig) {
  if (config.provider !== "groq") return undefined;
  return {
    providerOptions: {
      groq: { reasoningFormat: "parsed" as const },
    },
  };
}
