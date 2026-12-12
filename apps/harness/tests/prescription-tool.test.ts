import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import type { ToolContext } from "eve/tools";

import tool from "../agent/tools/review_prescription.ts";

/**
 * Production wrapper of the prescription review.
 *
 * Both internal routes are faked by path: the register resolves each line and
 * the Thesaurus answers each pair. The tests pin the wiring - one register
 * lookup per distinct name, one interaction lookup per pair, and no lookup at
 * all for an ambiguous line or a rejected text.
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

function interaction(overrides: Record<string, unknown> = {}) {
  return {
    pairKey: "PARACETAMOL|WARFARINE",
    a: "PARACETAMOL",
    b: "WARFARINE",
    severity: "precaution_emploi",
    severityRank: 3,
    severityLabels: ["Précaution d'emploi"],
    riskText: "Risque hémorragique majoré: surveillance rapprochée de l'INR.",
    sourcePages: [29],
    sourceId: "ANSM_THESAURUS",
    sourceUrl: "https://ansm.sante.fr/thesaurus-septembre-2023.pdf",
    edition: "2023-09",
    medicineIds: ["MED001"],
    ...overrides,
  };
}

interface Captured {
  readonly registry: Array<{ principal: { id: string }; request: Record<string, unknown> }>;
  readonly interactions: Array<{ principal: { id: string }; request: Record<string, unknown> }>;
}

function captureBackend(options: {
  readonly products?: (query: string) => ReadonlyArray<Record<string, unknown>>;
  readonly interactions?: (a: string, b: string) => ReadonlyArray<Record<string, unknown>>;
}): Captured {
  const captured: Captured = { registry: [], interactions: [] };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Captured["registry"][number];
    const url = String(input);
    if (url.includes("/api/retrieval/registry")) {
      captured.registry.push(body);
      const query = String(body.request.query);
      const products = options.products?.(query) ?? [];
      return new Response(
        JSON.stringify({
          ok: true,
          wireVersion: 1,
          query,
          kind: body.request.kind ?? "auto",
          products,
          total: products.length,
          truncated: false,
          includeWithdrawn: true,
          disclaimer: "Register facts only.",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/api/retrieval/interactions")) {
      captured.interactions.push(body);
      const a = String(body.request.a);
      const b = String(body.request.b);
      const entries = options.interactions?.(a, b) ?? [];
      return new Response(
        JSON.stringify({
          ok: true,
          wireVersion: 1,
          a,
          b,
          interactions: entries,
          total: entries.length,
          truncated: false,
          disclaimer: "ANSM Thesaurus: a foreign institutional reference.",
          absenceNotice: "Absence of a listed interaction is not evidence of safety.",
          noListedInteraction: entries.length === 0,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`Unexpected request: ${url}`);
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

const PRESCRIPTION = `Patient : F. D., 42 ans
- DOLIPRANE 500 mg, 1 comprimé 3x/jour
- WARFARINE 5 mg, 1 comprimé le soir
`;

describe("review_prescription tool", () => {
  it("is a bounded documentation aid that never prescribes and never calls absence safety", () => {
    expect(tool.description).toContain("NEVER prescribes");
    expect(tool.description).toContain("No listed interaction is NOT safety");
    expect(tool.description).toContain("never pick one silently");
    expect(tool.description).toContain("FICTIONAL");
    expect(tool.description).toContain("configured model provider");
    expect(typeof tool.execute).toBe("function");
  });

  it("refuses to review without an authenticated principal", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;

    await expect(tool.execute({ text: PRESCRIPTION }, context({}))).rejects.toThrow(
      /requires an authenticated caller/,
    );
    expect(called).toBe(false);
  });

  it("resolves each line and checks each pair through the two internal routes", async () => {
    const captured = captureBackend({
      products: (query) => {
        if (query === "DOLIPRANE") return [product()];
        if (query === "WARFARINE") {
          return [
            product({
              registrationNumber: "352/01 A 004/06/22",
              brand: "COUMADINE",
              dci: "WARFARINE",
              dosage: "5MG",
            }),
          ];
        }
        return [];
      },
      interactions: (a, b) =>
        [a, b]
          .map((value) => value.toUpperCase())
          .sort()
          .join("|") === "PARACETAMOL|WARFARINE"
          ? [interaction()]
          : [],
    });

    const output = await tool.execute({ text: PRESCRIPTION }, SIGNED_IN);

    expect(output.ok).toBe(true);
    if (!output.ok) return;
    expect(captured.registry.map((entry) => entry.request.query)).toEqual([
      "DOLIPRANE",
      "WARFARINE",
    ]);
    expect(captured.interactions).toHaveLength(1);
    expect(captured.interactions[0]?.request).toMatchObject({
      a: "PARACETAMOL",
      b: "WARFARINE",
    });
    expect(output.mentions.map((mention) => mention.name)).toEqual([
      "DOLIPRANE 500 mg",
      "WARFARINE 5 mg",
    ]);
    expect(output.alerts).toHaveLength(1);
    expect(output.alerts[0]).toMatchObject({
      severity: "precaution_emploi",
      severityRank: 3,
      passage: "Risque hémorragique majoré: surveillance rapprochée de l'INR.",
      sourcePages: [29],
      sourceId: "ANSM_THESAURUS",
      edition: "2023-09",
    });
    expect(output.checkedPairs).toBe(1);
    expect(output.guidance).toContain("never say the combination is safe");
  });

  it("asks which product is meant instead of checking a guessed name", async () => {
    const captured = captureBackend({
      products: (query) =>
        query === "MIXTE"
          ? [
              product({
                registrationNumber: "REG-1",
                brand: "MIXTE",
                dci: "MIXTE",
                dosage: "100MG",
                form: "COMPRIME",
              }),
              product({
                registrationNumber: "REG-2",
                brand: "MIXTE",
                dci: "MIXTE",
                dosage: "100MG",
                form: "SUPPOSITOIRE",
              }),
            ]
          : [product()],
    });

    const output = await tool.execute({ text: "MIXTE 100 mg\nDOLIPRANE 500 mg\n" }, SIGNED_IN);

    expect(output.ok).toBe(true);
    if (!output.ok) return;
    expect(output.resolutions[0]?.verdict).toBe("ambiguous");
    expect(output.resolutions[0]?.interactionName).toBeNull();
    expect(output.pairs[0]).toMatchObject({
      status: "skipped",
      skipReason: "ambiguous_medicine",
    });
    expect(captured.interactions).toHaveLength(0);
    expect(output.guidance).toContain("ask which product is meant");
  });

  it("keeps an empty interaction answer as an absence, not a clearance", async () => {
    captureBackend({
      products: (query) =>
        query === "WARFARINE"
          ? [product({ brand: "COUMADINE", dci: "WARFARINE", dosage: "5MG" })]
          : [product()],
      interactions: () => [],
    });

    const output = await tool.execute({ text: "DOLIPRANE 500 mg\nWARFARINE 5 mg\n" }, SIGNED_IN);

    expect(output.ok).toBe(true);
    if (!output.ok) return;
    expect(output.alerts).toEqual([]);
    expect(output.pairsWithoutListedInteraction).toBe(1);
    expect(output.absenceNotice).toContain("not evidence that the combination is safe");
  });

  it("rejects out-of-scope text without calling either route", async () => {
    const captured = captureBackend({});

    const output = await tool.execute({ text: "Patient : F. D., 42 ans\n" }, SIGNED_IN);

    expect(output.ok).toBe(false);
    if (output.ok) return;
    expect(output.issues.map((issue) => issue.code)).toEqual(["no_medicines"]);
    expect(output.guidance).toContain("not reviewed");
    expect(captured.registry).toHaveLength(0);
    expect(captured.interactions).toHaveLength(0);
  });

  it("documents the tool and its boundaries in the agent instructions", () => {
    const instructions = readFileSync(new URL("../agent/instructions.md", import.meta.url), "utf8");
    expect(instructions).toContain("review_prescription");
    expect(instructions).toContain("It never prescribes");
    expect(instructions).toContain('"No interaction listed" is never "safe"');
    expect(instructions).toContain("A skipped pair was not checked; a failed pair is unknown");
  });
});
