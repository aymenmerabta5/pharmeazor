import { describe, expect, it } from "bun:test";
import { evidenceHasBlock, messageEvidence } from "../src/features/agent/evidence";
import type { AgentMessageLike, AgentMessagePartLike } from "../src/features/agent/model";

const CHUNK_ID = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const OTHER_CHUNK_ID = "MED001__SRC_BDPM_FR__DOC002__rcp#dosage-0#0";

function chunk(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    chunkId: CHUNK_ID,
    title: "PARACETAMOL 500 mg comprimé",
    sectionHeading: "Posologie",
    sectionPath: "smpc > dosage",
    sectionCodes: ["dosage"],
    sourceId: "ANPP_RCP",
    sourceName: "ANPP SmPC",
    documentType: "smpc",
    language: "fr",
    authorityLevel: 1,
    authority: { level: 1, label: "Official Algerian", official: true },
    medicineNames: ["Paracétamol"],
    sourceUrls: ["https://example.test/anpp/paracetamol"],
    publicationDate: "2021-11-29",
    collectedAt: "2026-11-21T10:00:00.000Z",
    extractedAt: "2026-11-21T10:00:00.000Z",
    citationStamp: "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21",
    content: "Chez l'enfant de 18 kg, la dose est de 270 mg par prise.",
    contentTruncated: false,
    ...overrides,
  };
}

function searchPart(
  chunks: readonly unknown[],
  overlaps: readonly unknown[] = [],
): AgentMessagePartLike {
  return {
    type: "tool",
    name: "search_medical_corpus",
    state: "completed",
    output: { ok: true, chunks, authorityOverlaps: overlaps },
  };
}

function conversation(
  question: string,
  answer: string,
  output: AgentMessagePartLike,
): AgentMessageLike[] {
  return [
    { id: "u1", role: "user", parts: [{ type: "text", text: question }] },
    { id: "a1", role: "assistant", parts: [output, { type: "text", text: answer }] },
  ];
}

describe("agent evidence projection", () => {
  it("returns null for an answer that never searched the corpus", () => {
    const messages: AgentMessageLike[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Bonjour" }] },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Bonjour." }] },
    ];
    expect(messageEvidence(messages, "a1", "Bonjour.")).toBeNull();
  });

  it("reports an invented citation even when no tool ran", () => {
    const invented = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";
    const answer = `La dose est de 270 mg [${invented}].`;
    const messages: AgentMessageLike[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Question ?" }] },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: answer }] },
    ];
    const evidence = messageEvidence(messages, "a1", answer);

    expect(evidence?.unknownCitations).toEqual([invented]);
    expect(evidence?.searchCount).toBe(0);
    // The numeric check is always on: with no search, no question number and
    // no deterministic result, the invented dose is unsupported too.
    expect(evidence?.unsupportedNumbers).toEqual(["270"]);
  });

  it("flags a cited chunk whose stamp the answer did not reproduce", () => {
    const answer = `Donner 270 mg. [${CHUNK_ID}]`;
    const evidence = messageEvidence(
      conversation("Quelle dose ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.missingStamps).toEqual([CHUNK_ID]);
    expect(evidenceHasBlock(evidence)).toBe(true);
  });

  it("keeps the exact passage, authority, dates and cited state", () => {
    const answer = `Donner 270 mg. [${CHUNK_ID}] ANPP SmPC · published 2021-11-29 · extracted 2026-11-21.`;
    const evidence = messageEvidence(
      conversation("Quelle dose pour 18 kg ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence).not.toBeNull();
    expect(evidence?.searchCount).toBe(1);
    expect(evidence?.documents).toHaveLength(1);
    expect(evidence?.documents[0]).toMatchObject({
      chunkId: CHUNK_ID,
      sourceName: "ANPP SmPC",
      sourceUrl: "https://example.test/anpp/paracetamol",
      authorityLevel: 1,
      authorityLabel: "Official Algerian",
      authorityOfficial: true,
      publicationDate: "2021-11-29",
      collectedAt: "2026-11-21",
      cited: true,
    });
    expect(evidence?.documents[0]?.excerpt).toContain("18 kg");
    expect(evidence?.unknownCitations).toEqual([]);
    expect(evidence?.unsupportedNumbers).toEqual([]);
    expect(evidenceHasBlock(evidence)).toBe(false);
  });

  it("marks a retrieved passage the answer did not cite", () => {
    const answer = "Le corpus ne contient pas cette information.";
    const evidence = messageEvidence(
      conversation("Question ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.documents[0]?.cited).toBe(false);
    expect(evidence?.citedChunkIds).toEqual([]);
  });

  it("orders cited passages first, then by search and retrieval rank", () => {
    const THIRD_CHUNK_ID = "MED002__SRC_BDPM_FR__DOC003__rcp#posologie-1#2";
    const first = chunk({ chunkId: CHUNK_ID, content: "Premier passage." });
    const second = chunk({ chunkId: OTHER_CHUNK_ID, content: "Deuxième passage." });
    const third = chunk({ chunkId: THIRD_CHUNK_ID, content: "Troisième passage." });
    const answer = `Deux réponses citées. [${OTHER_CHUNK_ID}] [${THIRD_CHUNK_ID}]`;
    const messages: AgentMessageLike[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Question ?" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [searchPart([first, second]), searchPart([third]), { type: "text", text: answer }],
      },
    ];

    const evidence = messageEvidence(messages, "a1", answer);
    // Cited first: the second search's rank-0 passage outranks nothing here,
    // it follows the first search's cited rank-1 passage because searches are
    // ordered. The uncited passage stays last.
    expect(evidence?.documents.map((document) => document.chunkId)).toEqual([
      OTHER_CHUNK_ID,
      THIRD_CHUNK_ID,
      CHUNK_ID,
    ]);
    expect(evidence?.documents.map(({ searchIndex, rank }) => ({ searchIndex, rank }))).toEqual([
      { searchIndex: 0, rank: 1 },
      { searchIndex: 1, rank: 0 },
      { searchIndex: 0, rank: 0 },
    ]);
  });

  it("flags a citation the search never returned", () => {
    const invented = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";
    const answer = `La dose est de 270 mg. [${invented}]`;
    const evidence = messageEvidence(
      conversation("Question ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.unknownCitations).toEqual([invented]);
    expect(evidenceHasBlock(evidence)).toBe(true);
  });

  it("flags a clinical number no retrieved passage states", () => {
    const answer = "Donner 300 mg par prise, soit 900 mg par jour.";
    const evidence = messageEvidence(
      conversation("Quelle dose pour 18 kg ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.unsupportedNumbers).toEqual(["300", "900"]);
    expect(evidenceHasBlock(evidence)).toBe(true);
  });

  it("grounds a number the user's question stated", () => {
    const answer = "Pour 12 mg, la dose serait de 12 mg.";
    const evidence = messageEvidence(
      conversation("Et pour 12 mg ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.unsupportedNumbers).toEqual([]);
  });

  it("does not let a question number change unit in the answer", () => {
    // The question stated 12 kg; restating it as 12 mg changes the quantity.
    const answer = "Pour 12 kg, la dose serait de 12 mg.";
    const evidence = messageEvidence(
      conversation("Et pour 12 kg ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.unsupportedNumbers).toEqual(["12"]);
  });

  it("still flags a number that neither the question nor the passage states", () => {
    const answer = "Pour 15 kg, la dose serait de 225 mg.";
    const evidence = messageEvidence(
      conversation("Et pour 12 kg ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.unsupportedNumbers).toEqual(["15", "225"]);
  });

  it("does not treat chunk-id digits as clinical numbers", () => {
    const answer = `Donner 270 mg. [${CHUNK_ID}]`;
    const evidence = messageEvidence(
      conversation("Question ?", answer, searchPart([chunk()])),
      "a1",
      answer,
    );

    expect(evidence?.unsupportedNumbers).toEqual([]);
  });

  it("does not let an earlier turn's search ground this answer", () => {
    const messages: AgentMessageLike[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Première question" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [searchPart([chunk()]), { type: "text", text: "270 mg." }],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Deuxième question" }] },
      {
        id: "a2",
        role: "assistant",
        parts: [
          searchPart([chunk({ chunkId: OTHER_CHUNK_ID, content: "Aucune posologie indiquée." })]),
          { type: "text", text: "La dose est de 270 mg." },
        ],
      },
    ];

    const evidence = messageEvidence(messages, "a2", "La dose est de 270 mg.");
    expect(evidence?.unsupportedNumbers).toEqual(["270"]);
    expect(evidence?.documents.map((document) => document.chunkId)).toEqual([OTHER_CHUNK_ID]);
  });

  it("parses a measured overlap and defaults an unknown type to authority", () => {
    const overlap = {
      medicineIds: ["MED001"],
      sectionCodes: ["dosage"],
      entries: [
        {
          chunkId: CHUNK_ID,
          sourceName: "ANPP SmPC",
          authorityLevel: 1,
          authorityLabel: "Official Algerian",
        },
        {
          chunkId: OTHER_CHUNK_ID,
          sourceName: "BDPM",
          authorityLevel: 3,
          authorityLabel: "Foreign institutional",
        },
      ],
      preferredChunkId: CHUNK_ID,
      preferredAuthorityLevel: 1,
      authorityGap: 2,
      numericDivergence: ["270", "500"],
      numbersCompared: true,
      conflictType: "numeric",
    };
    const answer = "La dose est de 270 mg.";
    const evidence = messageEvidence(
      conversation(
        "Question ?",
        answer,
        searchPart([chunk()], [overlap, { ...overlap, conflictType: "invented" }]),
      ),
      "a1",
      answer,
    );

    expect(evidence?.conflicts).toHaveLength(1);
    expect(evidence?.conflicts[0]).toMatchObject({
      conflictType: "numeric",
      preferredSourceName: "ANPP SmPC",
      numericDivergence: ["270", "500"],
    });
  });

  it("truncates a long excerpt but keeps the full passage", () => {
    const long = "a".repeat(400);
    const answer = `[${CHUNK_ID}]`;
    const evidence = messageEvidence(
      conversation("Question ?", answer, searchPart([chunk({ content: long })])),
      "a1",
      answer,
    );

    expect(evidence?.documents[0]?.excerpt.endsWith("…")).toBe(true);
    expect(evidence?.documents[0]?.excerptTruncated).toBe(true);
    expect(evidence?.documents[0]?.content).toBe(long);
  });
});

function toolPart(name: string, output: unknown): AgentMessagePartLike {
  return { type: "tool", name, state: "completed", output };
}

const REGISTRY_OUTPUT = {
  query: "Doliprane",
  kind: "brand",
  products: [
    {
      registrationNumber: "135/01",
      brand: "DOLIPRANE 500 mg",
      dci: "Paracétamol",
      dciCode: "N02BE01",
      form: "Comprimé",
      dosage: "500 mg",
      pack: "Boîte de 20",
      schedule: "Liste II",
      holder: "SANOFI",
      holderCountry: "Algérie",
      productType: "medicament",
      registrationStatus: "registered",
      withdrawalDate: null,
      withdrawalReason: null,
      shelfLife: "36 mois",
      isCombination: false,
      inScope: true,
    },
  ],
  total: 3,
  truncated: true,
  disclaimer: "Register data for information only.",
};

const INTERACTION_ROW = {
  pairKey: "ASPIRINE|WARFARINE",
  a: "Aspirine",
  b: "Warfarine",
  severity: "Association déconseillée",
  severityRank: 2,
  severityLabels: ["Association déconseillée", "Majorée"],
  riskText: "Risque hémorragique majoré. Maximum 2 g par jour.",
  sourcePages: [29, 31],
  sourceId: "ANSM-TH",
  sourceUrl: "https://example.test/ansm/thesaurus",
  edition: "2026",
};

function interactionOutput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    a: "Aspirine",
    b: "Warfarine",
    interactions: [INTERACTION_ROW],
    total: 1,
    truncated: false,
    disclaimer: "Thesaurus data for information only.",
    absenceNotice: "A pair not listed is not a proof of absence of interaction.",
    noListedInteraction: false,
    ...overrides,
  };
}

const PRESCRIPTION_OUTPUT: Record<string, unknown> = {
  ok: true,
  mentions: [
    {
      index: 0,
      line: 1,
      raw: "DOLIPRANE 500 mg",
      name: "DOLIPRANE 500 mg",
      strength: "500MG",
      dosage: null,
    },
    {
      index: 1,
      line: 2,
      raw: "WARFARINE 5 mg",
      name: "WARFARINE 5 mg",
      strength: "5MG",
      dosage: null,
    },
    {
      index: 2,
      line: 3,
      raw: "AMOXICILLINE 1 g",
      name: "AMOXICILLINE 1 g",
      strength: "1G",
      dosage: null,
    },
  ],
  resolutions: [],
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
      a: 0,
      b: 1,
      pairKey: "PARACETAMOL|WARFARINE",
      aLabel: "PARACETAMOL",
      bLabel: "WARFARINE",
      severity: "precaution_emploi",
      severityRank: 3,
      severityLabels: ["Précaution d'emploi"],
      passage: "Risque hémorragique majoré.",
      sourcePages: [29, 31],
      sourceId: "ANSM_THESAURUS",
      sourceUrl: "https://example.test/thesaurus",
      edition: "2023-09",
      medicineIds: ["MED001"],
    },
  ],
  checkedPairs: 2,
  skippedPairs: 0,
  failedPairs: 0,
  pairsWithoutListedInteraction: 1,
  alertsTruncated: false,
  truncated: false,
  disclaimer: "Thesaurus data for information only.",
  absenceNotice: "A pair not listed is not a proof of absence of interaction.",
};

describe("agent evidence from register and interaction lookups", () => {
  it("produces evidence from a register lookup without a corpus search", () => {
    const answer = "Cette spécialité est enregistrée.";
    const evidence = messageEvidence(
      conversation("Doliprane ?", answer, toolPart("lookup_algerian_registry", REGISTRY_OUTPUT)),
      "a1",
      answer,
    );

    expect(evidence).not.toBeNull();
    expect(evidence?.searchCount).toBe(0);
    expect(evidence?.documents).toEqual([]);
    expect(evidence?.registryLookups).toHaveLength(1);
    expect(evidence?.registryLookups[0]).toMatchObject({
      query: "Doliprane",
      kind: "brand",
      total: 3,
      truncated: true,
    });
    expect(evidence?.registryLookups[0]?.products[0]).toMatchObject({
      registrationNumber: "135/01",
      registrationStatus: "registered",
    });
  });

  it("deduplicates repeated register lookups of the same query", () => {
    const answer = "Enregistrée.";
    const messages: AgentMessageLike[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Doliprane ?" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          toolPart("lookup_algerian_registry", REGISTRY_OUTPUT),
          toolPart("lookup_algerian_registry", { ...REGISTRY_OUTPUT }),
          { type: "text", text: answer },
        ],
      },
    ];

    expect(messageEvidence(messages, "a1", answer)?.registryLookups).toHaveLength(1);
  });

  it("accepts numbers the interaction row itself states", () => {
    const answer = "Ne pas dépasser 2 g par jour (pages 29 et 31).";
    const evidence = messageEvidence(
      conversation(
        "Aspirine et warfarine ?",
        answer,
        toolPart("check_interaction", interactionOutput()),
      ),
      "a1",
      answer,
    );

    expect(evidence?.interactionLookups).toHaveLength(1);
    expect(evidence?.interactionLookups[0]?.interactions[0]).toMatchObject({
      pairKey: "ASPIRINE|WARFARINE",
      severityRank: 2,
      edition: "2026",
      sourcePages: [29, 31],
    });
    expect(evidence?.unsupportedNumbers).toEqual([]);
  });

  it("maps a prescription review onto the interaction alert surface", () => {
    const answer = "Voir page 29 : risque hémorragique majoré.";
    const evidence = messageEvidence(
      conversation("Ordonnance ?", answer, toolPart("review_prescription", PRESCRIPTION_OUTPUT)),
      "a1",
      answer,
    );

    expect(evidence?.interactionLookups).toHaveLength(2);
    expect(evidence?.interactionLookups[0]?.interactions[0]).toMatchObject({
      a: "PARACETAMOL",
      b: "WARFARINE",
      severityRank: 3,
      edition: "2023-09",
      sourcePages: [29, 31],
    });
    expect(evidence?.interactionLookups[1]?.noListedInteraction).toBe(true);
    expect(evidence?.unsupportedNumbers).toEqual([]);
  });

  it("drops a 'not listed' lookup that has no absence notice", () => {
    const answer = "Pas d'interaction listée.";
    const evidence = messageEvidence(
      conversation(
        "Aspirine et warfarine ?",
        answer,
        toolPart(
          "check_interaction",
          interactionOutput({ interactions: [], total: 0, absenceNotice: "" }),
        ),
      ),
      "a1",
      answer,
    );

    expect(evidence).toBeNull();
  });

  it("keeps the absence lookup with its server-rendered notice", () => {
    const answer = "Pas d'interaction listée.";
    const evidence = messageEvidence(
      conversation(
        "Aspirine et warfarine ?",
        answer,
        toolPart(
          "check_interaction",
          interactionOutput({ interactions: [], total: 0, noListedInteraction: true }),
        ),
      ),
      "a1",
      answer,
    );

    expect(evidence?.interactionLookups).toHaveLength(1);
    expect(evidence?.interactionLookups[0]?.noListedInteraction).toBe(true);
    expect(evidence?.interactionLookups[0]?.absenceNotice).toContain("not a proof");
  });
});
