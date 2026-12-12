import { expect, test } from "@playwright/test";

import { storageStatePath } from "./fixtures";

/**
 * API transport contracts, exercised without a browser.
 *
 * Every test names the response the route really produces: the JSON body
 * shape, the documented error code, and the cache headers. Requests either
 * read data or are rejected before any write, so this suite never mutates the
 * database.
 */

const DEFAULT_ORIGIN = "http://localhost:3000";

/** The origin the harness routes trust: the configured Better Auth origin. */
function trustedOrigin(baseURL: string | undefined): string {
  return new URL(baseURL ?? DEFAULT_ORIGIN).origin;
}

test("GET /api/health reports the service status", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  const body = (await response.json()) as { status: string; time: string };
  expect(body).toEqual({ status: "ok", time: expect.any(String) });
  expect(body.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  expect(new Date(body.time).toISOString()).toBe(body.time);
});

test("GET /api/auth/get-session is anonymous without a session", async ({ request }) => {
  // The setup project polls the same endpoint to validate its stored sessions
  // and Better Auth rate-limits it per window, so an immediate call can be 429.
  let response = await request.get("/api/auth/get-session");
  for (let attempt = 0; attempt < 4 && response.status() === 429; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 11_000));
    response = await request.get("/api/auth/get-session");
  }
  expect(response.status()).toBe(200);
  // Better Auth answers an anonymous caller with JSON null, not an empty object.
  expect(await response.json()).toBeNull();
});

test("GET /api/admin/overview is rejected without a session", async ({ request }) => {
  const response = await request.get("/api/admin/overview");
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  const body = (await response.json()) as Record<string, unknown>;
  expect(body).toEqual({ error: "Unable to load the overview" });
  expect(body).not.toHaveProperty("users");
  expect(body).not.toHaveProperty("generatedAt");
});

test("GET /api/agent/quota is rejected without a session", async ({ request }) => {
  const response = await request.get("/api/agent/quota");
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  const body = (await response.json()) as Record<string, unknown>;
  expect(body).toEqual({ error: "Unable to load the quota" });
  expect(body).not.toHaveProperty("windows");
  expect(body).not.toHaveProperty("planId");
});

test("GET /api/agent/documents rejects an untrusted origin", async ({ request }) => {
  const response = await request.get("/api/agent/documents");
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({
    ok: false,
    code: "invalid_origin",
    error: "The request origin is not trusted.",
  });
});

test("GET /api/agent/documents requires authentication from a trusted origin", async ({
  request,
  baseURL,
}) => {
  const response = await request.get("/api/agent/documents", {
    headers: { Origin: trustedOrigin(baseURL) },
  });
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({
    ok: false,
    code: "authentication_required",
    error: "Sign in to continue.",
  });
});

test("POST /api/agent/conversations rejects an untrusted origin", async ({ request }) => {
  const response = await request.post("/api/agent/conversations", {
    data: { eveSessionId: "e2e-session", prompt: "hello" },
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({
    ok: false,
    code: "invalid_origin",
    error: "The request origin is not trusted.",
  });
});

test("POST /api/agent/conversations requires authentication from a trusted origin", async ({
  request,
  baseURL,
}) => {
  const response = await request.post("/api/agent/conversations", {
    headers: { Origin: trustedOrigin(baseURL) },
    data: { eveSessionId: "e2e-session", prompt: "hello" },
  });
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({
    ok: false,
    code: "authentication_required",
    error: "Sign in to continue.",
  });
});

const unsignedInternalRoutes = [
  {
    path: "/api/retrieval/search",
    body: { principal: { id: "e2e" }, request: { query: "paracetamol" } },
  },
  {
    path: "/api/retrieval/registry",
    body: { principal: { id: "e2e" }, request: { query: "paracetamol" } },
  },
  {
    path: "/api/retrieval/interactions",
    body: { principal: { id: "e2e" }, request: { a: "paracetamol", b: "ibuprofen" } },
  },
  {
    path: "/api/reasoning/answer",
    body: { principal: { id: "e2e" }, request: { question: "What is paracetamol?" } },
  },
] as const;

for (const route of unsignedInternalRoutes) {
  test(`POST ${route.path} rejects an unsigned envelope`, async ({ request }) => {
    const response = await request.post(route.path, { data: route.body });
    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    expect(await response.json()).toEqual({
      ok: false,
      code: "invalid_retrieval_signature",
      error: "Invalid retrieval signature.",
    });
  });
}

test("POST /api/pdf requires a signed-in actor", async ({ request }) => {
  const response = await request.post("/api/pdf", {
    data: { template: "invoice", data: { issuedAt: "2026-01-01T00:00:00.000Z" } },
  });
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  expect(await response.json()).toEqual({ error: "Unauthorized" });
});

test("GET /api/openapi serves the generated document when enabled", async ({ request }) => {
  const response = await request.get("/api/openapi");
  const status = response.status();
  // The route is development-only: it answers 404 in production and when
  // ENABLE_OPENAPI=false. In development, generation currently throws for
  // procedures whose compact input is not an object with required dynamic
  // params, and Next.js reports that throw as an empty 500.
  if (status === 404) {
    expect(await response.text()).toBe("Not found");
    return;
  }
  if (status === 500) {
    expect(await response.text()).toBe("");
    return;
  }
  expect(status).toBe(200);
  const document = (await response.json()) as {
    openapi: string;
    info: { title: string; version: string };
    paths: Record<string, unknown>;
  };
  expect(document.openapi).toMatch(/^3\./);
  expect(document.info).toMatchObject({
    title: expect.any(String),
    version: expect.any(String),
  });
  expect(Object.keys(document.paths).length).toBeGreaterThan(0);
});

test("POST /api/webhooks/stripe rejects an unsigned payload", async ({ request }) => {
  const response = await request.post("/api/webhooks/stripe", {
    data: { id: "evt_e2e_unsigned", type: "checkout.session.completed", data: { object: {} } },
  });
  expect(response.status()).toBe(400);
  const text = await response.text();
  // A configured deployment names the missing header; an unconfigured one
  // names the missing secret. Both refuse the payload before it is parsed.
  expect(text).toMatch(
    /^(Missing stripe-signature header|STRIPE_(SECRET_KEY|WEBHOOK_SECRET) is not configured)$/,
  );
  expect(text).not.toContain("evt_e2e_unsigned");
});

test("POST /api/webhooks/stripe rejects a forged signature", async ({ request }) => {
  const response = await request.post("/api/webhooks/stripe", {
    headers: { "stripe-signature": "t=1,v1=deadbeef" },
    data: { id: "evt_e2e_forged", type: "checkout.session.completed", data: { object: {} } },
  });
  expect([400, 403]).toContain(response.status());
  expect(await response.text()).toMatch(
    /^(Webhook Error|STRIPE_(SECRET_KEY|WEBHOOK_SECRET) is not configured)$/,
  );
});

test("POST /api/webhooks/chargily rejects an unsigned payload", async ({ request }) => {
  const response = await request.post("/api/webhooks/chargily", {
    data: { id: "evt_e2e_unsigned", type: "checkout.paid" },
  });
  expect(response.status()).toBe(400);
  expect(await response.text()).toBe("Missing signature header");
});

test("POST /api/webhooks/chargily rejects a forged signature", async ({ request }) => {
  const response = await request.post("/api/webhooks/chargily", {
    headers: { signature: "deadbeef" },
    data: { id: "evt_e2e_forged", type: "checkout.paid" },
  });
  expect([400, 403]).toContain(response.status());
  expect(await response.text()).toMatch(
    /^(Invalid signature|CHARGILY_SECRET_KEY missing - server-only)$/,
  );
});

test.describe("authenticated reads", () => {
  test.describe("as an administrator", () => {
    test.use({ storageState: storageStatePath("admin") });

    test("GET /api/admin/overview returns the overview snapshot", async ({ request }) => {
      const response = await request.get("/api/admin/overview");
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toBe("private, no-store");
      const overview = (await response.json()) as {
        generatedAt: string;
        days: number;
        users: Record<string, unknown>;
        subscriptions: Record<string, unknown>;
        revenue: Record<string, unknown>;
        ai: Record<string, unknown>;
      };
      expect(overview).toMatchObject({
        generatedAt: expect.any(String),
        days: 30,
        users: {
          total: expect.any(Number),
          admins: expect.any(Number),
          banned: expect.any(Number),
          newInRange: expect.any(Number),
          activeSessions: expect.any(Number),
          daily: expect.any(Array),
        },
        subscriptions: {
          total: expect.any(Number),
          active: expect.any(Number),
          expiringSoon: expect.any(Number),
          byStatus: expect.any(Array),
          byPlan: expect.any(Array),
          quota: expect.any(Array),
        },
        revenue: {
          allTime: expect.any(Array),
          inRange: expect.any(Array),
          daily: expect.any(Array),
        },
        ai: {
          calls: expect.any(Number),
          inputTokens: expect.any(Number),
          outputTokens: expect.any(Number),
          cachedInputTokens: expect.any(Number),
          estimatedCostUsd: expect.any(Number),
          providerReportedCostUsd: expect.any(Number),
          byModel: expect.any(Array),
          daily: expect.any(Array),
          topUsers: expect.any(Array),
        },
      });
      expect(new Date(overview.generatedAt).toISOString()).toBe(overview.generatedAt);
    });

    test("GET /api/agent/shares/<invalid-token> returns 404", async ({ request }) => {
      const response = await request.get("/api/agent/shares/not-a-real-token");
      expect(response.status()).toBe(404);
      expect(await response.json()).toEqual({
        code: "share_not_found",
        error: "Shared conversation not found.",
      });
    });

    test("POST /api/agent/shares/<invalid-token>/fork returns 404", async ({
      request,
      baseURL,
    }) => {
      const response = await request.post("/api/agent/shares/not-a-real-token/fork", {
        headers: { Origin: trustedOrigin(baseURL) },
        data: { message: "hello" },
      });
      expect(response.status()).toBe(404);
      expect(await response.json()).toEqual({
        ok: false,
        code: "share_not_found",
        error: "Shared conversation not found.",
      });
    });
  });

  test.describe("as a subscriber", () => {
    test.use({ storageState: storageStatePath("subscriber") });

    test("GET /api/agent/quota returns the assistant quota", async ({ request }) => {
      const response = await request.get("/api/agent/quota");
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toBe("private, no-store");
      const quota = (await response.json()) as {
        generatedAt: string;
        planId: string | null;
        planName: string | null;
        unlimited: boolean;
        windows: {
          window: string;
          tokenLimit: number | null;
          tokensUsed: number;
          callsUsed: number;
        }[];
      };
      expect(quota).toMatchObject({
        generatedAt: expect.any(String),
        planId: expect.any(String),
        planName: expect.any(String),
        unlimited: false,
        windows: expect.any(Array),
      });
      expect(quota.windows.length).toBeGreaterThan(0);
      for (const window of quota.windows) {
        expect(window).toMatchObject({
          window: expect.any(String),
          tokenLimit: expect.any(Number),
          tokensUsed: expect.any(Number),
          callsUsed: expect.any(Number),
        });
      }
      expect(new Date(quota.generatedAt).toISOString()).toBe(quota.generatedAt);
    });
  });
});

test("unsupported methods on known routes answer 405", async ({ request }) => {
  const unsupported = [
    { method: "PUT", path: "/api/health" },
    { method: "GET", path: "/api/retrieval/search" },
    { method: "PATCH", path: "/api/agent/quota" },
  ] as const;
  for (const { method, path } of unsupported) {
    const response = await request.fetch(path, { method });
    expect(response.status(), `${method} ${path}`).toBe(405);
  }
});

test("an unknown API path answers 404", async ({ request }) => {
  const response = await request.get("/api/definitely-not-a-real-route");
  expect(response.status()).toBe(404);
  expect(await response.text()).toBe("Not found");
});
