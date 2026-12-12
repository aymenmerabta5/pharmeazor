import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import agent from "../agent/agent";
import {
  createAgentModel,
  resolveAgentModelConfig,
  requireAgentModelApiKey,
  type AgentModelConfig,
} from "../agent/lib/model-provider.ts";

const MODEL_ENV_KEYS = [
  "AGENT_MODEL_PROVIDER",
  "AGENT_MODEL_ID",
  "AGENT_MODEL_CONTEXT_WINDOW",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENROUTER_BASE_URL",
  "OPENROUTER_APP_TITLE",
  "OPENROUTER_HTTP_REFERER",
] as const;

const originalEnv = Object.fromEntries(
  MODEL_ENV_KEYS.map((key) => [key, process.env[key]]),
) as Record<(typeof MODEL_ENV_KEYS)[number], string | undefined>;

function clearModelEnv(): void {
  for (const key of MODEL_ENV_KEYS) delete process.env[key];
}

function restoreModelEnv(): void {
  for (const key of MODEL_ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(clearModelEnv);
afterEach(restoreModelEnv);

const GROQ_CONFIG: AgentModelConfig = {
  provider: "groq",
  modelId: "openai/gpt-oss-120b",
  contextWindowTokens: 131_072,
};

const OPENROUTER_CONFIG: AgentModelConfig = {
  provider: "openrouter",
  modelId: "google/gemma-4-31b-it:free",
  contextWindowTokens: 262_144,
};

describe("Eve agent model provider", () => {
  it("loads the generated agent definition", () => {
    expect(agent).toBeDefined();
  });

  it("defaults to OpenRouter when no provider is configured", () => {
    expect(resolveAgentModelConfig()).toEqual(OPENROUTER_CONFIG);
  });

  it("keeps the Groq provider selectable", () => {
    process.env.AGENT_MODEL_PROVIDER = "groq";
    expect(resolveAgentModelConfig()).toEqual(GROQ_CONFIG);
  });

  it("selects the pinned OpenRouter model when configured", () => {
    process.env.AGENT_MODEL_PROVIDER = "openrouter";
    expect(resolveAgentModelConfig()).toEqual(OPENROUTER_CONFIG);
  });

  it("honours an allowlisted explicit model id and context window", () => {
    process.env.AGENT_MODEL_PROVIDER = "openrouter";
    process.env.AGENT_MODEL_ID = "nvidia/nemotron-3.5-super-vl:free";
    process.env.AGENT_MODEL_CONTEXT_WINDOW = "32768";
    expect(resolveAgentModelConfig()).toEqual({
      provider: "openrouter",
      modelId: "nvidia/nemotron-3.5-super-vl:free",
      contextWindowTokens: 32_768,
    });
  });

  it("uses the selected allowlisted model's known context window by default", () => {
    process.env.AGENT_MODEL_PROVIDER = "openrouter";
    process.env.AGENT_MODEL_ID = "nvidia/nemotron-3.5-super-vl:free";
    expect(resolveAgentModelConfig().contextWindowTokens).toBe(1_000_000);
  });

  it("rejects model ids outside the selected provider's allowlist", () => {
    process.env.AGENT_MODEL_PROVIDER = "openrouter";
    process.env.AGENT_MODEL_ID = "openrouter/free";
    expect(() => resolveAgentModelConfig()).toThrow(
      /not allowlisted for AGENT_MODEL_PROVIDER=openrouter/,
    );

    process.env.AGENT_MODEL_PROVIDER = "groq";
    process.env.AGENT_MODEL_ID = "google/gemma-4-31b-it:free";
    expect(() => resolveAgentModelConfig()).toThrow(
      /not allowlisted for AGENT_MODEL_PROVIDER=groq/,
    );
  });

  it("rejects an unknown provider", () => {
    process.env.AGENT_MODEL_PROVIDER = "anthropic";
    expect(() => resolveAgentModelConfig()).toThrow(
      /AGENT_MODEL_PROVIDER must be "groq" or "openrouter"/,
    );
  });

  it("rejects an invalid context window", () => {
    process.env.AGENT_MODEL_CONTEXT_WINDOW = "0";
    expect(() => resolveAgentModelConfig()).toThrow(
      /AGENT_MODEL_CONTEXT_WINDOW must be a positive integer/,
    );
  });

  it("validates the Groq key without echoing it", () => {
    process.env.GROQ_API_KEY = "";
    expect(() => requireAgentModelApiKey(GROQ_CONFIG)).toThrow(/GROQ_API_KEY is not configured/);

    process.env.GROQ_API_KEY = "REPLACE_WITH_GROQ_API_KEY";
    let message = "";
    try {
      requireAgentModelApiKey(GROQ_CONFIG);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("GROQ_API_KEY is not configured");
    expect(message).not.toContain("REPLACE_WITH_GROQ_API_KEY");

    process.env.GROQ_API_KEY = "gsk_test_only_key";
    expect(requireAgentModelApiKey(GROQ_CONFIG)).toBe("gsk_test_only_key");
  });

  it("validates the OpenRouter key without echoing it", () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(() => requireAgentModelApiKey(OPENROUTER_CONFIG)).toThrow(
      /OPENROUTER_API_KEY is not configured/,
    );

    process.env.OPENROUTER_API_KEY = "sk-or-v1-test-only-key";
    expect(requireAgentModelApiKey(OPENROUTER_CONFIG)).toBe("sk-or-v1-test-only-key");
  });

  it("constructs the selected model without a key so builds stay credential-free", () => {
    delete process.env.OPENROUTER_API_KEY;
    const model = createAgentModel(OPENROUTER_CONFIG);
    expect(model.provider).toBe("openrouter");
    expect(model.modelId).toBe("google/gemma-4-31b-it:free");
  });
});
