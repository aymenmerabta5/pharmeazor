import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ToolContext } from "eve/tools";

import checkInteraction from "../agent/tools/check_interaction.ts";

/**
 * check_interaction combines the ANSM Thesaurus rows with retrieved SmPC
 * (§4.5) interaction passages. The Thesaurus lookup runs first and its
 * failure propagates; a failed corpus search degrades to the rows alone with
 * `smpcChecked: false` and no agreement claim.
 */

const TEST_SECRET = "ghostinit-test-only-eve-secret-0123456789abcdef";
const TEST_ORIGIN = "http://127.0.0.1:3000";
const PRINCIPAL = "user_session_owner";

const originalFetch = globalThis.fetch;
const originalSecret = process.env.EVE_INTERNAL_AUTH_SECRET;
const originalOrigin = process.env.BETTER_AUTH_URL;

interface CapturedCall {
  readonly url: string;
  readonly init: RequestInit;
}

interface InteractionToolOutput {
  readonly thesaurusRank: number | null;
  readonly smpcChecked: boolean;
  readonly smpcStance: string | null;
  readonly smpcRank: number | null;
  readonly smpcDisagreesWithThesaurus: boolean | null;
  readonly interactions: readonly { readonly severityRank: number }[];
  readonly smpcPassages: readonly {
    readonly chunkId: string | null;
    readonly stance: string;
    readonly rank: number | null;
    readonly citationStamp: string | null;
  }[];
  readonly guidance: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function thesaurusPayload(input: { readonly b: string | null; readonly rank: number }) {
  return {
    ok: true,
    a: "WARFARINE",
    b: input.b,
    interactions: [
      {
        pairKey: "WARFARINE|PARACETAMOL",
        a: "WARFARINE",
        b: "PARACETAMOL",
        severity: "precaution_emploi",
        severityRank: input.rank,
        severityLabels: ["Précaution d'emploi"],
        riskText: "Contrôle plus fréquent de l'INR.",
        sourcePages: [29],
        sourceId: "ANSM_THESAURUS",
        sourceUrl: "https://ansm.sante.fr/thesaurus.pdf",
        edition: "2023-09",
        medicineIds: [],
      },
    ],
    total: 1,
    truncated: false,
  };
}

function searchPayload(content: string) {
  return {
    ok: true,
    chunks: [
      {
        chunkId: "MED001__SRC_ANPP_RCP__DOC005__smpc#interactions-0#0",
        citation: "ANPP SmPC — interactions",
        citationStamp: "ANPP SmPC · published 2021-01-01 · extracted 2026-01-01",
        title: "WARFARINE",
        sectionHeading: "Interactions médicamenteuses",
        sectionPath: "smpc > interactions",
        sectionCodes: ["interactions"],
        sourceId: "ANPP_RCP",
        sourceName: "ANPP SmPC",
        documentType: "smpc",
        language: "fr",
        authorityLevel: 1,
        authorityTier: "official",
        publicationDate: "2021-01-01",
        collectedAt: "2026-01-01",
        extractedAt: "2026-01-01",
        indexedAt: "2026-01-01",
        extractionStatus: "EXTRACTED",
        reviewRequired: false,
        content,
      },
    ],
    authorityPolicy: "Source authority, lower wins.",
    authorityOverlaps: [],
    diagnostics: {},
  };
}

function routedFetch(respond: {
  readonly thesaurus: (callCount: number) => Response;
  readonly search?: (callCount: number) => Response;
}): { readonly calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  let thesaurusCalls = 0;
  let searchCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    if (url.includes("/api/retrieval/interactions")) {
      thesaurusCalls += 1;
      return respond.thesaurus(thesaurusCalls);
    }
    if (url.includes("/api/retrieval/search")) {
      searchCalls += 1;
      return respond.search
        ? respond.search(searchCalls)
        : jsonResponse({ ok: false, code: "PROBE", error: "unavailable" }, 500);
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return { calls };
}

function signedInCtx(): ToolContext {
  return {
    session: { id: "session_interaction", auth: { current: { principalId: PRINCIPAL } } },
  } as unknown as ToolContext;
}

async function run(input: {
  readonly a: string;
  readonly b?: string;
}): Promise<InteractionToolOutput> {
  return (await checkInteraction.execute(input, signedInCtx())) as unknown as InteractionToolOutput;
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

describe("check_interaction SmPC comparison", () => {
  it("shows both levels when the SmPC stance disagrees with the Thesaurus rank", async () => {
    const { calls } = routedFetch({
      thesaurus: () => jsonResponse(thesaurusPayload({ b: "PARACETAMOL", rank: 3 })),
      search: () =>
        jsonResponse(searchPayload("L'association warfarine + paracétamol est déconseillée.")),
    });

    const output = (await checkInteraction.execute(
      { a: "warfarine", b: "paracétamol" },
      signedInCtx(),
    )) as unknown as InteractionToolOutput;

    expect(calls).toHaveLength(2);
    const searchBody = JSON.parse(String(calls[1]?.init.body)) as {
      request: { query: string; sectionCodes?: string[] };
    };
    expect(searchBody.request.sectionCodes).toEqual(["interactions"]);
    expect(searchBody.request.query).toContain("warfarine");

    expect(output.thesaurusRank).toBe(3);
    expect(output.interactions[0]?.severityRank).toBe(3);
    expect(output.smpcChecked).toBe(true);
    expect(output.smpcStance).toBe("discouraged");
    expect(output.smpcRank).toBe(2);
    expect(output.smpcDisagreesWithThesaurus).toBe(true);
    expect(output.smpcPassages[0]?.stance).toBe("discouraged");
    expect(output.smpcPassages[0]?.citationStamp).toContain("ANPP SmPC");
    expect(output.guidance).toContain("present both levels");
  });

  it("reports agreement when the SmPC stance matches the Thesaurus rank", async () => {
    routedFetch({
      thesaurus: () => jsonResponse(thesaurusPayload({ b: "PARACETAMOL", rank: 3 })),
      search: () =>
        jsonResponse(
          searchPayload(
            "Précaution d'emploi : surveillance rapprochée si warfarine et paracétamol sont associés.",
          ),
        ),
    });

    const output = await run({ a: "warfarine", b: "paracétamol" });

    expect(output.smpcChecked).toBe(true);
    expect(output.smpcRank).toBe(3);
    expect(output.smpcDisagreesWithThesaurus).toBe(false);
  });

  it("returns the Thesaurus rows unchecked when the corpus search fails", async () => {
    const { calls } = routedFetch({
      thesaurus: () => jsonResponse(thesaurusPayload({ b: "PARACETAMOL", rank: 3 })),
      search: () => jsonResponse({ ok: false, code: "INDEX_EMPTY", error: "empty" }, 503),
    });

    const output = (await checkInteraction.execute(
      { a: "warfarine", b: "paracétamol" },
      signedInCtx(),
    )) as unknown as InteractionToolOutput;

    expect(calls).toHaveLength(2);
    expect(output.interactions[0]?.severityRank).toBe(3);
    expect(output.smpcChecked).toBe(false);
    expect(output.smpcStance).toBeNull();
    expect(output.smpcRank).toBeNull();
    expect(output.smpcDisagreesWithThesaurus).toBeNull();
    expect(output.smpcPassages).toEqual([]);
    expect(output.guidance).toContain("not checked");
  });

  it("does not search the corpus for a one-sided lookup", async () => {
    const { calls } = routedFetch({
      thesaurus: () => jsonResponse(thesaurusPayload({ b: null, rank: 3 })),
    });

    const output = (await checkInteraction.execute(
      { a: "warfarine" },
      signedInCtx(),
    )) as unknown as InteractionToolOutput;

    expect(calls).toHaveLength(1);
    expect(output.thesaurusRank).toBeNull();
    expect(output.smpcChecked).toBe(false);
    expect(output.smpcDisagreesWithThesaurus).toBeNull();
  });
});
