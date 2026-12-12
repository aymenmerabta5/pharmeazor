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
  request: { query?: string; kind?: string; nameIndex?: boolean },
  products: ReadonlyArray<Record<string, unknown>>,
  options: { total?: number; truncated?: boolean } = {},
) {
  return {
    ok: true,
    wireVersion: 1,
    query: request.query ?? "",
    kind: request.kind ?? (request.nameIndex === true ? "name_index" : "auto"),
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
 * matches nothing here exactly as it would in production. The bounded name
 * index (`nameIndex: true`) is returned whole, as the adapter lists it; a
 * page `offset` slices the filtered rows the way the adapter's OFFSET does.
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
    let products: ReadonlyArray<Record<string, unknown>>;
    let total = options.total;
    let truncated = options.truncated;
    if (body.request.nameIndex === true) {
      products = returned;
      total ??= returned.length;
      truncated ??= false;
    } else {
      const filtered = returned.filter((entry) => matchesRegistryQuery(entry, body.request));
      const offset = typeof body.request.offset === "number" ? body.request.offset : 0;
      const limit = typeof body.request.limit === "number" ? body.request.limit : 25;
      products = filtered.slice(offset, offset + limit);
      total ??= filtered.length;
      truncated ??= offset + products.length < total;
    }
    return new Response(
      JSON.stringify(registryResponse(body.request, products, { total, truncated })),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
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
    // One name-index fetch, then one full-row load per candidate.
    expect(captured.bodies[0]?.request.nameIndex).toBe(true);
    expect(captured.bodies).toHaveLength(3);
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

    // Resolution runs over the full name index; no substring lookup carries
    // the dosage or the form, which only the resolver sees.
    expect(captured.bodies[0]?.request.nameIndex).toBe(true);
    expect(
      captured.bodies.every((body) => !String(body.request.query ?? "").includes("500MG")),
    ).toBe(true);
    expect(output.registerQuery).toBe("DOLIPRANE");
    expect(output.resolutionQuery).toContain("500MG");
    expect(output.resolved).toBe(true);
    expect(output.target?.registrationNumber).toBe("REG-1");
    expect(output.equivalence?.members.map((entry) => entry.registrationNumber).sort()).toEqual([
      "REG-1",
      "REG-2",
    ]);
    expect(output.equivalence?.registered).toEqual(["REG-1", "REG-2"]);
    expect(output.provenance.lookups.map((lookup) => lookup.kind)).toEqual([
      "name_index",
      "registration",
      "substance",
    ]);
  });

  it("strips an embedded strength from the register lookup but keeps it for selection", async () => {
    const captured = captureRegistry(() => [
      product({ registrationNumber: "REG-1", dosage: "500MG", form: "COMPRIME" }),
    ]);

    const output = await tool.execute({ medicine: "DOLIPRANE 500MG" }, SIGNED_IN);

    expect(captured.bodies[0]?.request.nameIndex).toBe(true);
    expect(output.registerQuery).toBe("DOLIPRANE");
    expect(output.resolutionQuery).toBe("DOLIPRANE 500MG");
    expect(output.target?.registrationNumber).toBe("REG-1");
  });

  it("strips edge punctuation from the register query", async () => {
    const captured = captureRegistry(() => [product({ registrationNumber: "REG-1" })]);

    const output = await tool.execute({ medicine: "DOLIPRANE, 500 mg" }, SIGNED_IN);

    expect(captured.bodies[0]?.request.nameIndex).toBe(true);
    expect(output.registerQuery).toBe("DOLIPRANE");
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

  it("surfaces an internal typo as ambiguous instead of not_found (CAMOXYL)", async () => {
    // CAMOXYL is one edit from both AMOXYL (extra C) and CLAMOXYL (missing L):
    // a substring pre-filter found neither; the full index resolves both.
    captureRegistry(() => [
      product({
        registrationNumber: "REG-AMX",
        brand: "AMOXYL",
        dci: "AMOXICILLINE",
        dciCode: "J01CA04",
      }),
      product({
        registrationNumber: "REG-CLX",
        brand: "CLAMOXYL",
        dci: "AMOXICILLINE + ACIDE CLAVULANIQUE",
        dciCode: "J01CR02",
      }),
    ]);

    const output = await tool.execute({ medicine: "CAMOXYL" }, SIGNED_IN);

    expect(output.resolved).toBe(false);
    expect(output.verdict).toBe("ambiguous");
    expect(output.candidates?.map((entry) => entry.registrationNumber).sort()).toEqual([
      "REG-AMX",
      "REG-CLX",
    ]);
    expect(output.guidance).toContain("ambiguous");
  });

  it("surfaces an internal typo as ambiguous instead of not_found (DOLIZRANE)", async () => {
    // DOLIZRANE is one edit from both DOLIPRANE (Z for P) and DOLIZANE (extra R).
    captureRegistry(() => [
      product({ registrationNumber: "REG-DOL", brand: "DOLIPRANE", dciCode: "N02BE01" }),
      product({
        registrationNumber: "REG-DOZ",
        brand: "DOLIZANE",
        dci: "PARACETAMOL",
        dciCode: "N02BE01",
      }),
    ]);

    const output = await tool.execute({ medicine: "DOLIZRANE" }, SIGNED_IN);

    expect(output.resolved).toBe(false);
    expect(output.verdict).toBe("ambiguous");
    expect(output.candidates?.map((entry) => entry.registrationNumber).sort()).toEqual([
      "REG-DOL",
      "REG-DOZ",
    ]);
  });

  it("resolves AMOXYL and exposes nearMatches on the resolved branch", async () => {
    captureRegistry(() => [
      product({
        registrationNumber: "REG-AMX",
        brand: "AMOXYL",
        dci: "AMOXICILLINE",
        dciCode: "J01CA04",
      }),
      product({
        registrationNumber: "REG-CLX",
        brand: "CLAMOXYL",
        dci: "AMOXICILLINE + ACIDE CLAVULANIQUE",
        dciCode: "J01CR02",
      }),
    ]);

    const output = await tool.execute({ medicine: "AMOXYL" }, SIGNED_IN);

    expect(output.resolved).toBe(true);
    expect(output.target?.brand).toBe("AMOXYL");
    expect(Array.isArray(output.nearMatches)).toBe(true);
  });

  it("hedges a fuzzy resolution when a rival sits one edit further away", async () => {
    // XMOXYL is one edit from AMOXYL and two from LAMOXYL: resolved, but the
    // near rival must be visible and the guidance must hedge.
    captureRegistry(() => [
      product({
        registrationNumber: "REG-AMX",
        brand: "AMOXYL",
        dci: "AMOXICILLINE",
        dciCode: "J01CA04",
      }),
      product({
        registrationNumber: "REG-LMX",
        brand: "LAMOXYL",
        dci: "AMOXICILLINE",
        dciCode: "J01CA04",
      }),
    ]);

    const output = await tool.execute({ medicine: "XMOXYL" }, SIGNED_IN);

    expect(output.resolved).toBe(true);
    expect(output.target?.brand).toBe("AMOXYL");
    expect(output.nearMatches).toContainEqual(
      expect.objectContaining({ label: "LAMOXYL", editDistance: 2 }),
    );
    expect(output.guidance).toContain("similarly spelled rival is close");
  });

  it("resolves an ATC code to class guidance, not fabricated equivalents", async () => {
    const captured = captureRegistry(() => [
      product({ registrationNumber: "REG-1", brand: "DOLIPRANE", dciCode: "N02BE01" }),
      product({
        registrationNumber: "REG-2",
        brand: "PARADOL",
        dciCode: "N02BE01",
        medicineIds: ["MED002"],
      }),
      product({
        registrationNumber: "REG-3",
        brand: "AMOXYL",
        dci: "AMOXICILLINE",
        dciCode: "J01CA04",
      }),
    ]);

    const output = await tool.execute({ medicine: "N02BE01" }, SIGNED_IN);

    expect(output.resolved).toBe(true);
    expect(output.verdict).toBe("resolved");
    expect(output.matchedClass?.atcCode).toBe("N02BE01");
    expect(output.registerRowsWithAtcCode).toBe(2);
    expect(output.equivalence).toBeNull();
    expect(output.equivalenceUnavailableReason).toBe("atc_class_query");
    expect(output.guidance).toContain("ATC code");
    // Class guidance only: no substance/equivalence lookup was performed.
    expect(captured.bodies).toHaveLength(1);
  });

  it("pages the by-substance lookup past one 25-row page", async () => {
    const rows = [
      product({ registrationNumber: "REG-T", brand: "DOLIPRANE" }),
      ...Array.from({ length: 59 }, (_, index) =>
        product({
          registrationNumber: `REG-${String(index).padStart(3, "0")}`,
          brand: `PARADOL ${index}`,
          medicineIds: [`MED${index}`],
        }),
      ),
    ];
    const captured = captureRegistry(() => rows);

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.resolved).toBe(true);
    expect(output.equivalence?.members).toHaveLength(60);
    expect(output.truncated).toBe(false);
    const substanceBodies = captured.bodies.filter((body) => body.request.kind === "substance");
    expect(substanceBodies.map((body) => body.request.offset ?? 0)).toEqual([0, 25, 50]);
  });

  it("caps the by-substance read and flags truncation honestly past the cap", async () => {
    const rows = [
      product({ registrationNumber: "REG-T", brand: "DOLIPRANE" }),
      ...Array.from({ length: 209 }, (_, index) =>
        product({
          registrationNumber: `REG-${String(index).padStart(3, "0")}`,
          brand: `PARADOL ${index}`,
          medicineIds: [`MED${index}`],
        }),
      ),
    ];
    const captured = captureRegistry(() => rows);

    const output = await tool.execute({ medicine: "DOLIPRANE" }, SIGNED_IN);

    expect(output.resolved).toBe(true);
    expect(output.equivalence?.members).toHaveLength(200);
    expect(output.truncated).toBe(true);
    expect(output.registerPageTruncated).toBe(true);
    const substanceBodies = captured.bodies.filter((body) => body.request.kind === "substance");
    expect(substanceBodies.map((body) => body.request.offset ?? 0)).toEqual([
      0, 25, 50, 75, 100, 125, 150, 175,
    ]);
    expect(output.guidance).toContain("may be incomplete");
  });
});
