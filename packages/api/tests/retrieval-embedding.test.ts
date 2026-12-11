import { afterEach, describe, expect, it } from "bun:test";

import { createHttpEmbeddingAdapter } from "../src/adapters/retrieval/embedding";
import type { EmbeddingRuntimeConfig } from "../src/adapters/retrieval/config";

/**
 * The HTTP embedding adapter is the only runtime path from text to vectors.
 * These tests mock `fetch` and pin the wire shape of both modes (TEI and
 * OpenAI-compatible), plus every guard that must stop a bad vector before it
 * reaches the index.
 */

const originalFetch = globalThis.fetch;

interface Call {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

function serve(handler: (call: Call) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return calls;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function config(overrides: Partial<EmbeddingRuntimeConfig> = {}): EmbeddingRuntimeConfig {
  return {
    url: "http://tei.test",
    model: "BAAI/bge-m3",
    dimensions: 3,
    mode: "tei",
    timeoutMs: 1_000,
    batchSize: 16,
    ...overrides,
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("HTTP embedding adapter", () => {
  it("posts TEI inputs to /embed and returns the vectors", async () => {
    const calls = serve(() =>
      jsonResponse([
        [0.1, 0.2, 0.3],
        [0.4, 0.5, 0.6],
      ]),
    );

    const vectors = await createHttpEmbeddingAdapter(config()).embedDocuments(["a", "b"]);

    expect(vectors).toEqual([
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://tei.test/embed");
    expect(calls[0]?.body).toEqual({ inputs: ["a", "b"], truncate: true });
  });

  it("accepts the TEI object envelope as well as a bare array", async () => {
    serve(() => jsonResponse({ embeddings: [[0.7, 0.8, 0.9]] }));

    expect(await createHttpEmbeddingAdapter(config()).embedQuery("query")).toEqual([0.7, 0.8, 0.9]);
  });

  it("sorts OpenAI data by index before returning it", async () => {
    const calls = serve(() =>
      jsonResponse({
        data: [
          { index: 1, embedding: [0.4, 0.5, 0.6] },
          { index: 0, embedding: [0.1, 0.2, 0.3] },
        ],
      }),
    );

    const vectors = await createHttpEmbeddingAdapter(
      config({ mode: "openai", url: "http://vllm.test" }),
    ).embedDocuments(["a", "b"]);

    expect(vectors).toEqual([
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
    ]);
    expect(calls[0]?.url).toBe("http://vllm.test/v1/embeddings");
    expect(calls[0]?.body).toEqual({
      model: "BAAI/bge-m3",
      input: ["a", "b"],
      encoding_format: "float",
    });
  });

  it("sends the API key as a bearer token when configured", async () => {
    const calls = serve(() => jsonResponse([[0.1, 0.2, 0.3]]));

    await createHttpEmbeddingAdapter(config({ apiKey: "secret" })).embedQuery("q");

    expect(calls[0]?.headers.authorization).toBe("Bearer secret");
  });

  it("surfaces an HTTP failure with its status and a bounded body", async () => {
    serve(() => new Response("model is not loaded", { status: 503 }));

    await expect(createHttpEmbeddingAdapter(config()).embedQuery("q")).rejects.toThrow(
      /HTTP 503: model is not loaded/,
    );
  });

  it("rejects an unreadable JSON body", async () => {
    serve(() => new Response("<html>gateway</html>", { status: 200 }));

    await expect(createHttpEmbeddingAdapter(config()).embedQuery("q")).rejects.toThrow(
      /unreadable JSON/,
    );
  });

  it("rejects a vector with the wrong dimension", async () => {
    serve(() => jsonResponse([[0.1, 0.2]]));

    await expect(createHttpEmbeddingAdapter(config()).embedQuery("q")).rejects.toThrow(
      /invalid vector at position 0/,
    );
  });

  it("rejects a non-finite vector entry", async () => {
    serve(() => jsonResponse([[0.1, null, 0.3]]));

    await expect(createHttpEmbeddingAdapter(config()).embedQuery("q")).rejects.toThrow(
      /non-finite value at position 0/,
    );
  });

  it("rejects a vector count that does not match the input count", async () => {
    serve(() => jsonResponse([[0.1, 0.2, 0.3]]));

    await expect(createHttpEmbeddingAdapter(config()).embedDocuments(["a", "b"])).rejects.toThrow(
      /returned 1 vectors for 2 inputs/,
    );
  });

  it("splits documents at the configured batch size", async () => {
    const calls = serve((call) => {
      const { inputs } = call.body as { inputs: string[] };
      return jsonResponse(inputs.map(() => [0.1, 0.2, 0.3]));
    });

    const vectors = await createHttpEmbeddingAdapter(config({ batchSize: 2 })).embedDocuments([
      "a",
      "b",
      "c",
    ]);

    expect(vectors).toHaveLength(3);
    expect(calls.map((call) => (call.body as { inputs: string[] }).inputs.length)).toEqual([2, 1]);
  });

  it("does not call the server when there is nothing to embed", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse([]);
    }) as typeof fetch;

    expect(await createHttpEmbeddingAdapter(config()).embedDocuments([])).toEqual([]);
    expect(called).toBe(false);
  });
});
