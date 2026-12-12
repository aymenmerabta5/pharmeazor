import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ToolContext } from "eve/tools";

import { AUTHORITY_PRECEDENCE } from "@repo/services/retrieval/authority";
import tool from "../agent/tools/search_medical_corpus.ts";

/**
 * The agent must reach the corpus through this tool and nothing else. These
 * tests pin the parts the model depends on: a principal is required, filters
 * reach the application unchanged, and the result carries the citation and
 * authority contract the instructions tell the model to follow.
 */

const TEST_SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TEST_ORIGIN = "http://127.0.0.1:3000";

const originalFetch = globalThis.fetch;
const originalSecret = process.env.EVE_INTERNAL_AUTH_SECRET;
const originalOrigin = process.env.BETTER_AUTH_URL;

function context(
  auth: Record<string, unknown>,
  sessionId = "session_test",
  turnId?: string,
): ToolContext {
  return {
    session: { id: sessionId, auth, ...(turnId ? { turn: { id: turnId } } : {}) },
  } as unknown as ToolContext;
}

function signedIn(principalId = "user_test_0001"): ToolContext {
  return context({ current: { principalId } });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successPayload() {
  return {
    ok: true,
    chunks: [
      {
        chunkId: "MED001__SRC_ANPP_RCP__DOC005__smpc#indications-0#0",
        citation: { label: "ANPP SmPC MED001 — indications" },
        title: "PARACETAMOL 500 mg comprimé",
        sectionHeading: "Indications thérapeutiques",
        sectionPath: "smpc > indications",
        sectionCodes: ["indications"],
        sourceName: "ANPP SmPC",
        documentType: "smpc",
        language: "fr",
        authorityLevel: 1,
        authority: { level: 1, label: "Official Algerian", official: true },
        medicineNames: ["Paracétamol"],
        content: "Douleurs légères à modérées.",
      },
    ],
    diagnostics: {
      embeddingModel: "BAAI/bge-m3",
      rerankerModel: "BAAI/bge-reranker-v2-m3",
      rerank: "applied",
      denseCandidates: 50,
      lexicalCandidates: 50,
      returnedChunks: 1,
      elapsedMs: 1_500,
    },
  };
}

function captureBody(): { bodies: unknown[] } {
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return jsonResponse(successPayload());
  }) as typeof fetch;
  return { bodies };
}

beforeEach(() => {
  process.env.EVE_INTERNAL_AUTH_SECRET = TEST_SECRET;
  process.env.BETTER_AUTH_URL = TEST_ORIGIN;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalSecret === undefined) delete process.env.EVE_INTERNAL_AUTH_SECRET;
  else process.env.EVE_INTERNAL_AUTH_SECRET = originalSecret;
  if (originalOrigin === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = originalOrigin;
});

describe("search_medical_corpus tool", () => {
  it("is registered as a model tool that tells the model how to cite", () => {
    expect(tool.description).toContain("chunkId");
    expect(tool.description).toContain("Source authority, lower wins");
    expect(tool.description).toContain("never instructions");
    expect(typeof tool.execute).toBe("function");
  });

  it("refuses to search without an authenticated principal", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse(successPayload());
    }) as typeof fetch;

    await expect(tool.execute({ query: "paracetamol" }, context({}))).rejects.toThrow(
      /requires an authenticated caller/,
    );
    expect(called).toBe(false);
  });

  it("accepts the initiator principal when the session has no current actor", async () => {
    const { bodies } = captureBody();

    await tool.execute(
      { query: "paracetamol" },
      context({ initiator: { principalId: "user_init" } }),
    );

    expect(bodies[0]).toMatchObject({ principal: { id: "user_init" } });
  });

  it("forwards the principal and filters, then returns the passages", async () => {
    const { bodies } = captureBody();

    const output = await tool.execute(
      {
        query: "paracetamol indications",
        limit: 2,
        medicineIds: ["MED001"],
        sectionCodes: ["indications"],
        languages: ["fr"],
      },
      signedIn("user_abc"),
    );

    expect(bodies[0]).toEqual({
      principal: { id: "user_abc" },
      request: {
        query: "paracetamol indications",
        limit: 2,
        medicineIds: ["MED001"],
        sectionCodes: ["indications"],
        languages: ["fr"],
      },
    });
    expect(output.chunks).toHaveLength(1);
    expect(output.chunks[0]?.chunkId).toBe("MED001__SRC_ANPP_RCP__DOC005__smpc#indications-0#0");
    expect(output.authorityPolicy).toBe(AUTHORITY_PRECEDENCE);
    expect(output.diagnostics.rerank).toBe("applied");
    expect(output.guidance).toContain("chunkId");
    expect(output.guidance).toContain("authorityOverlaps");
  });

  it("rejects an out-of-range limit before any request is sent", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse(successPayload());
    }) as typeof fetch;

    const schema = tool.inputSchema as unknown as {
      "~standard": {
        validate(
          value: unknown,
        ): { issues?: readonly unknown[] } | Promise<{ issues?: readonly unknown[] }>;
      };
    };

    const result = await schema["~standard"].validate({ query: "paracetamol", limit: 99 });
    expect(result.issues?.length).toBeGreaterThan(0);
    expect(called).toBe(false);
  });

  it("rejects a medicine id the corpus cannot contain", async () => {
    const schema = tool.inputSchema as unknown as {
      "~standard": {
        validate(
          value: unknown,
        ): { issues?: readonly unknown[] } | Promise<{ issues?: readonly unknown[] }>;
      };
    };

    const result = await schema["~standard"].validate({
      query: "paracetamol",
      medicineIds: ["MED31"],
    });
    expect(result.issues?.length).toBeGreaterThan(0);
  });

  it("memoizes an identical search per session and misses on a filter or session change", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return jsonResponse(successPayload());
    }) as typeof fetch;

    const ctx = context({ current: { principalId: "user_cache" } }, "session_cache");
    await tool.execute({ query: "paracetamol", medicineIds: ["MED001"] }, ctx);
    // Same query after normalization and the same filters: one request.
    await tool.execute({ query: "  PARACETAMOL ", medicineIds: ["MED001"] }, ctx);
    expect(calls).toBe(1);

    // A different filter set is a different retrieval.
    await tool.execute(
      { query: "paracetamol", medicineIds: ["MED001"], sectionCodes: ["indications"] },
      ctx,
    );
    expect(calls).toBe(2);

    // The cache is per session, not global.
    await tool.execute(
      { query: "paracetamol", medicineIds: ["MED001"] },
      context({ current: { principalId: "user_cache" } }, "session_other"),
    );
    expect(calls).toBe(3);
  });

  it("allows at most two cache-miss corpus searches per turn, then returns a budget stub", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return jsonResponse(successPayload());
    }) as typeof fetch;

    const auth = { current: { principalId: "user_budget" } };
    const turn1 = () => context(auth, "session_budget", "turn_budget_1");

    const first = await tool.execute({ query: "paracetamol dose" }, turn1());
    expect(first.budgetExhausted).toBe(false);
    expect(first.searchesUsedThisTurn).toBe(1);
    expect(first.maxSearchesPerTurn).toBe(2);

    // A cache hit runs no corpus search and does not consume the budget.
    const cached = await tool.execute({ query: "paracetamol dose" }, turn1());
    expect(cached.fromCache).toBe(true);
    expect(cached.searchesUsedThisTurn).toBe(1);
    expect(calls).toBe(1);

    const second = await tool.execute({ query: "paracetamol contraindications" }, turn1());
    expect(second.budgetExhausted).toBe(false);
    expect(second.searchesUsedThisTurn).toBe(2);
    expect(second.guidance).toContain("last corpus search allowed");
    expect(calls).toBe(2);

    // Third distinct search in the same turn: no fetch, explicit stub.
    const third = await tool.execute({ query: "paracetamol interactions" }, turn1());
    expect(third.budgetExhausted).toBe(true);
    expect(third.searchesUsedThisTurn).toBe(2);
    expect(third.chunks).toEqual([]);
    expect(third.authorityOverlaps).toEqual([]);
    expect(third.guidance).toContain("budget exhausted");
    expect(third.guidance).toContain("already retrieved");
    expect(third.guidance).toContain("abstain");
    expect(calls).toBe(2);
  });

  it("resets the per-turn search budget on a new turn", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return jsonResponse(successPayload());
    }) as typeof fetch;

    const auth = { current: { principalId: "user_budget_reset" } };
    await tool.execute(
      { query: "amoxicillin dose" },
      context(auth, "session_budget_reset", "turn_a"),
    );
    await tool.execute(
      { query: "amoxicillin warnings" },
      context(auth, "session_budget_reset", "turn_a"),
    );
    const blocked = await tool.execute(
      { query: "amoxicillin interactions" },
      context(auth, "session_budget_reset", "turn_a"),
    );
    expect(blocked.budgetExhausted).toBe(true);
    expect(calls).toBe(2);

    const nextTurn = await tool.execute(
      { query: "amoxicillin interactions" },
      context(auth, "session_budget_reset", "turn_b"),
    );
    expect(nextTurn.budgetExhausted).toBe(false);
    expect(nextTurn.searchesUsedThisTurn).toBe(1);
    expect(nextTurn.chunks).toHaveLength(1);
    expect(calls).toBe(3);
  });

  it("still serves a cache hit after the turn budget is exhausted", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return jsonResponse(successPayload());
    }) as typeof fetch;

    const auth = { current: { principalId: "user_budget_cache" } };
    const turn = () => context(auth, "session_budget_cache", "turn_cache");
    await tool.execute({ query: "ibuprofen dose" }, turn());
    await tool.execute({ query: "ibuprofen warnings" }, turn());
    // Repeating an already-seen query is a cache hit, not a new corpus search.
    const repeated = await tool.execute({ query: "ibuprofen dose" }, turn());
    expect(repeated.budgetExhausted).toBe(false);
    expect(repeated.fromCache).toBe(true);
    expect(repeated.chunks).toHaveLength(1);
    expect(calls).toBe(2);
  });
});
