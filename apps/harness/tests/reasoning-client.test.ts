import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { createHmac } from "node:crypto";

import { reasonWithVerifiedGraphEvidence } from "../agent/lib/reasoning-client.ts";

/**
 * Contract tests for the harness -> application graph reasoning transport.
 *
 * The application route is pinned by `packages/api/tests/reasoning-http.test.ts`.
 * This test pins the harness side of the same signed envelope and the
 * `validated: true` response boundary.
 */

const TEST_SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TEST_ORIGIN = "http://127.0.0.1:3000";
const FIXED_TIME = 1_700_000_000_000;
const QUESTION = "Which substance does DOLIPRANE contain?";
const FIXED_BODY = JSON.stringify({
  principal: { id: "user_test_0001" },
  request: { question: QUESTION },
});

const originalFetch = globalThis.fetch;
const originalSecret = process.env.EVE_INTERNAL_AUTH_SECRET;
const originalOrigin = process.env.BETTER_AUTH_URL;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successPayload() {
  return {
    ok: true,
    wireVersion: 1,
    validated: true,
    bundleId: "bundle:fixture",
    verdict: "supported",
    answer: "DOLIPRANE contains PARACETAMOL [text:ev_1].",
    explanation: "The verified composition edge supports this.",
    citations: [
      {
        bundleId: "text:ev_1",
        kind: "text_span",
        label: "Text span ev_1",
        graphRef: "product:c8d2066067e6582f4e624b739021c1c1",
      },
    ],
    sourceUrls: ["https://example.test/source"],
    limitations: [],
    conflict: null,
    confidence: "high",
    source: "model",
    fallbackReason: null,
    truncated: false,
    diagnostics: {
      verifiedFacts: 3,
      unverifiedFacts: 0,
      verifiedTextEvidence: 1,
      unverifiedTextEvidence: 0,
      verifiedClaims: 1,
      unverifiedClaims: 0,
      blockers: [],
      invalidCitations: [],
      invalidSourceUrls: [],
      invalidRelationships: [],
    },
  };
}

function capture(respond: () => Response): Array<{ url: string; init: RequestInit }> {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond();
  }) as typeof fetch;
  return calls;
}

beforeEach(() => {
  process.env.EVE_INTERNAL_AUTH_SECRET = TEST_SECRET;
  process.env.BETTER_AUTH_URL = TEST_ORIGIN;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setSystemTime();
  if (originalSecret === undefined) delete process.env.EVE_INTERNAL_AUTH_SECRET;
  else process.env.EVE_INTERNAL_AUTH_SECRET = originalSecret;
  if (originalOrigin === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = originalOrigin;
});

describe("harness reasoning client", () => {
  it("signs the request and parses a validated response", async () => {
    setSystemTime(FIXED_TIME);
    const calls = capture(() => jsonResponse(successPayload()));

    const result = await reasonWithVerifiedGraphEvidence("user_test_0001", {
      question: QUESTION,
    });

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(`${TEST_ORIGIN}/api/reasoning/answer`);
    expect(call?.init.body).toBe(FIXED_BODY);
    const expectedSignature = createHmac(
      "sha256",
      createHmac("sha256", TEST_SECRET).update("pharmeazor.eve-internal-envelope.v1").digest(),
    )
      .update(`${FIXED_TIME}\nPOST\n/api/reasoning/answer\n`)
      .update(FIXED_BODY)
      .digest("base64url");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("x-ghostinit-eve-timestamp")).toBe(String(FIXED_TIME));
    expect(headers.get("x-ghostinit-eve-signature")).toBe(expectedSignature);
    expect(result.validated).toBe(true);
    expect(result.answer).toContain("PARACETAMOL");
  });

  it("rejects a response that was not marked validated", async () => {
    capture(() => jsonResponse({ ...successPayload(), validated: false }));

    await expect(
      reasonWithVerifiedGraphEvidence("user_test_0001", { question: QUESTION }),
    ).rejects.toThrow("not marked validated");
  });

  it("rejects a response with an invalid citation shape", async () => {
    capture(() =>
      jsonResponse({
        ...successPayload(),
        citations: [{ bundleId: "text:ev_1", kind: "invented", label: "x", graphRef: null }],
      }),
    );

    await expect(
      reasonWithVerifiedGraphEvidence("user_test_0001", { question: QUESTION }),
    ).rejects.toThrow("invalid kind");
  });

  it("accepts a validated path and keeps its relation order", async () => {
    capture(() =>
      jsonResponse({
        ...successPayload(),
        path: {
          nodes: [
            { id: "product:p1", label: "DOLIPRANE", kind: "MedicinalProduct" },
            { id: "substance:s1", label: "PARACETAMOL", kind: "Substance" },
          ],
          relations: [
            {
              type: "CONTAINS_SUBSTANCE",
              from: "product:p1",
              to: "substance:s1",
              fromLabel: "DOLIPRANE",
              toLabel: "PARACETAMOL",
              direction: "forward",
            },
          ],
          depth: 1,
          maxDepth: 4,
          schemaVersion: "kg-v1",
          depthPolicy: "kg-v1:forward+explicit-reverse:max-4",
        },
      }),
    );

    const result = await reasonWithVerifiedGraphEvidence("user_test_0001", {
      question: QUESTION,
    });

    expect(result.path?.depth).toBe(1);
    expect(result.path?.relations[0]).toEqual({
      type: "CONTAINS_SUBSTANCE",
      from: "product:p1",
      to: "substance:s1",
      fromLabel: "DOLIPRANE",
      toLabel: "PARACETAMOL",
      direction: "forward",
    });
  });

  it("rejects a path whose relation does not join its nodes", async () => {
    capture(() =>
      jsonResponse({
        ...successPayload(),
        path: {
          nodes: [
            { id: "product:p1", label: "DOLIPRANE", kind: "MedicinalProduct" },
            { id: "substance:s1", label: "PARACETAMOL", kind: "Substance" },
          ],
          relations: [
            {
              type: "CONTAINS_SUBSTANCE",
              from: "product:p1",
              to: "substance:invented",
              fromLabel: "DOLIPRANE",
              toLabel: "PARACETAMOL",
              direction: "forward",
            },
          ],
          depth: 1,
          maxDepth: 4,
          schemaVersion: "kg-v1",
          depthPolicy: "kg-v1:forward+explicit-reverse:max-4",
        },
      }),
    );

    await expect(
      reasonWithVerifiedGraphEvidence("user_test_0001", { question: QUESTION }),
    ).rejects.toThrow("does not join its nodes");
  });
});
