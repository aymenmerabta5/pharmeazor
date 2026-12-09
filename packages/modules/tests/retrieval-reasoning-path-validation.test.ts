import { describe, expect, it } from "bun:test";
import {
  REASONING_DEPTH_POLICY,
  REASONING_MAX_DEPTH,
  graphCommonEdgeProperties,
  graphCommonProperties,
  validateReasoningPath,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
  type GraphPropertyValue,
} from "@repo/modules/retrieval";
import { readSyntheticScenarioFixture } from "./reasoning-synthetic-fixtures";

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

const medicine = node("MedicineGroup", "med:MED001", {
  medicineId: "MED001",
  medicineIds: ["MED001"],
});
const product = node("MedicinalProduct", "product:acetadol", {
  productKey: "acetadol",
  registrationNumber: "503/03 B 061/16",
  brand: "ACETADOL",
  registrationStatus: "registered",
});
const product2 = node("MedicinalProduct", "product:actifed", {
  productKey: "actifed",
  registrationNumber: "112/22 A 001/98",
  brand: "ACTIFED",
  registrationStatus: "registered",
});
const substance = node("Substance", "substance:PARACETAMOL", {
  dci: "PARACETAMOL",
  dciNorm: "PARACETAMOL",
});
const otherSubstance = node("Substance", "substance:IBUPROFEN", {
  dci: "IBUPROFEN",
  dciNorm: "IBUPROFEN",
});
const source = node("Source", "source:SANTE_MSP", {
  sourceId: "SANTE_MSP",
  name: "Ministere de la Sante",
  authorityLevel: 1,
});
const organization = node("Organization", "org:AFROPHARM", {
  name: "AFROPHARM SPA",
  nameNorm: "AFROPHARM SPA",
});
const therapeuticClass = node("TherapeuticClass", "class:N02BE01", {
  code: "N02BE01",
});
const document = node("Document", "doc:MED001", {
  documentId: "MED001",
  title: "Nomenclature - paracetamol",
  sourceIds: ["SANTE_MSP"],
});

const hasProduct = edge("HAS_PRODUCT", medicine, product);
const containsSubstance = edge("CONTAINS_SUBSTANCE", product, substance);
const containsSubstance2 = edge("CONTAINS_SUBSTANCE", product2, substance);
const classifiedAs = edge("CLASSIFIED_AS", product2, therapeuticClass);
const registeredIn = edge("REGISTERED_IN", product, source);
const authorizationHolder = edge("AUTHORIZATION_HOLDER", product, organization);
const publishedBy = edge("PUBLISHED_BY", document, source);

describe("reasoning path validation", () => {
  it("executes the RS-06 unpublished-edge fixture through the publication gate", async () => {
    const fixture = await readSyntheticScenarioFixture("RS-06");
    expect(fixture.synthetic).toBe(true);
    expect(fixture.edges).toHaveLength(2);
    if (!fixture.edges) return;

    const unpublished = fixture.edges.find((candidate) => candidate.type === "CLASSIFIED_AS");
    expect(unpublished).toBeDefined();
    if (!unpublished) return;

    const sourceProduct = node("MedicinalProduct", unpublished.from, {
      productKey: "9dd946c406011ef80453dcbcbbedaec7",
      registrationNumber: "112/22 A 001/98",
      brand: "ACTIFED",
      dosage: "2,5MG/50MG/300MG",
      registrationStatus: "registered",
      medicineIds: ["MED001"],
    });
    const targetClass = node("TherapeuticClass", unpublished.to, { code: "N02BE01" });
    const classifiedAs = edge("CLASSIFIED_AS", sourceProduct, targetClass, {
      ...unpublished.gate,
    });
    const result = validateReasoningPath({
      nodes: [sourceProduct, targetClass],
      edges: [classifiedAs],
    });

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe(unpublished.expected_gate_decision);
    expect(result.failure?.verdict).toBe(fixture.expected_verdicts?.[0]);
    expect(result.steps).toEqual([]);
  });

  it("accepts a valid direct forward path and preserves the original graph records", () => {
    const path = { nodes: [product, substance], edges: [containsSubstance] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.failure).toBeNull();
    expect(result.depth).toBe(1);
    expect(result.maxDepth).toBe(REASONING_MAX_DEPTH);
    expect(result.depthPolicy).toBe(REASONING_DEPTH_POLICY);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]?.direction).toBe("forward");
    expect(result.steps[0]?.edge).toBe(containsSubstance);
    expect(result.steps[0]?.from).toBe(product);
    expect(result.steps[0]?.to).toBe(substance);
    expect(result.path).toBe(path);
  });

  it("accepts the approved reverse composition path", () => {
    const path = { nodes: [substance, product], edges: [containsSubstance] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.steps[0]?.direction).toBe("reverse");
  });

  it("accepts the approved reverse classification path", () => {
    const path = { nodes: [therapeuticClass, product2], edges: [classifiedAs] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.steps[0]?.direction).toBe("reverse");
  });

  it("accepts the approved reverse membership path", () => {
    const path = { nodes: [product, medicine], edges: [hasProduct] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.steps[0]?.direction).toBe("reverse");
  });

  it("accepts a valid multi-hop path", () => {
    const path = { nodes: [medicine, product, substance], edges: [hasProduct, containsSubstance] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.depth).toBe(2);
    expect(result.steps.map((step) => step.direction)).toEqual(["forward", "forward"]);
  });

  it("rejects a path whose edge references a missing node", () => {
    const path = { nodes: [product, otherSubstance], edges: [containsSubstance] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("missing-endpoint");
    expect(result.failure?.clause).toBe("relationship");
    expect(result.failure?.verdict).toBeNull();
  });

  it("rejects a path with a missing relationship", () => {
    const path = { nodes: [medicine, product, substance], edges: [hasProduct] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("edge_not_present");
    expect(result.failure?.clause).toBe("relationship");
    expect(result.failure?.verdict).toBe("not_recorded");
  });

  it("rejects a path with an unpublished node", () => {
    const unpublishedProduct: GraphNode = {
      ...product,
      properties: { ...product.properties, publicationState: "unpublished" },
    };
    const path = { nodes: [unpublishedProduct, substance], edges: [containsSubstance] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("filtered_by_publication_gate");
    expect(result.failure?.clause).toBe("publication");
    expect(result.failure?.verdict).toBe("excluded_unpublished");
  });

  it("rejects a path with an unpublished relationship", () => {
    const unpublishedEdge: GraphEdge = {
      ...containsSubstance,
      properties: { ...containsSubstance.properties, reviewState: "pending" },
    };
    const path = { nodes: [product, substance], edges: [unpublishedEdge] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("filtered_by_publication_gate");
    expect(result.failure?.clause).toBe("publication");
    expect(result.failure?.verdict).toBe("excluded_unpublished");
  });

  it("rejects a disallowed reverse relationship direction", () => {
    const path = { nodes: [organization, product], edges: [authorizationHolder] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("edge_type_not_allowed");
    expect(result.failure?.clause).toBe("allowlist");
    expect(result.failure?.verdict).toBe("disallowed_relationship");
  });

  it("rejects a provenance edge used as a connector", () => {
    const registeredIn2 = edge("REGISTERED_IN", product2, source);
    const path = { nodes: [product, source, product2], edges: [registeredIn, registeredIn2] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("edge_type_not_allowed");
    expect(result.failure?.clause).toBe("allowlist");
    expect(result.failure?.verdict).toBe("disallowed_relationship");
    expect(result.failure?.message).toContain("provenance-only");
  });

  it("accepts a terminal provenance edge", () => {
    const path = { nodes: [product, source], edges: [registeredIn] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.depth).toBe(1);
  });

  it("accepts a terminal authorization-holder edge", () => {
    const path = { nodes: [product, organization], edges: [authorizationHolder] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.depth).toBe(1);
  });

  it("accepts a terminal published-by edge", () => {
    const path = { nodes: [document, source], edges: [publishedBy] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(true);
    expect(result.depth).toBe(1);
  });

  it("rejects a relationship that does not join consecutive path nodes", () => {
    const path = {
      nodes: [product, substance, organization],
      edges: [containsSubstance, authorizationHolder],
    };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("edge_not_present");
    expect(result.failure?.clause).toBe("relationship");
    expect(result.failure?.verdict).toBe("not_recorded");
  });

  it("rejects an unknown edge type as a disallowed relationship (RS-06 TREATS regression)", () => {
    const treats: GraphEdge = {
      type: "TREATS" as GraphEdgeType,
      from: product2.id,
      to: therapeuticClass.id,
      fromLabel: product2.label,
      toLabel: therapeuticClass.label,
      properties: { ...graphCommonEdgeProperties() },
    };
    const path = { nodes: [product2, therapeuticClass], edges: [treats] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("edge_type_not_allowed");
    expect(result.failure?.clause).toBe("allowlist");
    expect(result.failure?.verdict).toBe("disallowed_relationship");
  });

  it("rejects an edge whose endpoint pair is not allowed", () => {
    const invalidHasProduct = edge("HAS_PRODUCT", product, substance);
    const path = { nodes: [product, substance], edges: [invalidHasProduct] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("invalid-endpoint");
    expect(result.failure?.clause).toBe("relationship");
    expect(result.failure?.verdict).toBeNull();
  });

  it("rejects an unknown edge type as a disallowed relationship", () => {
    const unknownEdge: GraphEdge = {
      ...containsSubstance,
      type: "NOT_A_REAL_EDGE" as GraphEdgeType,
    };
    const path = { nodes: [product, substance], edges: [unknownEdge] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("edge_type_not_allowed");
    expect(result.failure?.clause).toBe("allowlist");
    expect(result.failure?.verdict).toBe("disallowed_relationship");
  });

  it("rejects a declared edge label that does not match the nodes", () => {
    const mislabeledEdge: GraphEdge = {
      ...containsSubstance,
      fromLabel: "MedicineGroup",
      toLabel: "MedicinalProduct",
    };
    const path = { nodes: [product, substance], edges: [mislabeledEdge] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("label-mismatch");
    expect(result.failure?.clause).toBe("relationship");
    expect(result.failure?.verdict).toBeNull();
  });

  it("accepts three- and four-hop paths within the raised depth policy", () => {
    const product3 = node("MedicinalProduct", "product:third", {
      productKey: "third",
      registrationNumber: "333/03 B 003/23",
      brand: "THIRD",
      registrationStatus: "registered",
    });
    const secondComposition = edge("CONTAINS_SUBSTANCE", product2, otherSubstance);
    const thirdComposition = edge("CONTAINS_SUBSTANCE", product3, otherSubstance);

    const three = validateReasoningPath({
      nodes: [product, substance, product2, otherSubstance],
      edges: [containsSubstance, containsSubstance2, secondComposition],
    });
    expect(three.valid).toBe(true);
    expect(three.depth).toBe(3);
    expect(three.maxDepth).toBe(4);

    const four = validateReasoningPath({
      nodes: [product, substance, product2, otherSubstance, product3],
      edges: [containsSubstance, containsSubstance2, secondComposition, thirdComposition],
    });
    expect(four.valid).toBe(true);
    expect(four.depth).toBe(4);
    expect(four.maxDepth).toBe(4);
  });

  it("rejects a path beyond the approved depth policy", () => {
    const product3 = node("MedicinalProduct", "product:third", {
      productKey: "third",
      registrationNumber: "333/03 B 003/23",
      brand: "THIRD",
      registrationStatus: "registered",
    });
    const secondComposition = edge("CONTAINS_SUBSTANCE", product2, otherSubstance);
    const thirdComposition = edge("CONTAINS_SUBSTANCE", product3, otherSubstance);
    const fifthComposition = edge("CONTAINS_SUBSTANCE", product3, substance);
    const path = {
      nodes: [product, substance, product2, otherSubstance, product3, substance],
      edges: [
        containsSubstance,
        containsSubstance2,
        secondComposition,
        thirdComposition,
        fifthComposition,
      ],
    };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("unsupported_depth");
    expect(result.failure?.clause).toBe("depth");
    expect(result.failure?.verdict).toBe("unsupported_depth");
    expect(result.depth).toBe(5);
    expect(result.maxDepth).toBe(REASONING_MAX_DEPTH);
  });

  it("rejects a non-canonical node identity", () => {
    const badSubstance = node("Substance", "substance-wrong", {
      dci: "PARACETAMOL",
      dciNorm: "PARACETAMOL",
    });
    const badEdge = edge("CONTAINS_SUBSTANCE", product, badSubstance);
    const path = { nodes: [product, badSubstance], edges: [badEdge] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("invalid-id");
    expect(result.failure?.clause).toBe("identity");
    expect(result.failure?.verdict).toBeNull();
  });

  it("rejects a node missing a required graph property", () => {
    const incompleteSubstance = node("Substance", "substance:INCOMPLETE", {
      dciNorm: "INCOMPLETE",
    });
    const incompleteEdge = edge("CONTAINS_SUBSTANCE", product, incompleteSubstance);
    const path = { nodes: [product, incompleteSubstance], edges: [incompleteEdge] };
    const result = validateReasoningPath(path);

    expect(result.valid).toBe(false);
    expect(result.failure?.code).toBe("missing-property");
    expect(result.failure?.clause).toBe("identity");
    expect(result.failure?.verdict).toBeNull();
  });
});
