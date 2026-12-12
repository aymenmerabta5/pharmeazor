import { describe, expect, it } from "bun:test";
import {
  EVIDENCE_VALIDATION_STATUSES,
  REASONING_REASON_CODES,
  auditReasoningEvidenceClaims,
  detectMissingReasoningEvidence,
  graphCommonEdgeProperties,
  graphCommonProperties,
  sha256,
  type EvidenceClaimInput,
  type EvidenceItemInput,
  type GraphBatch,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
  type GraphPropertyValue,
  type MissingEvidenceDetectionInput,
  type ReasoningRegistryFactEvidence,
  type ReasoningTextSpanEvidence,
} from "@repo/modules/retrieval";
import { readSyntheticScenarioFixture } from "./reasoning-synthetic-fixtures";

/**
 * The build identity recorded in the reasoning-scenario manifest
 * (`tooling/rules/eval/reasoning-scenarios/manifest.json`).
 */
const BUILD = {
  buildId: "6225e7e1f401d3d2f5bd64398ba85666f97e9a469e88918689c00d719c45f8bd",
  artifactSha256: "e706aedcb777c70166bb820256bd6afb1775b34d75c07bc8ce69623de7e19ee4",
} as const;

/** Real DOLIPRANE product id from RS-01/RS-05. */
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
    claimId: "claim:rs-05-sanmsp",
    medicineId: MEDICINE_ID,
    sectionCode: "registration",
    field: "registrationStatus",
    value: "registered",
    source: {
      sourceId: "SANTE_MSP",
      sourceName: "SANTE_MSP",
      authorityLevel: 1,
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
        evidenceId: "ev:rs-05-sanmsp",
        source: { sourceId: "SANTE_MSP", authorityLevel: 1, rowId: PRODUCT_KEY },
        evidence: registryEvidence("SANTE_MSP", 1),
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

const QUOTE = "Paracétamol";

function textSpanEvidence(
  overrides: {
    readonly fields?: Partial<ReasoningTextSpanEvidence["evidence"]>;
    readonly attachment?: ReasoningTextSpanEvidence["attachment"] | null;
  } = {},
): ReasoningTextSpanEvidence {
  const { product } = registryGraph("SANTE_MSP", 1);
  const attachment =
    overrides.attachment === undefined
      ? { id: product.id, properties: product.properties }
      : overrides.attachment;

  return {
    kind: "text_span",
    evidence: {
      artifactId: "artifact:doliprane-rcp",
      quote: QUOTE,
      localStart: 0,
      localEnd: QUOTE.length,
      documentStart: 120,
      documentEnd: 120 + QUOTE.length,
      quoteSha256: sha256(QUOTE),
      ...overrides.fields,
    },
    ...(attachment === null ? {} : { attachment }),
  };
}

function publishedGraph(): GraphBatch {
  const { medicine, product, source, hasProduct, registeredIn } = registryGraph("SANTE_MSP", 1);
  return { nodes: [medicine, product, source], edges: [hasProduct, registeredIn] };
}

function detect(
  partial: Partial<MissingEvidenceDetectionInput>,
): ReturnType<typeof detectMissingReasoningEvidence> {
  return detectMissingReasoningEvidence({
    request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID },
    graph: publishedGraph(),
    buildEdgeCounts: {},
    ...partial,
  });
}

describe("auditReasoningEvidenceClaims — adopted vocabulary", () => {
  it("declares exactly the four adopted reason codes RC-01…RC-04", () => {
    expect(REASONING_REASON_CODES).toEqual([
      "edge_type_unpopulated",
      "edge_not_present",
      "filtered_by_publication_gate",
      "edge_type_not_allowed",
    ]);
  });

  it("declares the five validation statuses and keeps them separate from verdicts", () => {
    expect(EVIDENCE_VALIDATION_STATUSES).toEqual([
      "complete",
      "incomplete",
      "unverifiable",
      "excluded",
      "missing",
    ]);
  });
});

describe("auditReasoningEvidenceClaims — missing evidence (R-11)", () => {
  it("reports a claim without evidence as missing, never as a negative fact", () => {
    const claim = claimFixture({ evidence: [] });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.valid).toBe(false);
    expect(result.counts.claimsMissingEvidence).toBe(1);
    expect(result.claims[0]?.status).toBe("missing");
    const missing = result.claims[0]?.issues.find((issue) => issue.code === "missing_evidence");
    expect(missing).toBeDefined();
    expect(missing?.category).toBe("missing");
    expect(missing?.verdict).toBeNull();
    expect(missing?.message).toContain("not a negative fact");
    expect(result.conflicts).toEqual([]);
    expect(result.blockedConflicts).toEqual([]);
  });

  it("reports V-03 with RC-01 when the build emits no edge of the requested type", () => {
    const result = detect({
      request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID },
      buildEdgeCounts: { HAS_ROUTE: 0 },
    });

    expect(result.found).toBe(false);
    expect(result.verdict).toBe("not_recorded");
    expect(result.reasonCode).toBe("edge_type_unpopulated");
    expect(result.matched).toEqual([]);
    const issue = result.issues.find((entry) => entry.code === "edge_type_unpopulated");
    expect(issue).toBeDefined();
    expect(issue?.message).toContain("not recorded");
    expect(result.issues.some((entry) => entry.code === "edge_not_present")).toBe(false);
  });

  it("reports V-03 with RC-02 when the type is populated but the edge does not exist", () => {
    const result = detect({
      request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID },
      buildEdgeCounts: { HAS_ROUTE: 5 },
    });

    expect(result.found).toBe(false);
    expect(result.verdict).toBe("not_recorded");
    expect(result.reasonCode).toBe("edge_not_present");
    expect(result.issues.some((entry) => entry.code === "edge_type_unpopulated")).toBe(false);
  });

  it("reports a missing build edge count instead of reading it as zero", () => {
    const result = detect({
      request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID },
      buildEdgeCounts: {},
    });

    expect(result.found).toBe(false);
    expect(result.verdict).toBeNull();
    expect(result.reasonCode).toBeNull();
    const issue = result.issues.find((entry) => entry.code === "missing_build_edge_count");
    expect(issue).toBeDefined();
    expect(issue?.missing).toEqual(["buildEdgeCounts"]);
    expect(result.issues.some((entry) => entry.code === "edge_type_unpopulated")).toBe(false);
    expect(result.issues.some((entry) => entry.code === "edge_not_present")).toBe(false);
  });

  it("reports an invalid build edge count as unverifiable", () => {
    const result = detect({
      request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID },
      buildEdgeCounts: { HAS_ROUTE: -1 },
    });

    expect(result.verdict).toBeNull();
    expect(result.issues.some((entry) => entry.code === "invalid_build_edge_count")).toBe(true);
  });

  it("reports V-08 with RC-03 and only the filtered count when every candidate fails the gate", () => {
    const graph = publishedGraph();
    const { product } = registryGraph("SANTE_MSP", 1);
    const therapeuticClass = node("TherapeuticClass", "class:N02BE01", { code: "N02BE01" });
    const unpublished = edge("CLASSIFIED_AS", product, therapeuticClass, {
      publicationState: "unpublished",
      leakedProperty: "LEAK_ME",
    });

    const result = detectMissingReasoningEvidence({
      request: { edgeType: "CLASSIFIED_AS", from: PRODUCT_ID, to: "class:N02BE01" },
      graph: {
        nodes: [...graph.nodes, therapeuticClass],
        edges: [...graph.edges, unpublished],
      },
      buildEdgeCounts: { CLASSIFIED_AS: 1 },
      build: BUILD,
    });

    expect(result.found).toBe(false);
    expect(result.verdict).toBe("excluded_unpublished");
    expect(result.reasonCode).toBe("filtered_by_publication_gate");
    expect(result.matched).toEqual([]);
    expect(result.filteredEdgeCount).toBe(1);
    expect(result.filteredCount).toBe(1);
    const gate = result.issues.find((entry) => entry.code === "filtered_by_publication_gate");
    expect(gate?.verdict).toBe("excluded_unpublished");
    expect(gate?.filteredCount).toBe(1);
    // Unpublished properties are never leaked.
    expect(JSON.stringify(result)).not.toContain("LEAK_ME");
  });

  it("distinguishes an unverifiable lifecycle from an excluded one", () => {
    const graph = publishedGraph();
    const { product } = registryGraph("SANTE_MSP", 1);
    const therapeuticClass = node("TherapeuticClass", "class:N02BE01", { code: "N02BE01" });
    const noLifecycle: GraphEdge = {
      type: "CLASSIFIED_AS",
      from: product.id,
      to: therapeuticClass.id,
      fromLabel: product.label,
      toLabel: therapeuticClass.label,
      properties: { schemaVersion: "kg-v1" },
    };

    const result = detectMissingReasoningEvidence({
      request: { edgeType: "CLASSIFIED_AS", from: PRODUCT_ID, to: "class:N02BE01" },
      graph: {
        nodes: [...graph.nodes, therapeuticClass],
        edges: [...graph.edges, noLifecycle],
      },
      buildEdgeCounts: { CLASSIFIED_AS: 1 },
    });

    expect(result.found).toBe(false);
    expect(result.verdict).toBeNull();
    expect(result.reasonCode).toBeNull();
    expect(result.unverifiableEdgeCount).toBe(1);
    expect(result.unverifiableCount).toBe(1);
    expect(result.filteredEdgeCount).toBe(0);
    expect(result.issues.some((entry) => entry.code === "missing_publication_state")).toBe(true);
    expect(result.issues.some((entry) => entry.code === "filtered_by_publication_gate")).toBe(
      false,
    );
  });

  it("reports mixed excluded and unverifiable candidates without assigning a verdict", () => {
    const graph = publishedGraph();
    const { product } = registryGraph("SANTE_MSP", 1);
    const therapeuticClass = node("TherapeuticClass", "class:N02BE01", { code: "N02BE01" });
    const unpublished = edge("CLASSIFIED_AS", product, therapeuticClass, {
      publicationState: "unpublished",
    });
    const noLifecycle: GraphEdge = {
      type: "CLASSIFIED_AS",
      from: product.id,
      to: "class:N02BE01",
      fromLabel: product.label,
      toLabel: therapeuticClass.label,
      properties: { schemaVersion: "kg-v1" },
    };

    const result = detectMissingReasoningEvidence({
      request: { edgeType: "CLASSIFIED_AS", from: PRODUCT_ID, to: "class:N02BE01" },
      graph: {
        nodes: [...graph.nodes, therapeuticClass],
        edges: [...graph.edges, unpublished, noLifecycle],
      },
      buildEdgeCounts: { CLASSIFIED_AS: 2 },
    });

    expect(result.verdict).toBeNull();
    expect(result.filteredEdgeCount).toBe(1);
    expect(result.unverifiableEdgeCount).toBe(1);
    const mixed = result.issues.find((entry) => entry.code === "unverifiable_candidates");
    expect(mixed).toBeDefined();
    expect(mixed?.verdict).toBeNull();
  });

  it("reports a missing requested entity without claiming the fact is not recorded", () => {
    const result = detect({
      request: { edgeType: "HAS_ROUTE", from: PRODUCT_ID, to: "route:ORAL" },
      buildEdgeCounts: { HAS_ROUTE: 0 },
    });

    expect(result.found).toBe(false);
    expect(result.verdict).toBeNull();
    expect(result.reasonCode).toBeNull();
    const missing = result.issues.find((entry) => entry.code === "missing_entity");
    expect(missing?.subject).toBe("route:ORAL");
    expect(result.issues.some((entry) => entry.code === "edge_type_unpopulated")).toBe(false);
  });

  it("returns the published match unchanged when the edge is recorded", () => {
    const result = detect({
      request: { edgeType: "HAS_PRODUCT", from: "med:MED001", to: PRODUCT_ID },
      buildEdgeCounts: { HAS_PRODUCT: 1 },
    });

    expect(result.found).toBe(true);
    expect(result.verdict).toBeNull();
    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.type).toBe("HAS_PRODUCT");
    expect(result.issues).toEqual([]);
  });

  it("rejects an incomplete or unknown request without assigning a verdict", () => {
    const incomplete = detect({ request: { edgeType: "HAS_ROUTE", from: "" } });
    expect(incomplete.verdict).toBeNull();
    expect(incomplete.issues.some((entry) => entry.code === "incomplete_request")).toBe(true);

    const unknown = detect({
      request: { edgeType: "TREATS" as GraphEdgeType, from: PRODUCT_ID },
      buildEdgeCounts: {},
    });
    expect(unknown.verdict).toBeNull();
    expect(unknown.issues.some((entry) => entry.code === "unknown_edge_type")).toBe(true);
  });
});

describe("auditReasoningEvidenceClaims — incomplete evidence (R-08)", () => {
  it("reports a claim source without authority level and row reference", () => {
    const claim = claimFixture({
      source: { sourceId: "SANTE_MSP", sourceName: "SANTE_MSP" },
    });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.valid).toBe(false);
    expect(result.claims[0]?.status).toBe("incomplete");
    expect(result.claims[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_source_authority",
        category: "provenance",
        missing: ["authorityLevel"],
        verdict: null,
      }),
    );
    expect(result.claims[0]?.issues).toContainEqual(
      expect.objectContaining({ code: "missing_source_row", missing: ["rowId"] }),
    );
  });

  it("reports a claim with no source association instead of assuming one", () => {
    const claim = claimFixture({ source: undefined });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_claim_source",
        category: "provenance",
        missing: ["source"],
        verdict: null,
      }),
    );
    expect(result.conflicts).toEqual([]);
  });

  it("reports registry evidence without its build identity as incomplete", () => {
    const evidence = registryEvidence("SANTE_MSP", 1);
    const claim = claimFixture({
      evidence: [
        {
          evidenceId: "ev:no-build",
          source: { sourceId: "SANTE_MSP", authorityLevel: 1, rowId: PRODUCT_KEY },
          evidence: { ...evidence, build: {} },
        },
      ],
    });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.evidence[0]?.status).toBe("incomplete");
    expect(result.claims[0]?.evidence[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_build_identity",
        missing: ["buildId", "artifactSha256"],
        verdict: null,
      }),
    );
  });

  it("reports every missing text-span field without discarding the evidence", () => {
    const claim = claimFixture({
      evidence: [
        {
          evidenceId: "ev:span-incomplete",
          source: { sourceId: "SANTE_MSP", authorityLevel: 1, rowId: PRODUCT_KEY },
          evidence: textSpanEvidence({
            fields: { quoteSha256: undefined, localStart: undefined, localEnd: undefined },
          }),
        },
      ],
    });
    const result = auditReasoningEvidenceClaims([claim]);

    const item = result.claims[0]?.evidence[0];
    expect(item?.status).toBe("incomplete");
    const missing = item?.issues.find((entry) => entry.code === "missing_text_span_fields");
    expect(missing?.missing).toEqual(["localStart", "localEnd", "quoteSha256"]);
  });

  it("reports an evidence item without an id as incomplete traceability", () => {
    const evidence = registryEvidence("SANTE_MSP", 1);
    const item: EvidenceItemInput = {
      source: { sourceId: "SANTE_MSP", authorityLevel: 1, rowId: PRODUCT_KEY },
      evidence,
    };
    const claim = claimFixture({ evidence: [item] });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.evidence[0]?.evidenceId).toBeNull();
    expect(result.claims[0]?.evidence[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_evidence_id",
        category: "traceability",
        missing: ["evidenceId"],
      }),
    );
  });
});

describe("auditReasoningEvidenceClaims — conflicting evidence (R-12)", () => {
  it("executes the RS-05 synthetic fixture without selecting a winner", async () => {
    const fixture = await readSyntheticScenarioFixture("RS-05");
    expect(fixture.synthetic).toBe(true);
    expect(fixture.expected_verdict).toBe("conflict");
    expect(fixture.claims).toHaveLength(2);
    if (!fixture.claims) return;

    const claims: EvidenceClaimInput[] = fixture.claims.map((claim) => ({
      claimId: claim.claim_id,
      medicineId: claim.subject,
      sectionCode: "registration",
      field: claim.field,
      value: claim.value,
      source: {
        sourceId: claim.source_id,
        sourceName: claim.source_id,
        authorityLevel: claim.authority_level,
        rowId: claim.row_reference,
      },
      lifecycle: {
        publicationState: claim.gate.publicationState,
        reviewState: claim.gate.reviewState,
        observationState: claim.gate.observationState,
      },
      evidence: [
        {
          evidenceId: `ev:${claim.claim_id}`,
          source: {
            sourceId: claim.source_id,
            authorityLevel: claim.authority_level,
            rowId: claim.row_reference,
          },
          evidence: registryEvidence(claim.source_id, claim.authority_level),
        },
      ],
    }));
    const result = auditReasoningEvidenceClaims(claims);
    const conflict = result.conflicts[0];

    expect(result.valid).toBe(true);
    expect(result.counts.conflicts).toBe(1);
    expect(conflict?.values).toEqual(["registered", "withdrawn"]);
    expect(conflict?.winner).toBeNull();
    expect(conflict?.resolution).toBeNull();
    expect(conflict?.preferredByPolicy).toBe(
      fixture.claims.find((claim) => claim.authority_level === 1)?.claim_id ?? null,
    );
    expect(conflict?.claims.map((claim) => claim.claimId)).toEqual(
      fixture.claims.map((claim) => claim.claim_id),
    );
  });

  it("reports the RS-05 disagreement as V-07 with both claims and no winner", () => {
    const registered = claimFixture();
    const withdrawn = conflictingClaim();
    const result = auditReasoningEvidenceClaims([registered, withdrawn]);

    expect(result.valid).toBe(true);
    expect(result.counts.conflicts).toBe(1);
    expect(result.conflicts).toHaveLength(1);

    const conflict = result.conflicts[0];
    expect(conflict?.verdict).toBe("conflict");
    expect(conflict?.values).toEqual(["registered", "withdrawn"]);
    expect(conflict?.winner).toBeNull();
    expect(conflict?.resolution).toBeNull();
    expect(conflict?.claims).toHaveLength(2);

    const sanmsp = conflict?.claims.find((entry) => entry.claimId === "claim:rs-05-sanmsp");
    const pharmnet = conflict?.claims.find((entry) => entry.claimId === "claim:rs-05-pharmnet");
    expect(sanmsp?.source?.authorityLevel).toBe(1);
    expect(sanmsp?.source?.rowId).toBe(PRODUCT_KEY);
    expect(sanmsp?.source?.observedAt).toBe("2026-12-03T00:00:00.000Z");
    expect(sanmsp?.observationState).toBe("promoted");
    expect(sanmsp?.evidenceIds).toEqual(["ev:rs-05-sanmsp"]);
    expect(pharmnet?.source?.authorityLevel).toBe(4);
    expect(pharmnet?.source?.rowId).toBe("row:pharmnet-c8d20660");
    expect(pharmnet?.value).toBe("withdrawn");

    // preferredByPolicy names the policy preference only: the verdict stays
    // V-07, no winner was chosen, and both claims remain reported.
    expect(conflict?.preferredByPolicy).toBe("claim:rs-05-sanmsp");
    expect(conflict?.winner).toBeNull();
    expect(conflict?.resolution).toBeNull();
    expect(result.claims[0]?.verdict).toBe("conflict");
    expect(result.claims[1]?.verdict).toBe("conflict");
    expect(result.claims[0]?.conflictIds).toEqual([conflict?.conflictId]);
    expect(result.claims[1]?.conflictIds).toEqual([conflict?.conflictId]);
  });

  it("detects a disagreement between claims of the same source and authority", () => {
    const first = claimFixture();
    const second = claimFixture({
      claimId: "claim:rs-05-sanmsp-again",
      value: "withdrawn",
    });
    const result = auditReasoningEvidenceClaims([first, second]);

    expect(result.counts.conflicts).toBe(1);
    expect(
      result.conflicts[0]?.claims.every((entry) => entry.source?.sourceId === "SANTE_MSP"),
    ).toBe(true);
    // Same level on both sides: precedence ranks nothing.
    expect(result.conflicts[0]?.preferredByPolicy).toBeNull();
  });

  it("does not report a conflict when the values agree", () => {
    const first = claimFixture();
    const second = conflictingClaim({ value: "registered" });
    const result = auditReasoningEvidenceClaims([first, second]);

    expect(result.conflicts).toEqual([]);
    expect(result.blockedConflicts).toEqual([]);
  });

  it("does not compare claims of different fields, sections or scopes", () => {
    const first = claimFixture();
    const otherField = conflictingClaim({ field: "dosage", value: "500MG" });
    const otherSection = conflictingClaim({ sectionCode: "composition" });
    const otherScope = conflictingClaim({ claimScope: "clinical" });

    for (const claims of [
      [first, otherField],
      [first, otherSection],
      [first, otherScope],
    ]) {
      const result = auditReasoningEvidenceClaims(claims);
      expect(result.conflicts).toEqual([]);
      expect(result.blockedConflicts).toEqual([]);
    }
  });

  it("excludes an unpublished claim from conflict detection and reports the exclusion", () => {
    const published = claimFixture();
    const unpublished = conflictingClaim({
      lifecycle: {
        publicationState: "unpublished",
        reviewState: "pending",
        observationState: "quarantined",
      },
    });
    const result = auditReasoningEvidenceClaims([published, unpublished]);

    expect(result.conflicts).toEqual([]);
    expect(result.blockedConflicts).toEqual([]);
    expect(result.claims[1]?.verdict).toBe("excluded_unpublished");
    expect(result.claims[1]?.issues).toContainEqual(
      expect.objectContaining({
        code: "filtered_by_publication_gate",
        reasonCode: "filtered_by_publication_gate",
        verdict: "excluded_unpublished",
      }),
    );
    // The unpublished claim itself is retained, not silently removed.
    expect(result.claims[1]?.input).toBe(unpublished);
    expect(result.counts.excludedEvidence).toBe(0);
  });

  it("keeps a disagreement with incomplete provenance as a review instead of dropping it", () => {
    const complete = claimFixture();
    const noRow = conflictingClaim({
      source: {
        sourceId: "PHARMNET_CATALOG",
        sourceName: "PHARMNET_CATALOG",
        authorityLevel: 4,
      },
    });
    const result = auditReasoningEvidenceClaims([complete, noRow]);

    expect(result.valid).toBe(false);
    expect(result.conflicts).toEqual([]);
    expect(result.counts.blockedConflicts).toBe(1);

    const review = result.blockedConflicts[0];
    expect(review?.verdict).toBeNull();
    expect(review?.winner).toBeNull();
    expect(review?.resolution).toBeNull();
    expect(review?.preferredByPolicy).toBeNull();
    expect(review?.values).toEqual(["registered", "withdrawn"]);
    expect(review?.claims).toHaveLength(2);
    expect(review?.blockers.some((blocker) => blocker.code === "missing_source_row")).toBe(true);

    const unverified = result.issues.find((entry) => entry.code === "conflict_unverified");
    expect(unverified).toBeDefined();
    expect(unverified?.verdict).toBeNull();
    expect(unverified?.missing).toContain("rowId");

    // Every claim is retained with its review id.
    expect(result.claims[0]?.conflictReviewIds).toEqual([review?.conflictId]);
    expect(result.claims[1]?.conflictReviewIds).toEqual([review?.conflictId]);
    expect(review?.claims[1]?.input).toBe(noRow);
  });

  it("keeps a disagreement whose evidence fails validation as a review", () => {
    const complete = claimFixture();
    const brokenEvidence = conflictingClaim({
      evidence: [
        {
          evidenceId: "ev:rs-05-broken",
          source: {
            sourceId: "PHARMNET_CATALOG",
            authorityLevel: 4,
            rowId: "row:pharmnet-c8d20660",
          },
          evidence: {
            ...registryEvidence("PHARMNET_CATALOG", 4),
            build: {},
          },
        },
      ],
    });
    const result = auditReasoningEvidenceClaims([complete, brokenEvidence]);

    expect(result.conflicts).toEqual([]);
    expect(result.counts.blockedConflicts).toBe(1);
    expect(
      result.blockedConflicts[0]?.blockers.some((entry) => entry.code === "missing_build_identity"),
    ).toBe(true);
  });
});

describe("auditReasoningEvidenceClaims — evidence that cannot be verified", () => {
  it("reports a quote hash that does not match the exact quote", () => {
    const claim = claimFixture({
      evidence: [
        {
          evidenceId: "ev:span-mismatch",
          source: { sourceId: "SANTE_MSP", authorityLevel: 1, rowId: PRODUCT_KEY },
          evidence: textSpanEvidence({ fields: { quoteSha256: sha256("paracetamol") } }),
        },
      ],
    });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.evidence[0]?.status).toBe("unverifiable");
    expect(result.claims[0]?.evidence[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "quote_sha256_mismatch",
        category: "provenance",
        status: "unverifiable",
        verdict: null,
      }),
    );
  });

  it("reports a claim scope outside the approved vocabulary", () => {
    const claim = claimFixture({
      claimScope: "marketing" as unknown as EvidenceClaimInput["claimScope"],
    });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.status).toBe("unverifiable");
    expect(result.claims[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_claim_scope",
        category: "provenance",
        status: "unverifiable",
        verdict: null,
      }),
    );
  });

  it("reports a claim with an incomplete lifecycle as unverifiable, not excluded", () => {
    const claim = claimFixture({ lifecycle: {} });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.status).toBe("unverifiable");
    expect(result.claims[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_publication_state",
        missing: ["publicationState", "reviewState", "observationState"],
        verdict: null,
      }),
    );
    expect(
      result.claims[0]?.issues.some((entry) => entry.code === "filtered_by_publication_gate"),
    ).toBe(false);
  });

  it("reports lifecycle values outside the kg-v1 vocabulary as unverifiable", () => {
    const claim = claimFixture({
      lifecycle: {
        publicationState: "bogus",
        reviewState: "approved",
        observationState: "promoted",
      },
    });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_publication_state",
        missing: ["publicationState"],
        verdict: null,
      }),
    );
    expect(result.claims[0]?.verdict).toBeNull();
  });

  it("reports an item source that contradicts the claim source", () => {
    const claim = claimFixture({
      evidence: [
        {
          evidenceId: "ev:source-conflict",
          source: { sourceId: "PHARMNET_CATALOG", authorityLevel: 4, rowId: "row:x" },
          evidence: registryEvidence("SANTE_MSP", 1),
        },
      ],
    });
    const result = auditReasoningEvidenceClaims([claim]);

    expect(result.claims[0]?.evidence[0]?.issues).toContainEqual(
      expect.objectContaining({
        code: "evidence_source_mismatch",
        category: "provenance",
        status: "unverifiable",
        verdict: null,
      }),
    );
  });
});

describe("auditReasoningEvidenceClaims — traceability", () => {
  it("preserves every input, id and source association unchanged", () => {
    const registered = claimFixture();
    const withdrawn = conflictingClaim();
    const result = auditReasoningEvidenceClaims([registered, withdrawn]);

    expect(result.input).toEqual([registered, withdrawn]);
    expect(result.input[0]).toBe(registered);
    expect(result.input[1]).toBe(withdrawn);
    expect(result.claims[0]?.input).toBe(registered);
    expect(result.claims[0]?.source?.sourceId).toBe("SANTE_MSP");
    expect(result.claims[0]?.evidence[0]?.input).toBe(registered.evidence[0]);
    expect(result.claims[0]?.evidence[0]?.source?.sourceId).toBe("SANTE_MSP");
    expect(result.conflicts[0]?.claims[0]?.input).toBe(registered);
    expect(result.conflicts[0]?.claims[1]?.input).toBe(withdrawn);
    expect(result.claims[0]?.evidence[0]?.evidenceId).toBe("ev:rs-05-sanmsp");
  });

  it("reports counts for every validation status", () => {
    const complete = claimFixture();
    const noEvidence = claimFixture({
      claimId: "claim:no-evidence",
      evidence: [],
    });
    const result = auditReasoningEvidenceClaims([complete, noEvidence]);

    expect(result.counts.claims).toBe(2);
    expect(result.counts.evidence).toBe(1);
    expect(result.counts.completeEvidence).toBe(1);
    expect(result.counts.incompleteEvidence).toBe(0);
    expect(result.counts.unverifiableEvidence).toBe(0);
    expect(result.counts.excludedEvidence).toBe(0);
    expect(result.counts.claimsMissingEvidence).toBe(1);
  });
});
