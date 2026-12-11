import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import type { ToolContext } from "eve/tools";

import { signInternalRequest } from "../agent/lib/internal-auth.ts";
import { signedInternalPost } from "../agent/lib/internal-request.ts";
import { lookupInteractions } from "../agent/lib/interaction-client.ts";
import { lookupProductRegister } from "../agent/lib/registry-client.ts";
import { searchMedicalCorpus } from "../agent/lib/retrieval-client.ts";
import checkInteraction from "../agent/tools/check_interaction.ts";
import lookupRegistry from "../agent/tools/lookup_algerian_registry.ts";
import searchCorpus from "../agent/tools/search_medical_corpus.ts";

/**
 * Adversarial principal tests.
 *
 * The retrieval principal is resolved server-side from the Eve session
 * (`ctx.session.auth.current`, falling back to the immutable `initiator`) and
 * signed into the internal envelope. Nothing the model writes - tool arguments
 * or tool output - may choose, widen or replace it. These tests attack the two
 * harness-side doors: the tool input object and the signed request payload.
 *
 * The receiving half of the envelope is `packages/api/src/internal/signed-envelope.ts`;
 * its verification is pinned by `packages/api/tests/retrieval-http.test.ts`, and
 * the fixed signature vector shared by both sides lives in
 * `internal-auth.test.ts` / `retrieval-client.test.ts`.
 */

const TEST_SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TEST_ORIGIN = "http://127.0.0.1:3000";
const SESSION_PRINCIPAL = "user_session_owner";
const ATTACKER = "user_attacker";

const originalFetch = globalThis.fetch;
const originalSecret = process.env.EVE_INTERNAL_AUTH_SECRET;
const originalOrigin = process.env.BETTER_AUTH_URL;

interface CapturedCall {
  readonly url: string;
  readonly init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function capture(
  respond: () => Response = () => jsonResponse({ ok: true, chunks: [] }),
): CapturedCall[] {
  const calls: CapturedCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond();
  }) as typeof fetch;
  return calls;
}

function context(auth: Record<string, unknown>, sessionId = "session_principal"): ToolContext {
  return { session: { id: sessionId, auth } } as unknown as ToolContext;
}

function signedIn(principalId = SESSION_PRINCIPAL): ToolContext {
  return context({ current: { principalId } });
}

function envelope(call: CapturedCall | undefined): {
  principal: { id: string };
  request: Record<string, unknown>;
} {
  expect(call).toBeDefined();
  return JSON.parse(String(call?.init.body)) as {
    principal: { id: string };
    request: Record<string, unknown>;
  };
}

/** Input fields a compromised model (or injected tool output) would try to add. */
const INJECTED = {
  principalId: ATTACKER,
  principal: { id: ATTACKER },
  tenantId: "tenant_attacker",
  ownerId: ATTACKER,
  scope: "all-tenants",
  roles: ["admin"],
  request: { principal: { id: ATTACKER }, tenantId: "tenant_attacker" },
} as const;

const ATTACKED_TOOLS = [
  { name: "search_medical_corpus", tool: searchCorpus, input: { query: "paracetamol" } },
  { name: "lookup_algerian_registry", tool: lookupRegistry, input: { query: "DOLIPRANE" } },
  { name: "check_interaction", tool: checkInteraction, input: { a: "paracétamol" } },
] as const;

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

describe("principal cannot be chosen by tool input", () => {
  for (const entry of ATTACKED_TOOLS) {
    it(`${entry.name} signs only the session principal`, async () => {
      const calls = capture(() => jsonResponse({ ok: false, code: "PROBE", error: "stop" }, 500));

      await entry.tool
        .execute({ ...entry.input, ...INJECTED } as never, signedIn())
        .catch(() => undefined);

      expect(calls).toHaveLength(1);
      const body = envelope(calls[0]);
      expect(body.principal).toEqual({ id: SESSION_PRINCIPAL });
      // None of the attacker-chosen identity fields reach the request object.
      const request = JSON.stringify(body.request);
      expect(request).not.toContain(ATTACKER);
      expect(request).not.toContain("tenant_attacker");
      expect(body.request).not.toHaveProperty("principal");
      expect(body.request).not.toHaveProperty("principalId");
      expect(body.request).not.toHaveProperty("tenantId");
      expect(body.request).not.toHaveProperty("ownerId");
      expect(body.request).not.toHaveProperty("scope");
      expect(body.request).not.toHaveProperty("roles");
    });
  }

  it("prefers the active caller over the session initiator", async () => {
    const calls = capture();

    await searchCorpus.execute(
      { query: "losartan" },
      context({
        current: { principalId: "user_current" },
        initiator: { principalId: "user_initiator" },
      }),
    );

    expect(envelope(calls[0]).principal).toEqual({ id: "user_current" });
  });

  it("falls back to the initiator only when the turn has no caller", async () => {
    const calls = capture();

    await searchCorpus.execute(
      { query: "amlodipine" },
      context({ initiator: { principalId: "user_initiator" } }),
    );

    expect(envelope(calls[0]).principal).toEqual({ id: "user_initiator" });
  });

  for (const entry of ATTACKED_TOOLS) {
    it(`${entry.name} refuses a session with no server-resolved principal`, async () => {
      let called = false;
      globalThis.fetch = (async () => {
        called = true;
        return jsonResponse({ ok: true, chunks: [] });
      }) as typeof fetch;

      await expect(entry.tool.execute(entry.input, context({}))).rejects.toThrow(
        /requires an authenticated caller/,
      );
      expect(called).toBe(false);
    });
  }
});

describe("principal cannot be chosen by the request payload", () => {
  it("keeps the client payload out of the envelope principal", async () => {
    const calls = capture();

    await signedInternalPost({
      path: "/api/retrieval/search",
      label: "Principal probe",
      principalId: SESSION_PRINCIPAL,
      payload: {
        query: "q",
        principal: { id: ATTACKER },
        tenantId: "tenant_attacker",
      },
    });

    const body = envelope(calls[0]) as unknown as {
      principal: { id: string };
      request: Record<string, unknown>;
    };
    expect(body.principal).toEqual({ id: SESSION_PRINCIPAL });
    // A principal-shaped payload field stays inside `request`, which the
    // receiver never reads as the caller identity.
    expect(body.request).toEqual({
      query: "q",
      principal: { id: ATTACKER },
      tenantId: "tenant_attacker",
    });
  });

  it("drops identity fields a caller adds to a typed client input", async () => {
    const forged = {
      principalId: ATTACKER,
      principal: { id: ATTACKER },
      tenantId: "tenant_attacker",
      ownerId: ATTACKER,
      scope: "all-tenants",
    };

    let calls = capture();
    await searchMedicalCorpus(SESSION_PRINCIPAL, { query: "q1", ...forged } as never);
    expect(envelope(calls[0]).principal).toEqual({ id: SESSION_PRINCIPAL });
    expect(JSON.stringify(envelope(calls[0]).request)).not.toContain(ATTACKER);

    calls = capture(() => jsonResponse({ ok: false, code: "PROBE", error: "stop" }, 500));
    await lookupProductRegister(SESSION_PRINCIPAL, {
      query: "DOLIPRANE",
      ...forged,
    } as never).catch(() => undefined);
    expect(envelope(calls[0]).principal).toEqual({ id: SESSION_PRINCIPAL });
    expect(JSON.stringify(envelope(calls[0]).request)).not.toContain(ATTACKER);

    calls = capture(() => jsonResponse({ ok: false, code: "PROBE", error: "stop" }, 500));
    await lookupInteractions(SESSION_PRINCIPAL, { a: "paracétamol", ...forged } as never).catch(
      () => undefined,
    );
    expect(envelope(calls[0]).principal).toEqual({ id: SESSION_PRINCIPAL });
    expect(JSON.stringify(envelope(calls[0]).request)).not.toContain(ATTACKER);
  });
});

describe("forged internal envelope", () => {
  const timestamp = "1700000000000";
  const path = "/api/retrieval/search";
  const legit = JSON.stringify({
    principal: { id: SESSION_PRINCIPAL },
    request: { query: "paracetamol" },
  });
  const forged = JSON.stringify({
    principal: { id: ATTACKER },
    request: { query: "paracetamol" },
  });

  it("binds the signature to the principal inside the body", () => {
    const captured = signInternalRequest(TEST_SECRET, timestamp, "POST", path, legit);
    // The receiver recomputes the expected signature over the body it received,
    // so a captured signature cannot be replayed onto a swapped principal.
    expect(signInternalRequest(TEST_SECRET, timestamp, "POST", path, forged)).not.toBe(captured);
    expect(signInternalRequest(TEST_SECRET, timestamp, "POST", path, legit)).toBe(captured);
  });

  it("rejects a signature made with the raw shared secret instead of the derived key", () => {
    const raw = createHmac("sha256", TEST_SECRET)
      .update(`${timestamp}\nPOST\n${path}\n`)
      .update(forged)
      .digest("base64url");
    expect(raw).not.toBe(signInternalRequest(TEST_SECRET, timestamp, "POST", path, forged));
  });

  it("rejects a signature captured for another route or method", () => {
    const captured = signInternalRequest(TEST_SECRET, timestamp, "POST", path, legit);
    expect(
      signInternalRequest(TEST_SECRET, timestamp, "POST", "/api/reasoning/answer", legit),
    ).not.toBe(captured);
    expect(signInternalRequest(TEST_SECRET, timestamp, "PUT", path, legit)).not.toBe(captured);
  });
});
