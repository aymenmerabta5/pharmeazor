import { describe, expect, it } from "bun:test";
import {
  REASONING_VERDICTS,
  REASONING_VERDICT_IDS,
  evaluateReasoningConclusion,
  graphCommonEdgeProperties,
  graphCommonProperties,
  type EvidenceClaimInput,
  type GraphBatch,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
  type GraphPropertyValue,
  type MissingEvidenceDetectionInput,
  type ReasoningConclusionInput,
  type ReasoningGraphPath,
  type ReasoningRegistryFactEvidence,
} from "@repo/modules/retrieval";

/**
 * The build identity recorded in the reasoning-scenario manifest
 * (`tooling/retrieval-lab/eval/reasoning-scenarios/manifest.json`).
 */
const BUILD = {
  buildId: "6225e7e1f401d3d2f5bd64398ba85666f97e9a469e88918689c00d719c45f8bd",
  artifactSha256: "e706aedcb777c70166bb820256bd6afb1775b34d75c07bc8ce69623de7e19ee4",
} as const;

/** Real DOLIPRANE product id from RS-01/RS-02/RS-05. */
const PRODUCT_KEY = "c8d2066067e6582f4e624b739021c1c1";
const PRODUCT_ID = `product:${PRODUCT_KEY}`;
const MEDICINE_ID = "MED001";

function node(
  label: GraphNodeLabel,
  id: string,
  properties: Record<string, GraphPropertyValue>,
): GraphNode {
  return {
    id,
    label,
    properties: {
      ...graphCommonProperties(id, label, []),
      ...properties,
    },
  };
}

function edge(
  type: GraphEdgeType,
  from: GraphNode,
  to: GraphNode,
  properties: Record<string, GraphPropertyValue> = {},
): GraphEdge {
  return {
    type,
    from: from.id,
    to: to.id,
    fromLabel: from.label,
    toLabel: to.label,
    properties: {
      ...graphCommonEdgeProperties(),
      ...properties,
    },
  };
}

function registryGraph(sourceId: string, authorityLevel: number) {
  const medicine = node("MedicineGroup", "med:MED001", {
    medicineId: MEDICINE_ID,
    medicineIds: [MEDICINE_ID],
  });
  const product = node("MedicinalProduct", PRODUCT_ID, {
    productKey: PRODUCT_KEY,
    registrationNumber: "201/03 B 007/00/24",
    brand: "DOLIPRANE",
    dosage: "100MG",
    registrationStatus: "registered",
    medicineIds: [MEDICINE_ID],
  });
  const source = node("Source", `source:${sourceId}`, {
    sourceId,
    name: sourceId,
    authorityLevel,
  });
  const hasProduct = edge("HAS_PRODUCT", medicine, product);
  const registeredIn = edge("REGISTERED_IN", product, source, { status: "registered" });
  return { medicine, product, source, hasProduct, registeredIn };
}

function registryEvidence(sourceId: string, authorityLevel: number): ReasoningRegistryFactEvidence {
  const { medicine, product, source, hasProduct, registeredIn } = registryGraph(
    sourceId,
    authorityLevel,
  );
  return {
    kind: "registry_fact",
    graph: { nodes: [medicine, product, source], edges: [hasProduct, registeredIn] },
    build: BUILD,
    sourceId,
    productKey: PRODUCT_KEY,
  };
}

function claimFixture(overrides: Partial<EvidenceClaimInput> = {}): EvidenceClaimInput {
  return {
    claimId: "claim:rs-01-sanmsp",
    medicineId: MEDICINE_ID,
    sectionCode: "registration",
    field: "registrationStatus",
    value: "registered",
    source: {
      sourceId: "SANTE_MSP",
      sourceName: "SANTE_MSP",
      authorityLevel: 2,
      rowId: PRODUCT_KEY,
      observedAt: "2026-12-03T00:00:00.000Z",
    },
    lifecycle: {
      publicationState: "published",
      reviewState: "approved",
      observationState: "promoted",
    },
    evidence: [
      {
        evidenceId: "ev:rs-01-sanmsp",
        source: { sourceId: "SANTE_MSP", authorityLevel: 2, rowId: PRODUCT_KEY },
        evidence: registryEvidence("SANTE_MSP", 2),
      },
    ],
    ...overrides,
  };
}

/** The RS-05 synthetic counterpart claim (authority level 4, withdrawn). */
function conflictingClaim(overrides: Partial<EvidenceClaimInput> = {}): EvidenceClaimInput {
  return {
    claimId: "claim:rs-05-pharmnet",
    medicineId: MEDICINE_ID,
    sectionCode: "registration",
    field: "registrationStatus",
    value: "withdrawn",
    source: {
      sourceId: "PHARMNET_CATALOG",
      sourceName: "PHARMNET_CATALOG",
      authorityLevel: 4,
      rowId: "row:pharmnet-c8d20660",
      observedAt: "2026-12-02T00:00:00.000Z",
    },
    lifecycle: {
      publicationState: "published",
      reviewState: "approved",
      observationState: "promoted",
    },
    evidence: [
      {
        evidenceId: "ev:rs-05-pharmnet",
        source: {
          sourceId: "PHARMNET_CATALOG",
          authorityLevel: 4,
          rowId: "row:pharmnet-c8d20660",
        },
        evidence: registryEvidence("PHARMNET_CATALOG", 4),
      },
    ],
    ...overrides,
  };
}

function oneHopPath(): ReasoningGraphPath {
  const { medicine, product, hasProduct } = registryGraph("SANTE_MSP", 2);
  return { nodes: [medicine, product], edges: [hasProduct] };
}

function twoHopPath(): ReasoningGraphPath {
  const { medicine, product, hasProduct } = registryGraph("SANTE_MSP", 2);
  const substance = node("Substance", "substance:PARACETAMOL", {
    dci: "PARACETAMOL",
    dciNorm: "paracetamol",
  });
  const contains = edge("CONTAINS_SUBSTANCE", product, substance, {
    position: 1,
    role: "active",
    strength: "100MG",
  });
  return { nodes: [medicine, product, substance], edges: [hasProduct, contains] };
}

function publishedGraph(): GraphBatch {
  const { medicine, product, source, hasProduct, registeredIn } = registryGraph("SANTE_MSP", 2);
  return { nodes: [medicine, product, source], edges: [hasProduct, registeredIn] };
}

function absenceInput(
  partial: Partial<MissingEvidenceDetectionInput> = {},
): MissingEvidenceDetectionInput {
  return {
    request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID },
    graph: publishedGraph(),
    buildEdgeCounts: {},
    build: BUILD,
    ...partial,
  };
}

/** RS-01: a valid published one-hop path plus one complete claim. */
function supportedInput(question?: string): ReasoningConclusionInput {
  return {
    ...(question === undefined ? {} : { question }),
    path: oneHopPath(),
    claims: [claimFixture()],
  };
}

describe("evaluateReasoningConclusion — adopted verdict vocabulary", () => {
  it("declares exactly the twelve adopted labels in V-01…V-12 order", () => {
    expect(REASONING_VERDICTS).toEqual([
      "supported",
      "supported_truncated",
      "not_recorded",
      "ambiguous_entity",
      "ambiguous_dossier",
      "multi_membership",
      "conflict",
      "excluded_unpublished",
      "disallowed_relationship",
      "no_meaningful_path",
      "unsupported_depth",
      "invalid_citation",
    ]);
    expect(REASONING_VERDICT_IDS).toEqual([
      "V-01",
      "V-02",
      "V-03",
      "V-04",
      "V-05",
      "V-06",
      "V-07",
      "V-08",
      "V-09",
      "V-10",
      "V-11",
      "V-12",
    ]);
    expect(REASONING_VERDICTS).toHaveLength(REASONING_VERDICT_IDS.length);
  });
});

describe("evaluateReasoningConclusion — supported (R-01)", () => {
  it("assigns V-01 for a complete published one-hop path with verified provenance", () => {
    const input = supportedInput("Is DOLIPRANE 100 mg in dossier MED001?");
    const result = evaluateReasoningConclusion(input);

    expect(result.verdict).toBe("supported");
    expect(result.verdictId).toBe("V-01");
    expect(result.abstained).toBe(false);
    expect(result.appliedRule).toBe("R-01");
    expect(result.reasonCode).toBeNull();
    expect(result.pathValidation?.valid).toBe(true);
    expect(result.pathValidation?.steps).toHaveLength(1);
    expect(result.evidence.counts.completeEvidence).toBe(1);
    expect(result.evidence.counts.conflicts).toBe(0);
    expect(result.question).toBe("Is DOLIPRANE 100 mg in dossier MED001?");
    expect(result.input).toBe(input);
  });

  it("assigns V-01 for the RS-02 two-hop composition path", () => {
    const result = evaluateReasoningConclusion({
      path: twoHopPath(),
      claims: [claimFixture()],
    });

    expect(result.verdict).toBe("supported");
    expect(result.pathValidation?.depth).toBe(2);
    expect(result.pathValidation?.steps).toHaveLength(2);
  });

  it("is deterministic: repeated runs over the same input produce identical conclusions", () => {
    const input = supportedInput("Is DOLIPRANE 100 mg in dossier MED001?");
    const runs = [
      evaluateReasoningConclusion(input),
      evaluateReasoningConclusion(input),
      evaluateReasoningConclusion(input),
      evaluateReasoningConclusion(input),
      evaluateReasoningConclusion(input),
    ];

    const first = JSON.stringify(runs[0]);
    for (const run of runs) {
      expect(JSON.stringify(run)).toBe(first);
      expect(run.verdict).toBe("supported");
      expect(run.abstained).toBe(false);
    }

    // A separately rebuilt, structurally identical input converges on the
    // same conclusion, so reproducibility does not depend on object
    // identity.
    const rebuilt = evaluateReasoningConclusion(
      supportedInput("Is DOLIPRANE 100 mg in dossier MED001?"),
    );
    expect(JSON.stringify(rebuilt)).toBe(first);
  });

  it("is deterministic for the conflict and abstention branches too", () => {
    const conflictInput: ReasoningConclusionInput = {
      claims: [claimFixture(), conflictingClaim()],
    };
    const conflictRuns = [
      evaluateReasoningConclusion(conflictInput),
      evaluateReasoningConclusion(conflictInput),
      evaluateReasoningConclusion(conflictInput),
    ];
    expect(conflictRuns.every((run) => run.verdict === "conflict")).toBe(true);
    expect(JSON.stringify(conflictRuns[1])).toBe(JSON.stringify(conflictRuns[0]));
    expect(JSON.stringify(conflictRuns[2])).toBe(JSON.stringify(conflictRuns[0]));

    const abstainInput: ReasoningConclusionInput = { claims: [claimFixture({ evidence: [] })] };
    const abstainRuns = [
      evaluateReasoningConclusion(abstainInput),
      evaluateReasoningConclusion(abstainInput),
    ];
    expect(abstainRuns.every((run) => run.abstained)).toBe(true);
    expect(JSON.stringify(abstainRuns[1])).toBe(JSON.stringify(abstainRuns[0]));
  });

  it("does not let a conflict produce a supported conclusion even with a valid path", () => {
    const result = evaluateReasoningConclusion({
      path: oneHopPath(),
      claims: [claimFixture(), conflictingClaim()],
    });

    expect(result.verdict).toBe("conflict");
    expect(result.verdictId).toBe("V-07");
    expect(result.appliedRule).toBe("R-12");
    expect(result.evidence.conflicts).toHaveLength(1);
    expect(result.evidence.conflicts[0]?.winner).toBeNull();
    expect(result.evidence.conflicts[0]?.resolution).toBeNull();
  });

  it("does not conclude supported when one claim of the basis is incomplete", () => {
    const result = evaluateReasoningConclusion({
      path: oneHopPath(),
      claims: [
        claimFixture(),
        claimFixture({
          claimId: "claim:no-build",
          evidence: [
            {
              evidenceId: "ev:no-build",
              source: { sourceId: "SANTE_MSP", authorityLevel: 2, rowId: PRODUCT_KEY },
              evidence: { ...registryEvidence("SANTE_MSP", 2), build: {} },
            },
          ],
        }),
      ],
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("insufficient");
  });
});

describe("evaluateReasoningConclusion — not recorded (R-02, R-11)", () => {
  it("assigns V-03 with RC-01 when the build emits no edge of the type", () => {
    const result = evaluateReasoningConclusion({
      question: "What route is recorded for DOLIPRANE 100 mg?",
      claims: [],
      absence: absenceInput({ buildEdgeCounts: { HAS_ROUTE: 0 } }),
    });

    expect(result.verdict).toBe("not_recorded");
    expect(result.verdictId).toBe("V-03");
    expect(result.appliedRule).toBe("R-02");
    expect(result.reasonCode).toBe("edge_type_unpopulated");
    expect(result.message).toContain("not recorded");
    expect(result.message).toContain("not a negative fact");
    expect(result.absence?.matched).toEqual([]);
  });

  it("assigns V-03 with RC-02 when the type is populated but the edge is absent", () => {
    const result = evaluateReasoningConclusion({
      claims: [],
      absence: absenceInput({ buildEdgeCounts: { HAS_ROUTE: 5 } }),
    });

    expect(result.verdict).toBe("not_recorded");
    expect(result.reasonCode).toBe("edge_not_present");
  });

  it("refuses an absence conclusion without the R-02 build identity", () => {
    const result = evaluateReasoningConclusion({
      claims: [],
      absence: absenceInput({ buildEdgeCounts: { HAS_ROUTE: 0 }, build: undefined }),
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("build identity");
  });

  it("abstains when the absence check cannot decide", () => {
    const result = evaluateReasoningConclusion({
      claims: [],
      absence: absenceInput({ buildEdgeCounts: {} }),
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("missing_build_edge_count");
  });
});

describe("evaluateReasoningConclusion — excluded unpublished (V-08)", () => {
  it("assigns V-08 with RC-03 from the absence detector without leaking content", () => {
    const graph = publishedGraph();
    const { product } = registryGraph("SANTE_MSP", 2);
    const therapeuticClass = node("TherapeuticClass", "class:N02BE01", { code: "N02BE01" });
    const unpublished = edge("CLASSIFIED_AS", product, therapeuticClass, {
      publicationState: "unpublished",
      leakedProperty: "LEAK_ME",
    });

    const result = evaluateReasoningConclusion({
      question: "Is ACTIFED classified as N02BE01?",
      claims: [],
      absence: {
        request: { edgeType: "CLASSIFIED_AS", from: PRODUCT_ID, to: "class:N02BE01" },
        graph: {
          nodes: [...graph.nodes, therapeuticClass],
          edges: [...graph.edges, unpublished],
        },
        buildEdgeCounts: { CLASSIFIED_AS: 1 },
        build: BUILD,
      },
    });

    expect(result.verdict).toBe("excluded_unpublished");
    expect(result.verdictId).toBe("V-08");
    expect(result.appliedRule).toBe("R-11");
    expect(result.reasonCode).toBe("filtered_by_publication_gate");
    expect(result.absence?.filteredCount).toBe(1);
    // The derived surface never carries the unpublished properties; the
    // preserved input is the caller's own submission.
    expect(result.message).not.toContain("LEAK_ME");
    expect(JSON.stringify(result.absence?.issues)).not.toContain("LEAK_ME");
    expect(JSON.stringify(result.absence?.matched)).not.toContain("LEAK_ME");
  });

  it("assigns V-08 with RC-03 from a path whose edge fails the gate", () => {
    const { product } = registryGraph("SANTE_MSP", 2);
    const therapeuticClass = node("TherapeuticClass", "class:N02BE01", { code: "N02BE01" });
    const unpublished = edge("CLASSIFIED_AS", product, therapeuticClass, {
      publicationState: "unpublished",
    });

    const result = evaluateReasoningConclusion({
      claims: [claimFixture()],
      path: { nodes: [product, therapeuticClass], edges: [unpublished] },
    });

    expect(result.verdict).toBe("excluded_unpublished");
    expect(result.appliedRule).toBe("R-07");
    expect(result.reasonCode).toBe("filtered_by_publication_gate");
    expect(result.abstained).toBe(false);
  });

  it("assigns V-08 when every asserted claim fails the gate", () => {
    const result = evaluateReasoningConclusion({
      claims: [
        claimFixture({
          lifecycle: {
            publicationState: "unpublished",
            reviewState: "pending",
            observationState: "quarantined",
          },
        }),
      ],
    });

    expect(result.verdict).toBe("excluded_unpublished");
    expect(result.appliedRule).toBe("R-11");
    expect(result.reasonCode).toBe("filtered_by_publication_gate");
    expect(result.evidence.claims[0]?.verdict).toBe("excluded_unpublished");
  });

  it("abstains on a basis that mixes a gate-excluded claim with a usable claim", () => {
    const result = evaluateReasoningConclusion({
      claims: [
        claimFixture(),
        claimFixture({
          claimId: "claim:unpublished",
          lifecycle: {
            publicationState: "unpublished",
            reviewState: "pending",
            observationState: "quarantined",
          },
        }),
      ],
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("V-08");
  });
});

describe("evaluateReasoningConclusion — path verdicts (R-07)", () => {
  it("assigns V-09 with RC-04 for a disallowed reverse traversal", () => {
    const { product, source, registeredIn } = registryGraph("SANTE_MSP", 2);
    const result = evaluateReasoningConclusion({
      claims: [claimFixture()],
      path: { nodes: [source, product], edges: [registeredIn] },
    });

    expect(result.verdict).toBe("disallowed_relationship");
    expect(result.verdictId).toBe("V-09");
    expect(result.appliedRule).toBe("R-07");
    expect(result.reasonCode).toBe("edge_type_not_allowed");
  });

  it("assigns V-11 for a path beyond the approved depth", () => {
    const { medicine, product, hasProduct } = registryGraph("SANTE_MSP", 2);
    const substance = node("Substance", "substance:PARACETAMOL", {
      dci: "PARACETAMOL",
      dciNorm: "paracetamol",
    });
    const contains = edge("CONTAINS_SUBSTANCE", product, substance, {
      position: 1,
      role: "active",
      strength: "100MG",
    });
    const secondProduct = node("MedicinalProduct", "product:efferalgan", {
      productKey: "642857c51f103fed34d3fe4f1b93fe12",
      registrationNumber: "201/03 B 007/00/25",
      brand: "EFFERALGAN",
      registrationStatus: "registered",
      medicineIds: [MEDICINE_ID],
    });
    const secondMembership = edge("HAS_PRODUCT", medicine, secondProduct);
    const secondSubstance = node("Substance", "substance:IBUPROFEN", {
      dci: "IBUPROFEN",
      dciNorm: "ibuprofen",
    });
    const secondContains = edge("CONTAINS_SUBSTANCE", secondProduct, secondSubstance);
    const thirdProduct = node("MedicinalProduct", "product:third", {
      productKey: "third",
      registrationNumber: "333/03 B 003/23",
      brand: "THIRD",
      registrationStatus: "registered",
      medicineIds: [MEDICINE_ID],
    });
    const thirdContains = edge("CONTAINS_SUBSTANCE", thirdProduct, secondSubstance);

    // Five allowlist-conforming steps; the depth clause is what fails.
    const result = evaluateReasoningConclusion({
      claims: [claimFixture()],
      path: {
        nodes: [substance, product, medicine, secondProduct, secondSubstance, thirdProduct],
        edges: [contains, hasProduct, secondMembership, secondContains, thirdContains],
      },
    });

    expect(result.verdict).toBe("unsupported_depth");
    expect(result.verdictId).toBe("V-11");
    expect(result.appliedRule).toBe("R-07");
    expect(result.reasonCode).toBeNull();
  });

  it("abstains on a structural path defect, which no adopted label covers", () => {
    const { medicine, product, hasProduct } = registryGraph("SANTE_MSP", 2);
    const mislabeled: GraphEdge = {
      ...hasProduct,
      fromLabel: "Substance",
    };

    const result = evaluateReasoningConclusion({
      claims: [claimFixture()],
      path: { nodes: [medicine, product], edges: [mislabeled] },
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.appliedRule).toBe("R-13");
    expect(result.pathValidation?.failure?.code).toBe("label-mismatch");
  });
});

describe("evaluateReasoningConclusion — abstention (R-13)", () => {
  it("abstains with no invented label when nothing was supplied", () => {
    const result = evaluateReasoningConclusion({ claims: [] });

    expect(result.verdict).toBeNull();
    expect(result.verdictId).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.appliedRule).toBe("R-13");
    expect(result.message).toContain("nothing to conclude");
  });

  it("abstains on incomplete evidence and keeps the issues in the trace", () => {
    const result = evaluateReasoningConclusion({
      claims: [
        claimFixture({
          evidence: [
            {
              evidenceId: "ev:no-build",
              source: { sourceId: "SANTE_MSP", authorityLevel: 2, rowId: PRODUCT_KEY },
              evidence: { ...registryEvidence("SANTE_MSP", 2), build: {} },
            },
          ],
        }),
      ],
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("missing_build_identity");
    expect(result.evidence.issues.length).toBeGreaterThan(0);
    expect(result.evidence.counts.incompleteEvidence).toBe(1);
  });

  it("abstains on a claim whose publication cannot be verified", () => {
    const result = evaluateReasoningConclusion({
      claims: [claimFixture({ lifecycle: {} })],
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.evidence.issues.some((issue) => issue.code === "missing_publication_state")).toBe(
      true,
    );
  });

  it("abstains on a disagreement blocked by incomplete provenance", () => {
    const result = evaluateReasoningConclusion({
      claims: [
        claimFixture(),
        conflictingClaim({
          source: {
            sourceId: "PHARMNET_CATALOG",
            sourceName: "PHARMNET_CATALOG",
            authorityLevel: 4,
          },
        }),
      ],
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.evidence.blockedConflicts).toHaveLength(1);
    expect(result.message).toContain("conflict review");
  });

  it("abstains on complete claims without a validated path", () => {
    const result = evaluateReasoningConclusion({ claims: [claimFixture()] });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("R-01");
    expect(result.pathValidation).toBeNull();
  });

  it("abstains when the requested edge is recorded but no claim asserts a value", () => {
    const result = evaluateReasoningConclusion({
      claims: [],
      absence: absenceInput({
        request: { edgeType: "HAS_PRODUCT", from: "med:MED001", to: PRODUCT_ID },
        buildEdgeCounts: { HAS_PRODUCT: 1 },
      }),
    });

    expect(result.verdict).toBeNull();
    expect(result.abstained).toBe(true);
    expect(result.message).toContain("recorded in the published graph");
    expect(result.absence?.matched).toHaveLength(1);
  });

  it("concludes supported when the recorded edge carries a complete claim and path", () => {
    const result = evaluateReasoningConclusion({
      path: oneHopPath(),
      claims: [claimFixture()],
      absence: absenceInput({
        request: { edgeType: "HAS_PRODUCT", from: "med:MED001", to: PRODUCT_ID },
        buildEdgeCounts: { HAS_PRODUCT: 1 },
      }),
    });

    expect(result.verdict).toBe("supported");
    expect(result.absence?.found).toBe(true);
  });
});

describe("evaluateReasoningConclusion — trace preservation", () => {
  it("keeps the question, the inputs and the validated trace unchanged", () => {
    const path = oneHopPath();
    const claims = [claimFixture()] as const;
    const input: ReasoningConclusionInput = {
      question: "Is DOLIPRANE 100 mg in dossier MED001?",
      path,
      claims,
    };
    const result = evaluateReasoningConclusion(input);

    expect(result.input).toBe(input);
    expect(result.question).toBe("Is DOLIPRANE 100 mg in dossier MED001?");
    expect(result.pathValidation?.path).toBe(path);
    expect(result.evidence.input).toBe(claims);
    expect(result.evidence.claims[0]?.input).toBe(claims[0]);
    expect(result.evidence.claims[0]?.evidence[0]?.input).toBe(claims[0].evidence[0]);
  });

  it("adds no clock or random source: the same input is byte-reproducible", () => {
    const input = supportedInput();
    const first = evaluateReasoningConclusion(input);
    const second = evaluateReasoningConclusion(input);

    // Byte equality across runs is the proof: any clock, counter or random
    // source would break it. The only timestamps in the payload are the
    // fixture's own observation dates, which are input data.
    const serialized = JSON.stringify(first);
    expect(serialized).toBe(JSON.stringify(second));
    expect(first.verdict).toBe("supported");
    expect(second.verdict).toBe("supported");
    expect(first.evidence.counts.claims).toBe(1);
  });
});
