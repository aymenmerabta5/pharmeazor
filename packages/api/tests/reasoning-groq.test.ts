import { afterEach, describe, expect, it } from "bun:test";

import {
  GroqReasoningError,
  createGroqReasoningClient,
  createOpenRouterReasoningClient,
} from "../src/adapters/reasoning/groq";

const originalFetch = globalThis.fetch;

function client(respond: () => Response) {
  return createGroqReasoningClient({
    apiKey: "test-key",
    fetchImpl: (async () => respond()) as typeof fetch,
  });
}

describe("Groq reasoning adapter", () => {
  it("sends a non-streaming JSON request to the existing model", async () => {
    let body: Record<string, unknown> = {};
    const adapter = createGroqReasoningClient({
      apiKey: "test-key",
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"answer":"ok"}' } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });

    const result = await adapter.complete({ system: "system", user: "user" });

    expect(result.text).toBe('{"answer":"ok"}');
    expect(body.model).toBe("openai/gpt-oss-120b");
    expect(body.stream).toBe(false);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.reasoning_effort).toBe("low");
  });

  it("routes the OpenRouter variant to the pinned model without Groq-only parameters", async () => {
    let body: Record<string, unknown> = {};
    let url = "";
    const adapter = createOpenRouterReasoningClient({
      apiKey: "test-key",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        url = String(input);
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"answer":"ok"}' } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });

    const result = await adapter.complete({ system: "system", user: "user" });

    expect(result.text).toBe('{"answer":"ok"}');
    expect(result.model).toBe("google/gemma-4-31b-it:free");
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(body.model).toBe("google/gemma-4-31b-it:free");
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.response_format).toEqual({ type: "json_object" });
  });

  it("classifies an HTTP failure without exposing the response body", async () => {
    await expect(
      client(
        () =>
          new Response("secret upstream detail", {
            status: 500,
          }),
      ).complete({ system: "system", user: "user" }),
    ).rejects.toMatchObject({ code: "http", status: 500 });
  });

  it("classifies an aborted request as a timeout", async () => {
    const adapter = createGroqReasoningClient({
      apiKey: "test-key",
      fetchImpl: (async () => {
        throw new DOMException("aborted", "AbortError");
      }) as typeof fetch,
    });

    await expect(adapter.complete({ system: "system", user: "user" })).rejects.toBeInstanceOf(
      GroqReasoningError,
    );
    try {
      await adapter.complete({ system: "system", user: "user" });
    } catch (error) {
      expect((error as GroqReasoningError).code).toBe("timeout");
    }
  });

  it("rejects an empty completion", async () => {
    await expect(
      client(
        () =>
          new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ).complete({ system: "system", user: "user" }),
    ).rejects.toMatchObject({ code: "empty" });
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});
