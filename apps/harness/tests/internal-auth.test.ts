import { describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";

import { signInternalRequest } from "../agent/lib/internal-auth.ts";

/**
 * The harness half of the internal envelope.
 *
 * `packages/api/tests/retrieval-http.test.ts` verifies the receiving half with
 * the same construction, so a change to the key derivation, the field order, or
 * the path normalization fails on both sides.
 */

const SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TIMESTAMP = "1700000000000";
const BODY = '{"principal":{"id":"user_test_0001"},"request":{"query":"q"}}';
const PATH = "/api/retrieval/search";

function signature(method = "POST", path = PATH, body = BODY, secret = SECRET): string {
  return signInternalRequest(secret, TIMESTAMP, method, path, body);
}

describe("internal envelope signature", () => {
  it("binds the HTTP method", () => {
    expect(signature("POST")).not.toBe(signature("PUT"));
  });

  it("binds the request path", () => {
    expect(signature("POST", PATH)).not.toBe(signature("POST", "/api/reasoning/answer"));
  });

  it("binds the body and the secret", () => {
    expect(signature("POST", PATH, BODY)).not.toBe(signature("POST", PATH, "{}"));
    expect(signature("POST", PATH, BODY)).not.toBe(
      signature("POST", PATH, BODY, "another-secret-that-is-long-enough-000000"),
    );
  });

  it("normalizes the method case and drops a query string", () => {
    const base = signature("POST", PATH);
    expect(signature("post", PATH)).toBe(base);
    expect(signature("POST", `${PATH}?query=ignored`)).toBe(base);
    expect(signature("POST", PATH.slice(1))).toBe(base);
  });

  it("does not sign with the raw configured secret", () => {
    const raw = createHmac("sha256", SECRET)
      .update(`${TIMESTAMP}\nPOST\n${PATH}\n`)
      .update(BODY)
      .digest("base64url");
    expect(signature()).not.toBe(raw);
  });
});
