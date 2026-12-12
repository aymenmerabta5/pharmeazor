import { describe, expect, test } from "bun:test";
import { evidenceFromTrace } from "../src/features/agent/evidence";
import { agentTrace } from "../src/features/agent/model";
import type { EveTraceEntry } from "../src/lib/eve-protocol";

const CHUNK_A = "MED001__SRC_ANSM__DOC001__notice#posology-0#0";
const CHUNK_B = "MED001__SRC_BLOG__DOC002__notice#posology-0#0";
const INVENTED = "MED001__SRC_ANSM__DOC099__notice#posology-0#0";

function chunk(
  chunkId: string,
  content: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    chunkId,
    content,
    sourceName: "ANSM",
    title: "Notice",
    sectionHeading: "Posologie",
    sourceId: "ansm",
    authorityLevel: 2,
    authority: { level: 2, label: "National regulator", official: true },
    sourceUrls: ["https://example.test/notice"],
    publicationDate: "2025-04-01",
    collectedAt: "2026-01-02",
    extractedAt: "2026-01-03",
    citationStamp: "ANSM · published 2025-04-01 · extracted 2026-01-03",
    contentTruncated: false,
    ...overrides,
  };
}

function corpusCall(output: unknown, id = "c1"): EveTraceEntry {
  return {
    type: "call",
    id,
    kind: "tool",
    name: "search_medical_corpus",
    label: null,
    state: "completed",
    hidden: false,
    input: null,
    inputText: "",
    output,
    error: null,
  };
}

const overlap = {
  medicineIds: ["paracetamol"],
  sectionCodes: ["posology"],
  claimScope: "clinical",
  entries: [
    {
      chunkId: CHUNK_A,
      sourceId: "ansm",
      sourceName: "ANSM",
      authorityLevel: 2,
      authorityLabel: "National regulator",
      claimScope: "clinical",
    },
    {
      chunkId: CHUNK_B,
      sourceId: "blog",
      sourceName: "Health blog",
      authorityLevel: 4,
      authorityLabel: "Secondary source",
      claimScope: "clinical",
    },
  ],
  preferredChunkId: CHUNK_A,
  preferredAuthorityLevel: 2,
  authorityGap: 2,
  numericDivergence: ["3 g", "4 g"],
  numbersCompared: true,
  conflictType: "numeric",
};

describe("mobile agent evidence", () => {
  test("projects retrieved passages and checks the finished answer against them", () => {
    const evidence = evidenceFromTrace(
      [
        corpusCall({
          chunks: [
            chunk(CHUNK_A, "Paracétamol 500 mg, maximum 3 g par jour."),
            chunk(CHUNK_B, "Une autre posologie circule.", { authorityLevel: 4 }),
          ],
          authorityOverlaps: [overlap],
        }),
      ],
      `La dose est de 500 mg [${CHUNK_A}]. Ne dépassez pas 4 g [${INVENTED}].`,
      "Quelle est la dose ?",
    );

    expect(evidence).not.toBeNull();
    expect(evidence?.documents.map((document) => document.chunkId)).toEqual([CHUNK_A, CHUNK_B]);
    expect(evidence?.documents[0]?.cited).toBe(true);
    expect(evidence?.documents[1]?.cited).toBe(false);
    expect(evidence?.unknownCitations).toEqual([INVENTED]);
    expect(evidence?.unsupportedNumbers).toContain("4");
    expect(evidence?.conflicts).toHaveLength(1);
    expect(evidence?.conflicts[0]?.conflictType).toBe("numeric");
    expect(evidence?.conflicts[0]?.preferredSourceName).toBe("ANSM");
  });

  test("carries the published graph build id from the retrieval diagnostics", () => {
    const evidence = evidenceFromTrace(
      [
        corpusCall({
          chunks: [chunk(CHUNK_A, "Paracétamol 500 mg.")],
          diagnostics: { graph: "applied", graphBuildId: "build-abc" },
        }),
      ],
      `La dose est de 500 mg [${CHUNK_A}].`,
      "Quelle est la dose ?",
    );

    expect(evidence?.graphBuildId).toBe("build-abc");
  });

  test("returns no evidence for a turn that never searched the corpus", () => {
    expect(evidenceFromTrace([], "Direct answer", "Question")).toBeNull();
  });

  test("reports an invented citation even when no tool ran", () => {
    const evidence = evidenceFromTrace([], `La dose est de 270 mg [${INVENTED}].`, "Question ?");

    expect(evidence?.unknownCitations).toEqual([INVENTED]);
    expect(evidence?.searchCount).toBe(0);
    // The numeric check is always on, even when no tool ran.
    expect(evidence?.unsupportedNumbers).toEqual(["270"]);
  });

  test("accepts a number the retrieved passage states", () => {
    const evidence = evidenceFromTrace(
      [corpusCall({ chunks: [chunk(CHUNK_A, "Maximum 3 g par jour.")] })],
      `Le maximum est de 3 g [${CHUNK_A}].`,
      "Quel est le maximum ?",
    );

    expect(evidence?.unsupportedNumbers).toEqual([]);
  });
});

function traceCall(name: string, output: unknown, id = "t1"): EveTraceEntry {
  return {
    type: "call",
    id,
    kind: "tool",
    name,
    label: null,
    state: "completed",
    hidden: false,
    input: null,
    inputText: "",
    output,
    error: null,
  };
}

describe("mobile register and interaction evidence", () => {
  test("projects a register lookup without a corpus search", () => {
    const evidence = evidenceFromTrace(
      [
        traceCall("lookup_algerian_registry", {
          query: "Doliprane",
          kind: "brand",
          products: [
            {
              registrationNumber: "135/01",
              brand: "DOLIPRANE 500 mg",
              dci: "Paracétamol",
              registrationStatus: "registered",
            },
          ],
          total: 1,
          truncated: false,
          disclaimer: "Register data for information only.",
        }),
      ],
      "Cette spécialité est enregistrée.",
      "Doliprane ?",
    );

    expect(evidence).not.toBeNull();
    expect(evidence?.searchCount).toBe(0);
    expect(evidence?.registryLookups[0]?.products[0]?.brand).toBe("DOLIPRANE 500 mg");
  });

  test("keeps an absence lookup only with the server notice", () => {
    const base = {
      a: "Aspirine",
      b: "Warfarine",
      interactions: [],
      total: 0,
      truncated: false,
      disclaimer: "Thesaurus data for information only.",
      noListedInteraction: true,
    };
    const kept = evidenceFromTrace(
      [
        traceCall("check_interaction", {
          ...base,
          absenceNotice: "A pair not listed is not a proof of absence of interaction.",
        }),
      ],
      "Pas d'interaction listée.",
      "Aspirine et warfarine ?",
    );
    const dropped = evidenceFromTrace(
      [traceCall("check_interaction", { ...base, absenceNotice: "" })],
      "Pas d'interaction listée.",
      "Aspirine et warfarine ?",
    );

    expect(kept?.interactionLookups).toHaveLength(1);
    expect(kept?.interactionLookups[0]?.noListedInteraction).toBe(true);
    expect(dropped).toBeNull();
  });

  test("maps a prescription review onto the interaction alert surface", () => {
    const evidence = evidenceFromTrace(
      [
        traceCall("review_prescription", {
          ok: true,
          pairs: [
            {
              index: 0,
              a: 0,
              b: 1,
              thesaurusA: "PARACETAMOL",
              thesaurusB: "WARFARINE",
              status: "checked",
              skipReason: null,
              total: 1,
              truncated: false,
              noListedInteraction: false,
              error: null,
            },
            {
              index: 1,
              a: 0,
              b: 2,
              thesaurusA: "PARACETAMOL",
              thesaurusB: "AMOXICILLINE",
              status: "checked",
              skipReason: null,
              total: 0,
              truncated: false,
              noListedInteraction: true,
              error: null,
            },
          ],
          alerts: [
            {
              pairIndex: 0,
              aLabel: "PARACETAMOL",
              bLabel: "WARFARINE",
              pairKey: "PARACETAMOL|WARFARINE",
              severity: "precaution_emploi",
              severityRank: 3,
              severityLabels: ["Précaution d'emploi"],
              passage: "Risque hémorragique majoré.",
              sourcePages: [29],
              sourceId: "ANSM_THESAURUS",
              sourceUrl: "https://example.test/thesaurus",
              edition: "2023-09",
            },
          ],
          disclaimer: "Thesaurus data for information only.",
          absenceNotice: "A pair not listed is not a proof of absence of interaction.",
        }),
      ],
      "Voir page 29.",
      "Ordonnance ?",
    );

    expect(evidence?.interactionLookups).toHaveLength(2);
    expect(evidence?.interactionLookups[0]?.interactions[0]?.sourcePages).toEqual([29]);
    expect(evidence?.interactionLookups[1]?.noListedInteraction).toBe(true);
  });
});

describe("agent trace relation count", () => {
  test("names the measured overlaps beside the passage count", () => {
    const steps = agentTrace([
      corpusCall({ chunks: [chunk(CHUNK_A, "Texte.")], authorityOverlaps: [overlap] }),
    ]);
    const call = steps.find((step) => step.type === "call");

    expect(call?.details).toContainEqual({ kind: "count", noun: "relation", value: 1 });
  });
});
