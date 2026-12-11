import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ToolContext } from "eve/tools";

import tool from "../agent/tools/find_equivalent_products.ts";

/**
 * Production wrapper of `findEquivalentProducts` over register rows.
 *
 * These tests fake the register route: the tool must resolve one product or
 * surface the ambiguity, group only substance + dosage + form, and keep a
 * withdrawn equivalent visible with its status instead of hiding it.
 */

const TEST_SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TEST_ORIGIN = "http://127.0.0.1:3000";

const originalFetch = globalThis.fetch;
const originalSecret = process.env.EVE_INTERNAL_AUTH_SECRET;
const originalOrigin = process.env.BETTER_AUTH_URL;

function context(auth: Record<string, unknown>): ToolContext {
  return { session: { id: "session_test", auth } } as unknown as ToolContext;
}

const SIGNED_IN = context({ current: { principalId: "user_test_0001" } });

function product(overrides: Record<string, unknown> = {}) {
  return {
    registrationNumber: "352/01 A 003/06/22",
    brand: "DOLIPRANE",
    dci: "PARACETAMOL",
    dciCode: "N02BE01",
    form: "COMPRIME PELLICULE",
    dosage: "500MG",
    pack: "20 comprimés",
    schedule: "LISTE I",
    holder: "SAIDAL",
    holderCountry: "DZ",
    productType: "GE",
    registrationStatus: "registered",
    withdrawalDate: null,
    withdrawalReason: null,
    shelfLife: "36 mois",
    isCombination: false,
    inScope: true,
    medicineIds: ["MED001"],
    ...overrides,
  };
}

function registryResponse(
  request: { query: string; kind?: string },
  products: ReadonlyArray<Record<string, unknown>>,
  options: { total?: number; truncated?: boolean } = {},
) {
  return {
    ok: true,
    wireVersion: 1,
    query: request.query,
    kind: request.kind ?? "auto",
    products,
    total: options.total ?? products.length,
    truncated: options.truncated ?? false,
    includeWithdrawn: true,
    disclaimer:
      "Register facts only: registration status, dispensing schedule, holder, pack and withdrawal.",
  };
}

interface Captured {
  readonly bodies: Array<{ principal: { id: string }; request: Record<string, unknown> }>;
}

/**
 * The production adapter folds the query and applies it as ONE substring to
 * `brand_norm` or `dci_norm` (packages/api/src/adapters/retrieval/registry.ts).
 * The fake applies the same rule, so a query carrying a dosage or a form
 * matches nothing here exactly as it would in production.
 */
function foldRegistry(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toUpperCase()
    .replace(/\s+/gu, " ")
    .trim();
}

function matchesRegistryQuery(
  entry: Record<string, unknown>,
  request: Record<string, unknown>,
): boolean {
  const query = foldRegistry(String(request.query ?? ""));
  const brand = foldRegistry(String(entry.brand ?? ""));
  const dci = foldRegistry(String(entry.dci ?? ""));
  const registration = foldRegistry(String(entry.registrationNumber ?? "")).replace(/\s+/gu, "");
  switch (request.kind) {
    case "brand":
      return brand.includes(query);
    case "substance":
      return dci.includes(query);
    case "registration":
      return registration.startsWith(query.replace(/\s+/gu, ""));
    default:
      return brand.includes(query) || dci.includes(query);
  }
}

function captureRegistry(
  handler: (
    request: Record<string, unknown>,
  ) =>
    | ReadonlyArray<Record<string, unknown>>
    | { products: ReadonlyArray<Record<string, unknown>>; truncated?: boolean; total?: number },
): Captured {
  const captured: Captured = { bodies: [] };
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Captured["bodies"][number];
    captured.bodies.push(body);
    const answer = handler(body.request);
    const returned = Array.isArray(answer) ? answer : answer.products;
    const options = Array.isArray(answer) ? {} : answer;
    const products = returned.filter((entry) => matchesRegistryQuery(entry, body.request));
    return new Response(JSON.stringify(registryResponse(body.request, products, options)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return captured;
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

describe("find_equivalent_products tool", () => {
  it("is a bounded register tool that never claims therapeutic equivalence", () => {
    expect(tool.description).toContain("NOT therapeutic equivalence");
    expect(tool.description).toContain("never pick one silently");
    expect(tool.description).toContain("withdrawn");
    expect(typeof tool.execute).toBe("function");
  });

  it("refuses to look up without an authenticated principal", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;

    await expect(tool.execute({ medicine: "DOLIPRANE" }, context({}))).rejects.toThrow(
      /requires an authenticated caller/,
    );
    expect(called).toBe(false);
  });

  it("surfaces every candidate of an ambiguous brand instead of choosing one", async () => {
    const captured = captureRegistry(() => [
      product({ registrationNumber: "REG-1", dosage: "100MG", form: "COMPRIME" }),
      product({ registrationNumber: "REG-2", dosage: "100MG", form: "SUPPOSITOIRE" }),
    ]);

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.resolved).toBe(false);
    expect(output.verdict).toBe("ambiguous");
    expect(output.candidates?.map((entry) => entry.registrationNumber).sort()).toEqual([
      "REG-1",
      "REG-2",
    ]);
    expect(captured.bodies).toHaveLength(1);
    expect(output.guidance).toContain("ambiguous");
  });

  it("looks the register up by bare name and lets the resolver select dosage + form", async () => {
    const captured = captureRegistry((request) => {
      if (request.kind === "substance") {
        return [
          product({ registrationNumber: "REG-1", brand: "DOLIPRANE", dosage: "500MG" }),
          product({
            registrationNumber: "REG-2",
            brand: "PARADOL",
            dosage: "500MG",
            medicineIds: ["MED002"],
          }),
          product({ registrationNumber: "REG-3", brand: "DOLIPRANE", dosage: "100MG" }),
        ];
      }
      return [
        product({ registrationNumber: "REG-1", dosage: "500MG", form: "COMPRIME PELLICULE" }),
        product({ registrationNumber: "REG-9", dosage: "100MG", form: "COMPRIME PELLICULE" }),
      ];
    });

    const output = await tool.execute(
      { medicine: "DOLIPRANE", dosage: "500MG", form: "comprimé" },
      SIGNED_IN,
    );

    // The register route matches ONE substring against the brand/DCI, so the
    // lookup must not carry the dosage or the form.
    expect(captured.bodies[0]?.request.query).toBe("DOLIPRANE");
    expect(output.registerQuery).toBe("DOLIPRANE");
    expect(output.resolutionQuery).toContain("500MG");
    expect(output.resolved).toBe(true);
    expect(output.target?.registrationNumber).toBe("REG-1");
    expect(output.equivalence?.members.map((entry) => entry.registrationNumber).sort()).toEqual([
      "REG-1",
      "REG-2",
    ]);
    expect(output.equivalence?.registered).toEqual(["REG-1", "REG-2"]);
    expect(output.provenance.lookups.map((lookup) => lookup.kind)).toEqual(["auto", "substance"]);
  });

  it("strips an embedded strength from the register lookup but keeps it for selection", async () => {
    const captured = captureRegistry(() => [
      product({ registrationNumber: "REG-1", dosage: "500MG", form: "COMPRIME" }),
    ]);

    const output = await tool.execute({ medicine: "DOLIPRANE 500MG" }, SIGNED_IN);

    expect(captured.bodies[0]?.request.query).toBe("DOLIPRANE");
    expect(output.resolutionQuery).toBe("DOLIPRANE 500MG");
    expect(output.target?.registrationNumber).toBe("REG-1");
  });

  it("strips edge punctuation from the register query", async () => {
    const captured = captureRegistry(() => [product({ registrationNumber: "REG-1" })]);

    const output = await tool.execute({ medicine: "DOLIPRANE, 500 mg" }, SIGNED_IN);

    expect(captured.bodies[0]?.request.query).toBe("DOLIPRANE");
    expect(output.resolutionQuery).toBe("DOLIPRANE, 500 mg");
    expect(output.resolved).toBe(true);
    expect(output.target?.registrationNumber).toBe("REG-1");
  });

  it("keeps a withdrawn equivalent visible with its status", async () => {
    captureRegistry((request) =>
      request.kind === "substance"
        ? [
            product({ registrationNumber: "REG-1" }),
            product({
              registrationNumber: "REG-2",
              brand: "PARADOL",
              registrationStatus: "withdrawn",
              withdrawalDate: "2024-05-01",
              withdrawalReason: "Falsification",
            }),
            product({
              registrationNumber: "REG-3",
              brand: "PARADOL",
              registrationStatus: "unknown",
            }),
          ]
        : [product({ registrationNumber: "REG-1" })],
    );

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.equivalence?.members.map((entry) => entry.registrationNumber)).toContain("REG-2");
    expect(output.equivalence?.notRegistered).toEqual([
      expect.objectContaining({
        registrationNumber: "REG-2",
        registrationStatus: "withdrawn",
        withdrawalReason: "Falsification",
      }),
    ]);
    expect(output.equivalence?.statusUnknown).toEqual([
      { registrationNumber: "REG-3", registrationStatus: "unknown" },
    ]);
    expect(output.equivalence?.registered).toEqual(["REG-1"]);
  });

  it("reports resolver-level truncation separately from register-page truncation", async () => {
    captureRegistry(() =>
      Array.from({ length: 12 }, (_, index) =>
        product({ registrationNumber: `REG-${index}`, dosage: "500MG", form: "COMPRIME" }),
      ),
    );

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.resolved).toBe(false);
    expect(output.verdict).toBe("ambiguous");
    expect(output.resolverTruncated).toBe(true);
    expect(output.registerPageTruncated).toBe(false);
    expect(output.truncated).toBe(true);
  });

  it("says why equivalence is unavailable instead of implying there are none", async () => {
    captureRegistry(() => [product({ registrationNumber: "REG-1", dci: null })]);

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.resolved).toBe(true);
    expect(output.equivalence).toBeNull();
    expect(output.equivalenceUnavailableReason).toBe("target_has_no_substance");
    expect(output.guidance).toContain("never that there are no equivalent products");
  });

  it("reports a bounded register page as truncated", async () => {
    captureRegistry(() => ({
      products: [product({ registrationNumber: "REG-1" })],
      truncated: true,
      total: 40,
    }));

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.truncated).toBe(true);
    expect(output.provenance.lookups[0]?.total).toBe(40);
    expect(output.guidance).toContain("truncated");
  });

  it("says the register does not list an unknown name", async () => {
    captureRegistry(() => []);

    const output = await tool.execute({ medicine: "INTROUVABLE" }, SIGNED_IN);

    expect(output.resolved).toBe(false);
    expect(output.verdict).toBe("not_found");
    expect(output.candidates).toEqual([]);
  });
});
