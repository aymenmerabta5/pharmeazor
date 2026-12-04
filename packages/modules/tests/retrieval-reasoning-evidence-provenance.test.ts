import { describe, expect, it } from "bun:test";
import {
  REASONING_EVIDENCE_KINDS,
  graphCommonEdgeProperties,
  graphCommonProperties,
  sha256,
  validateReasoningEvidence,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
  type GraphPropertyValue,
  type ReasoningEvidenceInput,
  type ReasoningRegistryFactEvidence,
  type ReasoningTextSpanEvidence,
} from "@repo/modules/retrieval";

/**
 * The build identity recorded in the reasoning-scenario manifest
 * (`tooling/retrieval-lab/eval/reasoning-scenarios/manifest.json:58-59`).
 */
const BUILD = {
  buildId: "6225e7e1f401d3d2f5bd64398ba85666f97e9a469e88918689c00d719c45f8bd",
  artifactSha256: "e706aedcb777c70166bb820256bd6afb1775b34d75c07bc8ce69623de7e19ee4",
} as const;

/** Real DOLIPRANE product id from RS-01/RS-02. */
const PRODUCT_KEY = "c8d2066067e6582f4e624b739021c1c1";
const PRODUCT_ID = `product:${PRODUCT_KEY}`;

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

function registryFixture() {
  const medicine = node("MedicineGroup", "med:MED001", {
    medicineId: "MED001",
    medicineIds: ["MED001"],
  });
  const product = node("MedicinalProduct", PRODUCT_ID, {
    productKey: PRODUCT_KEY,
    registrationNumber: "201/03 B 007/00/24",
    brand: "DOLIPRANE",
    dosage: "100MG",
    registrationStatus: "registered",
    medicineIds: ["MED001"],
  });
  const source = node("Source", "source:SANTE_MSP", {
    sourceId: "SANTE_MSP",
    name: "SANTE_MSP",
    authorityLevel: 2,
  });
  const hasProduct = edge("HAS_PRODUCT", medicine, product);

  return { medicine, product, source, hasProduct };
}

function registryInput(
  overrides: {
    readonly extraNodes?: readonly GraphNode[];
    readonly extraEdges?: readonly GraphEdge[];
    readonly withoutRegisteredIn?: boolean;
    readonly build?: ReasoningRegistryFactEvidence["build"];
    readonly sourceId?: string;
    readonly productKey?: string;
  } = {},
): ReasoningRegistryFactEvidence {
  const { medicine, product, source, hasProduct } = registryFixture();
  const registeredIn = edge("REGISTERED_IN", product, source, { status: "registered" });
  return {
    kind: "registry_fact",
    graph: {
      nodes: [medicine, product, source, ...(overrides.extraNodes ?? [])],
      edges: [
        hasProduct,
        ...(overrides.withoutRegisteredIn ? [] : [registeredIn]),
        ...(overrides.extraEdges ?? []),
      ],
    },
    build: overrides.build === undefined ? BUILD : overrides.build,
    ...(overrides.sourceId === undefined ? {} : { sourceId: overrides.sourceId }),
    ...(overrides.productKey === undefined ? {} : { productKey: overrides.productKey }),
  };
}

const QUOTE = "Paracétamol";

function textSpanFixture(
  overrides: {
    readonly fields?: Partial<ReasoningTextSpanEvidence["evidence"]>;
    readonly omitFields?: readonly (keyof ReasoningTextSpanEvidence["evidence"])[];
    readonly attachment?: ReasoningTextSpanEvidence["attachment"] | null;
  } = {},
): ReasoningTextSpanEvidence {
  const { product } = registryFixture();
  const evidence: Record<string, unknown> = {
    artifactId: "artifact:doliprane-rcp",
    quote: QUOTE,
    localStart: 0,
    localEnd: QUOTE.length,
    documentStart: 120,
    documentEnd: 120 + QUOTE.length,
    quoteSha256: sha256(QUOTE),
    textUnitId: "text-unit:1",
    ...overrides.fields,
  };
  for (const field of overrides.omitFields ?? []) delete evidence[field];

  const attachment =
    overrides.attachment === undefined
      ? { id: product.id, properties: product.properties }
      : overrides.attachment;

  return {
    kind: "text_span",
    evidence: evidence as ReasoningTextSpanEvidence["evidence"],
    ...(attachment === null ? {} : { attachment }),
  };
}

describe("validateReasoningEvidence — approved provenance kinds", () => {
  it("declares exactly the two approved R-08 kinds", () => {
    expect(REASONING_EVIDENCE_KINDS).toEqual(["registry_fact", "text_span"]);
  });
});

describe("validateReasoningEvidence — registry facts (R-08)", () => {
  it("accepts the RS-01 one-hop registry fact with its build, source and product provenance", () => {
    const input = registryInput({ sourceId: "SANTE_MSP", productKey: PRODUCT_KEY });
    const result = validateReasoningEvidence(input);

    expect(result.valid).toBe(true);
    expect(result.kind).toBe("registry_fact");
    expect(result.issues).toEqual([]);
    expect(result.publication).toEqual({
      nodesChecked: 3,
      edgesChecked: 2,
      attachmentChecked: false,
      valid: true,
    });
    expect(result.verified).toContain("build.buildId");
    expect(result.verified).toContain("build.artifactSha256");
    expect(result.verified).toContain(`product.${PRODUCT_ID}.productKey`);
    expect(result.verified).toContain(`REGISTERED_IN.${PRODUCT_ID}->source:SANTE_MSP`);
    expect(result.verified).toContain("source.source:SANTE_MSP.sourceId");
    expect(result.verified).toContain("source.source:SANTE_MSP.authorityLevel");
    expect(result.input).toBe(input);
  });

  it("accepts the RS-02 two-hop composition fact, including the substance node", () => {
    const { product } = registryFixture();
    const substance = node("Substance", "substance:paracetamol", {
      dci: "PARACETAMOL",
      dciNorm: "paracetamol",
    });
    const contains = edge("CONTAINS_SUBSTANCE", product, substance, {
      position: 1,
      role: "active",
      strength: "100MG",
    });

    const result = validateReasoningEvidence(
      registryInput({ extraNodes: [substance], extraEdges: [contains] }),
    );

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.publication.nodesChecked).toBe(4);
    expect(result.publication.edgesChecked).toBe(3);
  });

  it("accepts applied graph rows that carry writer-set buildId and updatedAt metadata", () => {
    const input = registryInput();
    const applied: ReasoningRegistryFactEvidence = {
      ...input,
      graph: {
        nodes: input.graph.nodes.map((node) => ({
          ...node,
          properties: {
            ...node.properties,
            buildId: BUILD.buildId,
            updatedAt: "2026-12-03T00:00:00.000Z",
          },
        })),
        edges: input.graph.edges.map((edge) => ({
          ...edge,
          properties: {
            ...edge.properties,
            buildId: BUILD.buildId,
            updatedAt: "2026-12-03T00:00:00.000Z",
          },
        })),
      },
    };

    const result = validateReasoningEvidence(applied);

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("rejects the RS-06 unpublished edge with the adopted publication verdict and reason code", () => {
    const { product } = registryFixture();
    const therapeuticClass = node("TherapeuticClass", "class:N02BE01", {
      code: "N02BE01",
    });
    const unpublished: GraphEdge = edge("CLASSIFIED_AS", product, therapeuticClass, {
      leakedProperty: "LEAK_ME",
    });
    const withUnpublished: GraphEdge = {
      ...unpublished,
      properties: {
        ...unpublished.properties,
        publicationState: "unpublished",
      },
    };

    const result = validateReasoningEvidence(
      registryInput({ extraNodes: [therapeuticClass], extraEdges: [withUnpublished] }),
    );

    expect(result.valid).toBe(false);
    expect(result.publication.valid).toBe(false);
    const gate = result.issues.find((entry) => entry.code === "filtered_by_publication_gate");
    expect(gate).toBeDefined();
    expect(gate?.clause).toBe("publication");
    expect(gate?.verdict).toBe("excluded_unpublished");
    expect(gate?.subject).toBe(`${PRODUCT_ID}->class:N02BE01`);
    expect(gate?.message).not.toContain("LEAK_ME");
  });

  it("rejects an unpublished source node instead of assuming the chain is published", () => {
    const { product } = registryFixture();
    const source = node("Source", "source:SANTE_MSP", {
      sourceId: "SANTE_MSP",
      name: "SANTE_MSP",
      authorityLevel: 2,
      publicationState: "superseded",
    });
    const registeredIn = edge("REGISTERED_IN", product, source);

    const result = validateReasoningEvidence({
      kind: "registry_fact",
      graph: {
        nodes: [product, source],
        edges: [registeredIn],
      },
      build: BUILD,
    });

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "filtered_by_publication_gate",
        subject: "source:SANTE_MSP",
        verdict: "excluded_unpublished",
      }),
    );
  });

  it("rejects a missing build identity and reports both missing fields explicitly", () => {
    const result = validateReasoningEvidence(registryInput({ build: {} }));

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_build_identity",
        clause: "provenance",
        missing: ["buildId", "artifactSha256"],
        verdict: null,
      }),
    );
    expect(result.verified).not.toContain("build.buildId");
    expect(result.verified).not.toContain("build.artifactSha256");
  });

  it("rejects a malformed artifact hash", () => {
    const result = validateReasoningEvidence(
      registryInput({ build: { ...BUILD, artifactSha256: "not-a-sha256" } }),
    );

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_artifact_sha256",
        clause: "provenance",
        missing: ["artifactSha256"],
        verdict: null,
      }),
    );
  });

  it("rejects a missing REGISTERED_IN chain instead of treating the product as provenance-complete", () => {
    const result = validateReasoningEvidence(registryInput({ withoutRegisteredIn: true }));

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_registered_in_chain",
        clause: "provenance",
        subject: PRODUCT_ID,
        missing: ["REGISTERED_IN"],
        verdict: null,
      }),
    );
  });

  it("rejects a source without an authority level", () => {
    const { product } = registryFixture();
    const source = node("Source", "source:SANTE_MSP", {
      sourceId: "SANTE_MSP",
      name: "SANTE_MSP",
    });
    const registeredIn = edge("REGISTERED_IN", product, source);

    const result = validateReasoningEvidence({
      kind: "registry_fact",
      graph: { nodes: [product, source], edges: [registeredIn] },
      build: BUILD,
    });

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_registry_authority_level",
        clause: "provenance",
        subject: "source:SANTE_MSP",
        missing: ["authorityLevel"],
        verdict: null,
      }),
    );
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing-property",
        clause: "identity",
        subject: "source:SANTE_MSP",
      }),
    );
  });

  it("rejects a source id that the claim names but the chain does not contain", () => {
    const result = validateReasoningEvidence(registryInput({ sourceId: "ANPP" }));

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "registry_source_id_mismatch",
        clause: "provenance",
        subject: "ANPP",
        missing: ["sourceId"],
        verdict: null,
      }),
    );
  });

  it("rejects a product key that the claim names but the graph does not contain", () => {
    const result = validateReasoningEvidence(registryInput({ productKey: "other-product" }));

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "registry_product_key_mismatch",
        clause: "provenance",
        subject: "other-product",
        missing: ["productKey"],
        verdict: null,
      }),
    );
  });

  it("rejects a product without the canonical row reference", () => {
    const medicine = node("MedicineGroup", "med:MED001", {
      medicineId: "MED001",
      medicineIds: ["MED001"],
    });
    const product = node("MedicinalProduct", PRODUCT_ID, {
      registrationNumber: "201/03 B 007/00/24",
      brand: "DOLIPRANE",
      registrationStatus: "registered",
    });
    const source = node("Source", "source:SANTE_MSP", {
      sourceId: "SANTE_MSP",
      name: "SANTE_MSP",
      authorityLevel: 2,
    });
    const hasProduct = edge("HAS_PRODUCT", medicine, product);
    const registeredIn = edge("REGISTERED_IN", product, source);

    const result = validateReasoningEvidence({
      kind: "registry_fact",
      graph: { nodes: [medicine, product, source], edges: [hasProduct, registeredIn] },
      build: BUILD,
    });

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_registry_product_key",
        clause: "provenance",
        subject: PRODUCT_ID,
        missing: ["productKey"],
        verdict: null,
      }),
    );
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing-property",
        clause: "identity",
        subject: PRODUCT_ID,
      }),
    );
  });

  it("rejects a structurally invalid edge even when its lifecycle triple is published", () => {
    const { medicine, product } = registryFixture();
    const reversed = edge("HAS_PRODUCT", product, medicine);

    const result = validateReasoningEvidence(registryInput({ extraEdges: [reversed] }));

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid-endpoint",
        clause: "identity",
        verdict: null,
      }),
    );
  });
});

describe("validateReasoningEvidence — text spans (R-08)", () => {
  it("accepts a text span whose quote, offsets and quote hash are all verified", () => {
    const input = textSpanFixture();
    const result = validateReasoningEvidence(input);

    expect(result.valid).toBe(true);
    expect(result.kind).toBe("text_span");
    expect(result.issues).toEqual([]);
    expect(result.publication).toEqual({
      nodesChecked: 0,
      edgesChecked: 0,
      attachmentChecked: true,
      valid: true,
    });
    expect(result.verified).toContain("evidence.artifactId");
    expect(result.verified).toContain("evidence.quote");
    expect(result.verified).toContain("evidence.localStart");
    expect(result.verified).toContain("evidence.localEnd");
    expect(result.verified).toContain("evidence.documentStart");
    expect(result.verified).toContain("evidence.documentEnd");
    expect(result.verified).toContain("evidence.quoteSha256");
    expect(result.input).toBe(input);
  });

  it("rejects a quote hash that does not match the exact quote", () => {
    const result = validateReasoningEvidence(
      textSpanFixture({ fields: { quoteSha256: sha256("paracetamol") } }),
    );

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "quote_sha256_mismatch",
        clause: "provenance",
        missing: ["quoteSha256"],
        verdict: null,
      }),
    );
  });

  it("rejects a malformed quote hash", () => {
    const result = validateReasoningEvidence(textSpanFixture({ fields: { quoteSha256: "ABC" } }));

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_quote_sha256",
        clause: "provenance",
        missing: ["quoteSha256"],
      }),
    );
  });

  it("reports every missing text-span field instead of discarding the evidence", () => {
    const result = validateReasoningEvidence(
      textSpanFixture({
        omitFields: [
          "artifactId",
          "quote",
          "localStart",
          "localEnd",
          "documentStart",
          "documentEnd",
          "quoteSha256",
        ],
      }),
    );

    expect(result.valid).toBe(false);
    const missing = result.issues.find((entry) => entry.code === "missing_text_span_fields");
    expect(missing).toBeDefined();
    expect(missing?.missing).toEqual([
      "artifactId",
      "quote",
      "localStart",
      "localEnd",
      "documentStart",
      "documentEnd",
      "quoteSha256",
    ]);
    expect(missing?.verdict).toBeNull();
    expect(result.issues.some((entry) => entry.code === "invalid_text_span_offsets")).toBe(false);
  });

  it("rejects offsets that are empty or have inconsistent local and document lengths", () => {
    const empty = validateReasoningEvidence(
      textSpanFixture({ fields: { localStart: 5, localEnd: 5 } }),
    );
    const inconsistent = validateReasoningEvidence(
      textSpanFixture({ fields: { documentEnd: 132 } }),
    );

    expect(empty.valid).toBe(false);
    expect(empty.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_text_span_offsets",
        clause: "provenance",
        missing: ["localStart", "localEnd", "documentStart", "documentEnd"],
      }),
    );
    expect(inconsistent.valid).toBe(false);
    expect(inconsistent.issues).toContainEqual(
      expect.objectContaining({
        code: "invalid_text_span_offsets",
        clause: "provenance",
      }),
    );
  });

  it("rejects a text span attached to an unpublished entity", () => {
    const { product } = registryFixture();
    const result = validateReasoningEvidence(
      textSpanFixture({
        attachment: {
          id: product.id,
          properties: {
            ...product.properties,
            publicationState: "unpublished",
          },
        },
      }),
    );

    expect(result.valid).toBe(false);
    expect(result.publication.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "filtered_by_publication_gate",
        clause: "publication",
        subject: product.id,
        verdict: "excluded_unpublished",
      }),
    );
  });

  it("rejects a text span without a published attachment", () => {
    const result = validateReasoningEvidence(textSpanFixture({ attachment: null }));

    expect(result.valid).toBe(false);
    expect(result.publication.attachmentChecked).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "missing_text_attachment",
        clause: "publication",
        missing: ["attachment"],
        verdict: null,
      }),
    );
  });

  it("rejects an unapproved provenance kind at runtime", () => {
    const input = {
      kind: "model_guess",
      evidence: {},
    } as unknown as ReasoningEvidenceInput;

    const result = validateReasoningEvidence(input);

    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "unsupported_evidence_kind",
        clause: "provenance",
        missing: ["kind"],
        verdict: null,
      }),
    );
  });
});
