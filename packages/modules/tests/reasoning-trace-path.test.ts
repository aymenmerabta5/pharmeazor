import { describe, expect, it } from "bun:test";
import {
  REASONING_DEPTH_POLICY,
  REASONING_MAX_DEPTH,
  graphCommonEdgeProperties,
  graphCommonProperties,
  reasoningTracePath,
  validateReasoningPath,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
  type GraphPropertyValue,
} from "@repo/modules/retrieval";

/**
 * The trace path is a projection, not a second validator.
 *
 * These tests pin the boundary: only a path the rule engine already marked
 * valid reaches the wire, the traversal order is kept (including reverse
 * edges), and the reader-facing labels match the citation labels.
 */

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
const substance = node("Substance", "substance:PARACETAMOL", {
  dci: "PARACETAMOL",
  dciNorm: "PARACETAMOL",
});
const hasProduct = edge("HAS_PRODUCT", medicine, product);
const containsSubstance = edge("CONTAINS_SUBSTANCE", product, substance);

describe("reasoning trace path", () => {
  it("projects a valid forward path with traversal order and reader labels", () => {
    const validation = validateReasoningPath({
      nodes: [medicine, product, substance],
      edges: [hasProduct, containsSubstance],
    });
    expect(validation.valid).toBe(true);

    const path = reasoningTracePath(validation);
    expect(path).not.toBeNull();
    expect(path?.nodes.map((entry) => entry.id)).toEqual([
      "med:MED001",
      "product:acetadol",
      "substance:PARACETAMOL",
    ]);
    expect(path?.relations).toEqual([
      {
        type: "HAS_PRODUCT",
        from: "med:MED001",
        to: "product:acetadol",
        fromLabel: "MED001",
        toLabel: "ACETADOL",
        direction: "forward",
      },
      {
        type: "CONTAINS_SUBSTANCE",
        from: "product:acetadol",
        to: "substance:PARACETAMOL",
        fromLabel: "ACETADOL",
        toLabel: "PARACETAMOL",
        direction: "forward",
      },
    ]);
    expect(path?.depth).toBe(2);
    expect(path?.maxDepth).toBe(REASONING_MAX_DEPTH);
    expect(path?.depthPolicy).toBe(REASONING_DEPTH_POLICY);
    expect(path?.schemaVersion).toBe("kg-v1");
  });

  it("keeps reverse traversal in path order and marks the direction", () => {
    const validation = validateReasoningPath({
      nodes: [product, medicine],
      edges: [hasProduct],
    });
    expect(validation.valid).toBe(true);

    const path = reasoningTracePath(validation);
    expect(path?.relations).toEqual([
      {
        type: "HAS_PRODUCT",
        from: "product:acetadol",
        to: "med:MED001",
        fromLabel: "ACETADOL",
        toLabel: "MED001",
        direction: "reverse",
      },
    ]);
  });

  it("returns null when the rule engine rejected the path", () => {
    const validation = validateReasoningPath({
      nodes: [product, medicine],
      edges: [containsSubstance],
    });
    expect(validation.valid).toBe(false);
    expect(reasoningTracePath(validation)).toBeNull();
  });

  it("returns null for an absent validation", () => {
    expect(reasoningTracePath(null)).toBeNull();
    expect(reasoningTracePath(undefined)).toBeNull();
  });
});
