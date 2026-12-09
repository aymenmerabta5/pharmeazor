import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { createHmac } from "node:crypto";

import {
  deterministicReasoningFallback,
  validateEvidenceBundle,
  type ReasoningEvidenceBundle,
  type ReasoningResult,
} from "@repo/modules/retrieval";

import { handleReasoningAnswer } from "../src/reasoning/http";

const TEST_SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TEST_ORIGIN = "http://127.0.0.1:3000";
const FIXED_TIME = 1_700_000_000_000;
const QUESTION = "Which substance does DOLIPRANE contain?";
const FIXED_BODY = JSON.stringify({
  principal: { id: "user_test_0001" },
  request: { question: QUESTION },
});

const originalSecret = process.env.EVE_INTERNAL_AUTH_SECRET;

function sign(body: string, timestamp: string, secret = TEST_SECRET): string {
  const key = createHmac("sha256", secret).update("pharmeazor.eve-internal-envelope.v1").digest();
  return createHmac("sha256", key)
    .update(`${timestamp}\nPOST\n/api/reasoning/answer\n`)
    .update(body)
    .digest("base64url");
}

function request(
  options: {
    body?: string;
    signature?: string;
    timestamp?: string;
    secret?: string;
    method?: string;
  } = {},
): Request {
  const body = options.body ?? FIXED_BODY;
  const timestamp = options.timestamp ?? String(FIXED_TIME);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-ghostinit-eve-timestamp": timestamp,
    "x-ghostinit-eve-signature":
      options.signature ?? sign(body, timestamp, options.secret ?? TEST_SECRET),
  };
  return new Request(`${TEST_ORIGIN}/api/reasoning/answer`, {
    method: options.method ?? "POST",
    headers,
    ...(options.method === "GET" ? {} : { body }),
  });
}

function emptyResult(): ReasoningResult {
  const bundle: ReasoningEvidenceBundle = {
    bundleId: "bundle:http-test",
    question: QUESTION,
    verdict: "insufficient_evidence",
    schemaVersion: "kg-v1",
    buildId: null,
    artifactSha256: null,
    facts: [],
    textEvidence: [],
    claims: [],
    allowedSourceUrls: [],
    limitations: ["No evidence in the HTTP test."],
    truncated: false,
  };
  return deterministicReasoningFallback({
    bundle: validateEvidenceBundle(bundle),
    reason: "no_verified_evidence",
  });
}

beforeEach(() => {
  process.env.EVE_INTERNAL_AUTH_SECRET = TEST_SECRET;
  setSystemTime(FIXED_TIME);
});

afterEach(() => {
  setSystemTime();
  if (originalSecret === undefined) delete process.env.EVE_INTERNAL_AUTH_SECRET;
  else process.env.EVE_INTERNAL_AUTH_SECRET = originalSecret;
});

describe("POST /api/reasoning/answer", () => {
  it("returns a validated non-streaming payload for a signed request", async () => {
    let calls = 0;
    const response = await handleReasoningAnswer(request(), {
      createService: () => ({
        async answer() {
          calls += 1;
          return emptyResult();
        },
      }),
    });
    const body = (await response.json()) as {
      ok: boolean;
      validated: boolean;
      source: string;
      answer: string;
    };

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(calls).toBe(1);
    expect(body.ok).toBe(true);
    expect(body.validated).toBe(true);
    expect(body.source).toBe("fallback");
    expect(body.answer).toContain("No evidence passed lifecycle and snapshot validation");
  });

  it("rejects a body that changed after signing", async () => {
    const tampered = JSON.stringify({
      principal: { id: "user_test_0001" },
      request: { question: "overdose" },
    });
    const response = await handleReasoningAnswer(
      request({ body: tampered, signature: sign(FIXED_BODY, String(FIXED_TIME)) }),
      { createService: () => ({ answer: async () => emptyResult() }) },
    );

    expect(response.status).toBe(401);
  });

  it("rejects an invalid question without constructing a service", async () => {
    const body = JSON.stringify({
      principal: { id: "user_test_0001" },
      request: { question: "" },
    });
    const response = await handleReasoningAnswer(
      request({ body, signature: sign(body, String(FIXED_TIME)) }),
      {
        createService: () => {
          throw new Error("service should not be constructed");
        },
      },
    );

    expect(response.status).toBe(400);
  });

  it("rejects a GET request", async () => {
    const response = await handleReasoningAnswer(request({ method: "GET" }), {
      createService: () => ({ answer: async () => emptyResult() }),
    });

    expect(response.status).toBe(405);
  });
});
