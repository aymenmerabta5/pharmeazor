import { describe, expect, it } from "bun:test";
import {
  AGENT_UI_BLOCK_TYPES,
  buildAgentAnswerSpec,
  buildAgentSafetySpec,
  extractAnswerLinks,
  missingImposedSections,
  parseAgentAnswer,
  validateAgentAnswerSpec,
  type AgentEvidence,
  type AgentUiSpec,
} from "@repo/contracts";
import { agentAnswerSpec } from "../src/features/agent/generative/spec";

const CHUNK_ID = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const INVENTED_ID = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";

function document(overrides: Record<string, unknown> = {}): AgentEvidence["documents"][number] {
  return {
    chunkId: CHUNK_ID,
    title: "PARACETAMOL 500 mg comprimé",
    sectionHeading: "Posologie",
    sourceId: "ANPP_RCP",
    sourceName: "ANPP SmPC",
    sourceUrl: "https://example.test/anpp/paracetamol",
    authorityLevel: 1,
    authorityLabel: "Official Algerian",
    authorityOfficial: true,
    publicationDate: "2021-11-29",
    collectedAt: "2026-11-21",
    citationStamp: "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21",
    excerpt: "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    content: "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    excerptTruncated: false,
    cited: true,
    searchIndex: 0,
    rank: 0,
    ...overrides,
  };
}

function interactionRow(overrides: Record<string, unknown> = {}) {
  return {
    pairKey: "ASPIRINE|WARFARINE",
    a: "Aspirine",
    b: "Warfarine",
    severity: "Association déconseillée",
    severityRank: 2,
    severityLabels: ["Association déconseillée", "Majorée"],
    riskText: "Risque hémorragique majoré.",
    sourcePages: [29],
    sourceId: "ANSM-TH",
    sourceUrl: "https://example.test/ansm/thesaurus",
    edition: "2026",
    ...overrides,
  };
}

function interactionLookup(overrides: Record<string, unknown> = {}) {
  return {
    a: "Aspirine",
    b: "Warfarine",
    interactions: [interactionRow()],
    total: 1,
    truncated: false,
    disclaimer: "Thesaurus data for information only; clinical judgement remains.",
    absenceNotice: "A pair not listed is not a proof of absence of interaction.",
    noListedInteraction: false,
    ...overrides,
  };
}

function registryLookup(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

function evidence(overrides: Partial<AgentEvidence> = {}): AgentEvidence {
  return {
    searchCount: 1,
    graphBuildId: null,
    thesaurusEdition: null,
    documents: [document()],
    conflicts: [],
    citedChunkIds: [CHUNK_ID],
    unknownCitations: [],
    unsupportedNumbers: [],
    registryLookups: [],
    interactionLookups: [],
    relations: [],
    ...overrides,
  };
}

function childTypes(spec: AgentUiSpec): string[] {
  const root = spec.elements[spec.root];
  return (root?.children ?? []).map((key) => spec.elements[key]?.type ?? "missing");
}

function findType(spec: AgentUiSpec, type: string): Record<string, unknown> | null {
  for (const element of Object.values(spec.elements)) {
    if (element.type === type) return element.props;
  }
  return null;
}

describe("parseAgentAnswer", () => {
  it("splits the imposed English answer into its four parts", () => {
    const parsed = parseAgentAnswer(
      [
        "**(a) Short answer.** 270 mg per dose.",
        "**(b) Explanation.** For an 18 kg child.",
        "**(c) Sources.** [chunk-1] ANPP SmPC.",
        "**(d) Confidence and limits.** High confidence.",
      ].join("\n"),
    );

    expect(parsed.preamble).toBe("");
    expect(parsed.sections.get("a")).toContain("270 mg");
    expect(parsed.sections.get("b")).toContain("18 kg");
    expect(parsed.sections.get("c")).toContain("chunk-1");
    expect(parsed.sections.get("d")).toContain("High confidence");
  });

  it("keeps the letters while the labels are localized", () => {
    const french = parseAgentAnswer(
      [
        "**(a) Réponse courte.** 270 mg.",
        "**(b) Explication.** Chez l'enfant.",
        "**(d) Confiance et limites.** Élevée.",
      ].join("\n"),
    );
    const arabic = parseAgentAnswer(
      [
        "**(a) الإجابة المختصرة.** 270 ملغ.",
        "**(b) الشرح.** للطفل.",
        "**(d) الثقة والحدود.** عالية.",
      ].join("\n"),
    );

    expect([...french.sections.keys()]).toEqual(["a", "b", "d"]);
    expect([...arabic.sections.keys()]).toEqual(["a", "b", "d"]);
    expect(arabic.sections.get("a")).toContain("270");
  });

  it("keeps the preamble and appends a repeated marker instead of overwriting", () => {
    const parsed = parseAgentAnswer(
      ["Intro line.", "(a) First part.", "(a) Continued."].join("\n"),
    );

    expect(parsed.preamble).toBe("Intro line.");
    expect(parsed.sections.get("a")).toBe("First part.\n\nContinued.");
  });
});

describe("missingImposedSections", () => {
  const complete = [
    "**(a) Short answer.** 270 mg.",
    "**(b) Explanation.** For an 18 kg child.",
    "**(c) Sources.** [chunk-1] ANPP SmPC.",
    "**(d) Confidence and limits.** High.",
  ].join("\n");

  it("accepts a complete answer with localized labels", () => {
    expect(missingImposedSections(complete)).toEqual([]);
    expect(
      missingImposedSections(
        [
          "**(a) Réponse courte.** 270 mg.",
          "**(b) Explication.** Pour un enfant.",
          "**(c) Sources.** [chunk-1] ANPP.",
          "**(d) Confiance et limites.** Élevée.",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("names each absent part", () => {
    expect(missingImposedSections("**(a) Short answer.** 270 mg.")).toEqual(["b", "c", "d"]);
    expect(missingImposedSections("")).toEqual(["a", "b", "c", "d"]);
  });

  it("counts an empty part as missing", () => {
    const emptyC = complete.replace("**(c) Sources.** [chunk-1] ANPP SmPC.", "**(c) Sources.**");
    expect(missingImposedSections(emptyC)).toEqual(["c"]);
  });
});

describe("extractAnswerLinks", () => {
  it("deduplicates markdown and bare links and ignores code", () => {
    const links = extractAnswerLinks(
      [
        "See [ANSM](https://ansm.sante.fr/page) and https://ansm.sante.fr/page again.",
        "```",
        "https://example.test/not-a-citation",
        "```",
      ].join("\n"),
    );

    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ label: "ANSM", host: "ansm.sante.fr" });
  });
});

describe("buildAgentAnswerSpec", () => {
  it("returns null for an empty answer", () => {
    expect(buildAgentAnswerSpec({ text: "   ", evidence: null })).toBeNull();
  });

  it("composes the imposed parts with the source list and the limit notice", () => {
    const spec = buildAgentAnswerSpec({
      text: [
        "**(a) Short answer.** 270 mg.",
        "**(b) Explanation.** For an 18 kg child.",
        "**(c) Sources.** [chunk-1] ANPP SmPC.",
        "**(d) Confidence and limits.** High.",
      ].join("\n"),
      evidence: evidence(),
    });

    expect(spec).not.toBeNull();
    expect(childTypes(spec!)).toEqual([
      "AnswerSection",
      "AnswerSection",
      "SourceList",
      "AnswerSection",
      "LimitNotice",
    ]);
    expect(findType(spec!, "SourceList")).toMatchObject({
      documents: [{ chunkId: CHUNK_ID }],
      graphBuildId: null,
      thesaurusEdition: null,
    });
  });

  it("carries the graph build and Thesaurus edition into the source list", () => {
    const spec = buildAgentAnswerSpec({
      text: ["**(a) Short answer.** x.", "**(c) Sources.** [chunk-1] ANPP SmPC."].join("\n"),
      evidence: evidence({ graphBuildId: "build-abc", thesaurusEdition: "2026" }),
    });

    expect(findType(spec!, "SourceList")).toMatchObject({
      graphBuildId: "build-abc",
      thesaurusEdition: "2026",
    });
  });

  it("keeps the model's own source lines when no structured source exists", () => {
    const spec = buildAgentAnswerSpec({
      text: ["**(a) Short answer.** 270 mg.", "**(c) Sources.** ANPP SmPC."].join("\n"),
      evidence: null,
    });

    expect(childTypes(spec!)).toContain("AnswerSection");
    expect(childTypes(spec!)).not.toContain("SourceList");
    const sections = Object.values(spec!.elements).filter(
      (element) => element.type === "AnswerSection",
    );
    expect(sections.some((element) => element.props.section === "sources")).toBe(true);
  });

  it("renders links without evidence and marks the source gap when there is nothing", () => {
    const linked = buildAgentAnswerSpec({
      text: "Answer with [a link](https://example.test/page).",
      evidence: null,
      links: [{ label: "a link", url: "https://example.test/page", host: "example.test" }],
    });
    const gap = buildAgentAnswerSpec({
      text: "Answer with no source.",
      evidence: evidence({ documents: [], citedChunkIds: [] }),
    });

    expect(findType(linked!, "SourceList")).toMatchObject({
      links: [{ url: "https://example.test/page" }],
    });
    expect(findType(gap!, "SourceGapNotice")).toMatchObject({ searched: true });
  });

  it("adds an interaction alert for listed rows and an absence block only with a notice", () => {
    const withRows = buildAgentAnswerSpec({
      text: "**(a) Short answer.** Avoid the pair.",
      evidence: evidence({ documents: [], interactionLookups: [interactionLookup()] }),
    });
    const absence = buildAgentAnswerSpec({
      text: "**(a) Short answer.** Not listed.",
      evidence: evidence({
        documents: [],
        interactionLookups: [
          interactionLookup({
            interactions: [],
            noListedInteraction: true,
            total: 0,
          }),
        ],
      }),
    });
    const silent = buildAgentAnswerSpec({
      text: "**(a) Short answer.** Not listed.",
      evidence: evidence({
        documents: [],
        interactionLookups: [interactionLookup({ interactions: [], total: 0 })],
      }),
    });

    expect(childTypes(withRows!)).toContain("InteractionAlert");
    expect(findType(withRows!, "InteractionAlert")).toMatchObject({
      interactions: [{ sourcePages: [29] }],
    });
    expect(childTypes(absence!)).toContain("InteractionAbsence");
    expect(childTypes(silent!)).not.toContain("InteractionAbsence");
  });

  it("adds the register identity when products were returned", () => {
    const spec = buildAgentAnswerSpec({
      text: "**(a) Short answer.** Registered.",
      evidence: evidence({ documents: [], registryLookups: [registryLookup()] }),
    });

    expect(findType(spec!, "MedicineIdentity")).toMatchObject({
      products: [{ registrationNumber: "135/01" }],
      truncated: true,
    });
  });

  it("is deterministic for the same input", () => {
    const input = {
      text: "**(a) Short answer.** 270 mg.\n**(d) Confidence and limits.** High.",
      evidence: evidence(),
    };
    expect(JSON.stringify(buildAgentAnswerSpec(input))).toBe(
      JSON.stringify(buildAgentAnswerSpec(input)),
    );
  });

  it("composes only the safety blocks for the fallback", () => {
    const spec = buildAgentSafetySpec(
      evidence({
        documents: [],
        interactionLookups: [interactionLookup()],
        registryLookups: [registryLookup()],
      }),
    );

    expect(childTypes(spec!)).toEqual(["InteractionAlert", "MedicineIdentity"]);
    expect(buildAgentSafetySpec(null)).toBeNull();
    expect(buildAgentSafetySpec(evidence({ documents: [] }))).toBeNull();
  });

  it("keeps the grounding alert in the full spec and the safety fallback", () => {
    const blocked = evidence({
      documents: [],
      unknownCitations: [INVENTED_ID],
      unsupportedNumbers: ["500"],
    });

    const full = buildAgentAnswerSpec({
      text: "**(a) Short answer.** 500 mg.",
      evidence: blocked,
    });
    expect(findType(full!, "GroundingAlert")).toMatchObject({
      unknownCitations: [INVENTED_ID],
      unsupportedNumbers: ["500"],
    });

    const safety = buildAgentSafetySpec(blocked);
    expect(childTypes(safety!)).toEqual(["GroundingAlert"]);
    expect(findType(safety!, "GroundingAlert")).toMatchObject({
      unknownCitations: [INVENTED_ID],
      unsupportedNumbers: ["500"],
    });
  });

  it("keeps an injected string as a section body, never as a block type", () => {
    const injected = "<script>alert(1)</script><img src=x onerror=alert(2)>";
    const spec = buildAgentAnswerSpec({
      text: `**(a) Short answer.** ${injected}`,
      evidence: null,
    });

    const types = Object.values(spec!.elements).map((element) => element.type);
    expect(types.every((type) => (AGENT_UI_BLOCK_TYPES as readonly string[]).includes(type))).toBe(
      true,
    );
    expect(types).not.toContain("Html");
    const section = Object.values(spec!.elements).find(
      (element) => element.type === "AnswerSection",
    );
    expect(section?.props.body).toContain("<script>");
  });
});

describe("validateAgentAnswerSpec", () => {
  it("accepts every spec the builder produces from consistent data", () => {
    const spec = buildAgentAnswerSpec({
      text: [
        "**(a) Short answer.** 270 mg.",
        "**(b) Explanation.** For an 18 kg child.",
        "**(d) Confidence and limits.** High.",
      ].join("\n"),
      evidence: evidence(),
    });

    expect(validateAgentAnswerSpec(spec!, evidence())).toEqual({ ok: true, issues: [] });
  });

  it("rejects a block outside the closed vocabulary", () => {
    const spec = {
      root: "root",
      elements: {
        root: {
          type: "Html",
          props: { html: "<b>x</b>" },
          children: [],
        },
      },
    } as unknown as AgentUiSpec;

    const result = validateAgentAnswerSpec(spec, null);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("unknown-block");
  });

  it("rejects a forbidden prop name anywhere in the tree", () => {
    const spec = buildAgentAnswerSpec({ text: "**(a) Short answer.** x.", evidence: null })!;
    const section = Object.values(spec.elements).find(
      (element) => element.type === "AnswerSection",
    )!;
    (section.props as Record<string, unknown>).dangerouslySetInnerHTML = { __html: "<b>x</b>" };

    const result = validateAgentAnswerSpec(spec, null);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("forbidden-prop");
  });

  it("rejects a source row the search never returned", () => {
    const spec = buildAgentAnswerSpec({
      text: "**(a) Short answer.** x.",
      evidence: evidence(),
    })!;
    const list = Object.values(spec.elements).find((element) => element.type === "SourceList")!;
    (list.props as { documents: { chunkId: string }[] }).documents[0]!.chunkId = INVENTED_ID;

    const result = validateAgentAnswerSpec(spec, evidence());
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("citation-unknown");
  });

  it("rejects an interaction rank outside the four ANSM levels", () => {
    const spec = buildAgentAnswerSpec({
      text: "**(a) Short answer.** x.",
      evidence: evidence({ documents: [], interactionLookups: [interactionLookup()] }),
    })!;
    const alert = Object.values(spec.elements).find(
      (element) => element.type === "InteractionAlert",
    )!;
    (alert.props as { interactions: { severityRank: number }[] }).interactions[0]!.severityRank = 5;

    const result = validateAgentAnswerSpec(spec, evidence());
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("interaction-rank");
  });

  it("rejects an absence block with no absence notice", () => {
    const spec = buildAgentAnswerSpec({
      text: "**(a) Short answer.** x.",
      evidence: evidence({
        documents: [],
        interactionLookups: [
          interactionLookup({ interactions: [], noListedInteraction: true, total: 0 }),
        ],
      }),
    })!;
    const absence = Object.values(spec.elements).find(
      (element) => element.type === "InteractionAbsence",
    )!;
    (absence.props as Record<string, unknown>).absenceNotice = "";

    const result = validateAgentAnswerSpec(spec, evidence());
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("absence-notice");
  });

  it("rejects a missing child and a repeated reference", () => {
    const missing = {
      root: "root",
      elements: {
        root: { type: "AnswerStack", props: {}, children: ["gone"] },
      },
    } as unknown as AgentUiSpec;
    const repeated = {
      root: "root",
      elements: {
        root: { type: "AnswerStack", props: {}, children: ["limit"] },
        limit: { type: "LimitNotice", props: {}, children: [] },
      },
    } as unknown as AgentUiSpec;
    repeated.elements.root!.children.push("limit");

    expect(validateAgentAnswerSpec(missing, null).issues.map((issue) => issue.code)).toContain(
      "missing-child",
    );
    expect(validateAgentAnswerSpec(repeated, null).issues.map((issue) => issue.code)).toContain(
      "repeated-child",
    );
  });
});

describe("agentAnswerSpec gate", () => {
  it("returns a renderable spec for a valid answer", () => {
    const spec = agentAnswerSpec({
      text: "**(a) Short answer.** 270 mg.",
      evidence: evidence(),
    });

    expect(spec).not.toBeNull();
    expect(spec?.root).toBe("stack");
  });

  it("returns null when the catalog bounds reject the tree", () => {
    const text = `**(a) Short answer.** ${"x".repeat(25_000)}`;
    expect(agentAnswerSpec({ text, evidence: null })).toBeNull();
  });
});
