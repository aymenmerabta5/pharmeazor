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
 *   AGENT_MODEL_ID=openrouter/free
 *   OPENROUTER_API_KEY=...
 *
 * OpenRouter is the default when no provider is set. Set
 * `AGENT_MODEL_PROVIDER=groq` to run Groq `openai/gpt-oss-120b`; that branch is
 * maintained alongside OpenRouter, not replaced by it. The credential is
 * validated lazily, on the first model call, so a build with a placeholder key
 * still compiles; `instrumentation/startup.ts` also checks it when the server
 * starts.
 */

export const AGENT_MODEL_PROVIDERS = ["groq", "openrouter"] as const;
export type AgentModelProvider = (typeof AGENT_MODEL_PROVIDERS)[number];

interface ProviderDefaults {
  readonly modelId: string;
  readonly contextWindowTokens: number;
  readonly apiKeyVariable: string;
}

const PROVIDER_DEFAULTS: Record<AgentModelProvider, ProviderDefaults> = {
  groq: {
    modelId: "openai/gpt-oss-120b",
    contextWindowTokens: 131_072,
    apiKeyVariable: "GROQ_API_KEY",
  },
  openrouter: {
    // OpenRouter's free router selects among the free models and filters for
    // the requested capabilities. It supports tools and advertises a 200k
    // context, so the agent's retrieval loop can fit on the free tier.
    modelId: "openrouter/free",
    contextWindowTokens: 200_000,
    apiKeyVariable: "OPENROUTER_API_KEY",
  },
};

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
 * `AGENT_MODEL_ID` or `AGENT_MODEL_CONTEXT_WINDOW` overrides both, so a new
 * OpenRouter model can be tried without a code change.
 */
export function resolveAgentModelConfig(env: NodeJS.ProcessEnv = process.env): AgentModelConfig {
  const provider = parseProvider(env.AGENT_MODEL_PROVIDER);
  const defaults = PROVIDER_DEFAULTS[provider];
  const modelId = env.AGENT_MODEL_ID?.trim() || defaults.modelId;

  const rawContextWindow = env.AGENT_MODEL_CONTEXT_WINDOW?.trim();
  const contextWindowTokens = rawContextWindow
    ? Number(rawContextWindow)
    : defaults.contextWindowTokens;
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
