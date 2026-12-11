import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ToolContext } from "eve/tools";

import tool, {
  MAX_PROFILE_EXCERPTS,
  patientContextLimits,
  selectProfileExcerpts,
} from "../agent/tools/patient_precautions.ts";

/**
 * Bounded patient-context support.
 *
 * The corpus is faked. The tests pin the contract instead: only profile-relevant
 * sentences are returned, every excerpt keeps its chunk citation, and the
 * cannot-conclude list is always present, including when nothing matched.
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

function chunk(overrides: Record<string, unknown> = {}) {
  return {
    chunkId: "MED001__SRC_ANPP_RCP__DOC005__smpc#contraindications-0#0",
    citation: "ANPP SmPC MED001 — contraindications",
    title: "PARACETAMOL 500 mg comprimé",
    sectionHeading: "Contre-indications",
    sectionPath: "smpc > contraindications",
    sectionCodes: ["contraindications"],
    sourceId: "ANPP_RCP",
    sourceName: "ANPP SmPC",
    documentType: "smpc",
    language: "fr",
    authorityLevel: 1,
    authorityTier: "official",
    authority: {
      level: 1,
      tier: "official",
      label: "Official Algerian",
      official: true,
      description: "",
    },
    medicineNames: ["Paracétamol"],
    sourceUrls: [],
    publicationDate: "2021-11-29",
    collectedAt: "2026-11-20",
    extractedAt: "2026-11-21",
    indexedAt: "2026-11-21",
    extractionStatus: "EXTRACTED",
    reviewRequired: false,
    citationStamp: "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21",
    content: "",
    contentTruncated: false,
    ...overrides,
  };
}

function registryProduct(overrides: Record<string, unknown> = {}) {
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

interface CapturedBackend {
  readonly search: Array<{ principal: { id: string }; request: Record<string, unknown> }>;
  readonly registry: Array<{ principal: { id: string }; request: Record<string, unknown> }>;
}

/**
 * The tool now makes two signed calls: a register lookup to constrain
 * retrieval to the medicine, then the retrieval itself. The fake answers both
 * by path so a test can assert exactly what each request carried.
 */
function captureBackend(
  chunks: ReadonlyArray<Record<string, unknown>>,
  options: {
    readonly registryProducts?: ReadonlyArray<Record<string, unknown>>;
    readonly registryTruncated?: boolean;
    /** When set, the register route answers with this HTTP error status. */
    readonly registryStatus?: number;
  } = {},
): CapturedBackend {
  const captured: CapturedBackend = { search: [], registry: [] };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as CapturedBackend["search"][number];
    if (String(input).includes("/api/retrieval/registry")) {
      captured.registry.push(body);
      if (options.registryStatus !== undefined) {
        return new Response(
          JSON.stringify({
            ok: false,
            code: "REGISTRY_UNAVAILABLE",
            error: "The product register is unavailable.",
          }),
          { status: options.registryStatus, headers: { "content-type": "application/json" } },
        );
      }
      const products = options.registryProducts ?? [registryProduct()];
      return new Response(
        JSON.stringify({
          ok: true,
          wireVersion: 1,
          query: body.request.query,
          kind: body.request.kind ?? "auto",
          products,
          total: products.length,
          truncated: options.registryTruncated ?? false,
          includeWithdrawn: true,
          disclaimer:
            "Register facts only: registration status, dispensing schedule, holder, pack and withdrawal.",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    captured.search.push(body);
    return new Response(
      JSON.stringify({
        ok: true,
        wireVersion: 1,
        chunks,
        authorityPolicy: "Source authority, lower wins.",
        authorityOverlaps: [],
        diagnostics: {
          embeddingModel: "BAAI/bge-m3",
          rerankerModel: "BAAI/bge-reranker-v2-m3",
          rerank: "applied",
          denseCandidates: 50,
          lexicalCandidates: 50,
          returnedChunks: chunks.length,
          elapsedMs: 900,
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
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

describe("patient_precautions tool", () => {
  it("states its bounded scope and never claims to prescribe or diagnose", () => {
    expect(tool.description).toContain("never prescribes");
    expect(tool.description).toContain("never diagnoses");
    expect(tool.description).toContain("cannot-conclude");
    expect(tool.description).toContain("chunkId");
    expect(typeof tool.execute).toBe("function");
  });

  it("refuses to retrieve without an authenticated principal", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("{}");
    }) as typeof fetch;

    await expect(
      tool.execute({ medicine: "DOLIPRANE", profile: { pregnancy: true } }, context({})),
    ).rejects.toThrow(/requires an authenticated caller/);
    expect(called).toBe(false);
  });

  it("searches the profile sections and returns only profile-relevant excerpts", async () => {
    const backend = captureBackend([
      chunk({
        content:
          "Contre-indiqué chez la femme enceinte. La posologie habituelle est de 500 mg par prise.",
      }),
      chunk({
        chunkId: "MED001__SRC_ANPP_RCP__DOC005__smpc#warnings-0#0",
        sectionCodes: ["warnings"],
        content: "Insuffisance rénale : réduire la posologie.",
      }),
    ]);

    const output = await tool.execute(
      { medicine: "DOLIPRANE", profile: { pregnancy: true } },
      SIGNED_IN,
    );

    expect(backend.search[0]?.request.sectionCodes).toEqual([
      "contraindications",
      "warnings",
      "dosage",
      "pregnancy",
    ]);
    expect(backend.search[0]?.request.query).toContain("grossesse");
    // The retrieval is constrained to the medicine resolved from the register.
    expect(backend.search[0]?.request.medicineIds).toEqual(["MED001"]);
    expect(backend.registry[0]?.request.query).toBe("DOLIPRANE");
    expect(output.medicineIdResolution).toEqual({
      verdict: "resolved",
      truncated: false,
      applied: true,
      unavailable: false,
    });
    expect(output.excerpts).toHaveLength(1);
    expect(output.excerpts[0]).toMatchObject({
      chunkId: "MED001__SRC_ANPP_RCP__DOC005__smpc#contraindications-0#0",
      matchedFacets: ["pregnancy"],
      authorityLabel: "Official Algerian",
    });
    expect(output.excerpts[0]?.excerpt).toBe("Contre-indiqué chez la femme enceinte.");
    expect(output.excerpts.map((excerpt) => excerpt.excerpt).join(" ")).not.toContain(
      "Insuffisance rénale",
    );
    expect(output.cannotConclude.length).toBeGreaterThan(0);
  });

  it("matches renal and age passages only for the supplied fields", async () => {
    captureBackend([
      chunk({
        chunkId: "MED001__renal",
        content: "Insuffisance rénale sévère : adapter la dose.",
      }),
      chunk({
        chunkId: "MED001__age",
        content: "Chez l'enfant de moins de 12 ans, la posologie est réduite.",
      }),
      chunk({
        chunkId: "MED001__weight",
        content: "La dose est de 15 mg/kg de poids corporel.",
      }),
    ]);

    const output = await tool.execute(
      { medicine: "DOLIPRANE", profile: { renal: "moderate", age: 8, weight: 20 } },
      SIGNED_IN,
    );

    expect(output.matchedFacets.sort()).toEqual(["age", "renal", "weight"]);
    expect(output.missingFacets).toEqual([]);
    expect(output.excerpts.map((excerpt) => excerpt.chunkId).sort()).toEqual([
      "MED001__age",
      "MED001__renal",
      "MED001__weight",
    ]);
  });

  it("reports a field with no passage as unanswered, never as cleared", async () => {
    captureBackend([chunk({ content: "Contre-indiqué chez la femme enceinte." })]);

    const output = await tool.execute(
      { medicine: "DOLIPRANE", profile: { pregnancy: true, hepatic: "severe" } },
      SIGNED_IN,
    );

    expect(output.missingFacets).toEqual(["hepatic"]);
    expect(output.cannotConclude).toContain(
      "No retrieved passage mentioned hepatic; that is not evidence that no precaution applies.",
    );
  });

  it("still returns the limits when the corpus returns nothing", async () => {
    captureBackend([]);

    const output = await tool.execute(
      { medicine: "DOLIPRANE", profile: { pregnancy: true } },
      SIGNED_IN,
    );

    expect(output.excerpts).toEqual([]);
    expect(output.matchedFacets).toEqual([]);
    expect(output.missingFacets).toEqual(["pregnancy"]);
    expect(output.cannotConclude).toEqual(patientContextLimits("DOLIPRANE", ["pregnancy"]));
    expect(output.disclaimer).toContain("not medical advice");
  });

  it("does not constrain retrieval when the register does not resolve the medicine", async () => {
    const backend = captureBackend([], { registryProducts: [] });

    const output = await tool.execute(
      { medicine: "INTROUVABLE", profile: { pregnancy: true } },
      SIGNED_IN,
    );

    expect(backend.search[0]?.request.medicineIds).toBeUndefined();
    expect(output.medicineIds).toEqual([]);
    expect(output.medicineIdResolution).toEqual({
      verdict: "not_found",
      truncated: false,
      applied: false,
      unavailable: false,
    });
    expect(output.guidance).toContain("not constrained");
  });

  it("degrades to unconstrained retrieval when the register route fails", async () => {
    const backend = captureBackend([chunk({ content: "Insuffisance rénale : adapter la dose." })], {
      registryStatus: 503,
    });

    const output = await tool.execute(
      { medicine: "DOLIPRANE", profile: { renal: "severe" } },
      SIGNED_IN,
    );

    // The corpus answer is not lost because the optional register filter failed.
    expect(backend.search[0]?.request.medicineIds).toBeUndefined();
    expect(output.medicineIdResolution).toEqual({
      verdict: "not_found",
      truncated: false,
      applied: false,
      unavailable: true,
    });
    expect(output.excerpts).toHaveLength(1);
    expect(output.guidance).toContain("unavailable");
  });

  it("looks the register up by bare name even when the medicine carries a strength", async () => {
    const backend = captureBackend([], {});

    await tool.execute({ medicine: "DOLIPRANE 500MG comprimé", profile: { age: 40 } }, SIGNED_IN);

    expect(backend.registry[0]?.request.query).toBe("doliprane");
  });

  it("caps medicine ids at the retrieval maximum and reports the cap", async () => {
    const products = Array.from({ length: 25 }, (_, index) =>
      registryProduct({
        registrationNumber: `REG-${index}`,
        medicineIds: [`MED${String(index + 1).padStart(3, "0")}`],
      }),
    );
    const backend = captureBackend([], { registryProducts: products });

    const output = await tool.execute(
      { medicine: "DOLIPRANE", profile: { renal: "mild" } },
      SIGNED_IN,
    );

    const sent = backend.search[0]?.request.medicineIds as string[];
    expect(sent).toHaveLength(20);
    expect(output.medicineIdResolution.truncated).toBe(true);
  });

  it("bounds a long excerpt around the matched term and marks it", () => {
    const long = `${"A".repeat(400)} insuffisance rénale ${"B".repeat(600)}.`;
    const selection = selectProfileExcerpts([chunk({ content: long })], { renal: "severe" });

    expect(selection.excerpts).toHaveLength(1);
    expect(selection.excerpts[0]?.excerptTruncated).toBe(true);
    expect(selection.excerpts[0]?.excerpt.length).toBeLessThan(620);
    expect(selection.excerpts[0]?.excerpt).toContain("insuffisance rénale");
    expect(selection.excerpts[0]?.excerpt.startsWith("…")).toBe(true);
  });

  it("caps the excerpt count instead of returning an unbounded list", () => {
    const chunks = Array.from({ length: MAX_PROFILE_EXCERPTS + 5 }, (_, index) =>
      chunk({
        chunkId: `MED001__${index}`,
        content: `Insuffisance rénale : avis ${index}.`,
      }),
    );
    const selection = selectProfileExcerpts(chunks, { renal: "mild" });

    expect(selection.excerpts).toHaveLength(MAX_PROFILE_EXCERPTS);
    expect(selection.consideredChunks).toBe(chunks.length);
  });

  it("does not match a pregnancy passage when the profile says not pregnant", () => {
    const selection = selectProfileExcerpts(
      [chunk({ content: "Contre-indiqué chez la femme enceinte." })],
      { pregnancy: false },
    );

    expect(selection.excerpts).toEqual([]);
    expect(selection.missingFacets).toEqual(["pregnancy"]);
  });
});
