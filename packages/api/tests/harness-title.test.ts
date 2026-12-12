import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { generateConversationTitle } from "../src/harness/title";

const ENV_KEYS = [
  "AGENT_MODEL_PROVIDER",
  "AGENT_MODEL_ID",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENROUTER_BASE_URL",
] as const;

const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]])) as Record<
  (typeof ENV_KEYS)[number],
  string | undefined
>;
const originalFetch = globalThis.fetch;

function clearEnv(): void {
  for (const key of ENV_KEYS) delete process.env[key];
}

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(clearEnv);
afterEach(() => {
  restoreEnv();
  globalThis.fetch = originalFetch;
});

function stubChatFetch(reply: string): { url: () => string; body: () => Record<string, unknown> } {
  let seenUrl = "";
  let seenBody: Record<string, unknown> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(input);
    seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { url: () => seenUrl, body: () => seenBody };
}

describe("generateConversationTitle provider routing", () => {
  it("uses the pinned OpenRouter model by default, without Groq-only parameters", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test-only";
    const seen = stubChatFetch("Dose de metformine");

    await expect(generateConversationTitle("dose metformine")).resolves.toBe("Dose de metformine");
    expect(seen.url()).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(seen.body().model).toBe("google/gemma-4-31b-it:free");
    expect(seen.body().reasoning_effort).toBeUndefined();
  });

  it("keeps the Groq branch when AGENT_MODEL_PROVIDER=groq", async () => {
    process.env.AGENT_MODEL_PROVIDER = "groq";
    process.env.GROQ_API_KEY = "gsk_test_only";
    const seen = stubChatFetch("Dose metformine");

    await expect(generateConversationTitle("dose metformine")).resolves.toBe("Dose metformine");
    expect(seen.url()).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(seen.body().model).toBe("openai/gpt-oss-120b");
    expect(seen.body().reasoning_effort).toBe("low");
  });

  it("falls back locally when the selected provider key is missing", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      throw new Error("must not be called");
    }) as typeof fetch;

    await expect(generateConversationTitle("dose metformine")).resolves.toBe("dose metformine");
    expect(called).toBe(false);
  });

  it("falls back locally for a non-allowlisted AGENT_MODEL_ID instead of calling it", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test-only";
    process.env.AGENT_MODEL_ID = "openrouter/free";
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      throw new Error("must not be called");
    }) as typeof fetch;

    await expect(generateConversationTitle("dose metformine")).resolves.toBe("dose metformine");
    expect(called).toBe(false);
  });
});
