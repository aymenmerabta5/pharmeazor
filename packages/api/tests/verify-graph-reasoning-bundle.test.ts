import { describe, expect, it } from "bun:test";

import {
  assembleGraphReasoningEvidenceBundle,
  type GraphReasoningBuildContext,
  type GraphReasoningBundleReader,
} from "../src/adapters/retrieval/graph-reasoning";
import type { GraphBatch, GraphNode, ReasoningGraphPath } from "@repo/modules/retrieval";
import {
  graphBuildContextFromManifest,
  parseBundleVerificationArgs,
  verifyGraphReasoningBundles,
} from "../src/workers/retrieval/verify-graph-reasoning-bundle";

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
} as const;

const EDGE_META = {
  ...PUBLISHED,
  reviewMethod: "source_registry",
  publicationMethod: "registry_build",
  schemaVersion: "kg-v1",
} as const;

const BUILD: GraphReasoningBuildContext = {
  buildId: "build-1",
  artifactSha256: "a".repeat(64),
  edgeCounts: { HAS_PRODUCT: 1, CONTAINS_SUBSTANCE: 1, REGISTERED_IN: 1 },
};

const CLAIM = {
  medicineId: "MED001",
  sectionCode: "indications",
  field: "indication",
  value: "Traitement de la douleur",
  rowId: "row-1",
  observedAt: "2026-12-04T10:00:00.000Z",
};

function node(
  id: string,
  label: GraphNode["label"],
  properties: Record<string, unknown>,
): GraphNode {
  return {
    id,
    label,
    properties: { ...PUBLISHED, schemaVersion: "kg-v1", ...properties } as GraphNode["properties"],
  };
}

const GROUP = node("med:MED001", "MedicineGroup", {
  candidateClusterId: "med:MED001",
  label: "Paracétamol",
  aliases: [],
  medicineId: "MED001",
  medicineIds: ["MED001"],
});
const PRODUCT = node("product:1", "MedicinalProduct", {
  candidateClusterId: "product:1",
  label: "Doliprane",
  aliases: ["DOLIPRANE"],
  productKey: "doliprane-1",
  registrationNumber: "123/45 A 678/23",
  brand: "Doliprane",
  registrationStatus: "active",
  sourceIds: ["SRC_ANPP_RCP"],
  medicineIds: ["MED001"],
});
const SUBSTANCE = node("substance:paracetamol", "Substance", {
  candidateClusterId: "substance:paracetamol",
  label: "Paracétamol",
  aliases: ["Paracétamol"],
  dci: "Paracétamol",
  dciNorm: "paracetamol",
});
const SOURCE = node("source:SRC_ANPP_RCP", "Source", {
  candidateClusterId: "source:SRC_ANPP_RCP",
  label: "ANPP",
  aliases: ["ANPP"],
  sourceId: "SRC_ANPP_RCP",
  name: "ANPP",
  authorityLevel: 1,
});

const PATH: ReasoningGraphPath = {
  nodes: [GROUP, PRODUCT, SUBSTANCE],
  edges: [
    {
      type: "HAS_PRODUCT",
      from: "med:MED001",
      to: "product:1",
      fromLabel: "MedicineGroup",
      toLabel: "MedicinalProduct",
      properties: { ...EDGE_META },
    },
    {
      type: "CONTAINS_SUBSTANCE",
      from: "product:1",
      to: "substance:paracetamol",
      fromLabel: "MedicinalProduct",
      toLabel: "Substance",
      properties: { ...EDGE_META },
    },
  ],
};

const GRAPH: GraphBatch = {
  nodes: [...PATH.nodes, SOURCE],
  edges: [
    ...PATH.edges,
    {
      type: "REGISTERED_IN",
      from: "product:1",
      to: "source:SRC_ANPP_RCP",
      fromLabel: "MedicinalProduct",
      toLabel: "Source",
      properties: { ...EDGE_META },
    },
  ],
};

describe("live graph reasoning bundle verifier", () => {
  it("parses the build identity from a registry manifest", () => {
    expect(
      graphBuildContextFromManifest({
        buildId: "build-1",
        artifactSha256: "a".repeat(64),
        counts: { edges: { HAS_PRODUCT: 2, UNKNOWN: "ignored" } },
      }),
    ).toEqual({
      buildId: "build-1",
      artifactSha256: "a".repeat(64),
      edgeCounts: { HAS_PRODUCT: 2 },
    });
    expect(() => graphBuildContextFromManifest({})).toThrow("buildId");
    expect(() =>
      graphBuildContextFromManifest({ buildId: "b", artifactSha256: "bad", counts: { edges: {} } }),
    ).not.toThrow();
  });

  it("requires a start id, relationship types and a registry claim", () => {
    expect(
      parseBundleVerificationArgs([
        "--start-id",
        "med:MED013",
        "--relationship-types",
        "HAS_PRODUCT",
        "--medicine-id",
        "MED013",
        "--section-code",
        "indications",
        "--field",
        "indication",
        "--value",
        "X",
        "--max-hops",
        "2",
      ]),
    ).toMatchObject({
      startId: "med:MED013",
      relationshipTypes: ["HAS_PRODUCT"],
      minHops: 1,
      maxHops: 2,
      claim: { medicineId: "MED013", sectionCode: "indications" },
    });
    expect(() => parseBundleVerificationArgs(["--start-id", "med:MED013"])).toThrow(
      "start-id, relationship-types",
    );
  });

  it("maps a complete bundle to a supported verdict", async () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      path: PATH,
      graph: GRAPH,
      build: BUILD,
      claim: CLAIM,
    });
    const reader: GraphReasoningBundleReader = {
      async readBundles() {
        return {
          bundles: [bundle],
          returned: 1,
          total: 1,
          truncated: false,
          cursor: null,
          diagnostics: {
            candidatePaths: 1,
            evaluatedPatterns: 1,
            filteredByPublication: { paths: 0, nodes: 0, edges: 0 },
            allowlistSkippedPatterns: 0,
            reasonCodes: [],
          },
        };
      },
    };

    const result = await verifyGraphReasoningBundles(
      reader,
      {
        startId: "med:MED001",
        relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
        claim: CLAIM,
      },
      BUILD,
    );

    expect(result.returned).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.bundles[0]).toMatchObject({
      verdict: "supported",
      verdictId: "V-01",
      abstained: false,
      pathValid: true,
      claimStatuses: ["complete"],
      conflicts: 0,
    });
    expect(result.bundles[0]!.evidenceItems).toHaveLength(1);
  });

  it("keeps truncation diagnostics instead of implying completeness", async () => {
    const reader: GraphReasoningBundleReader = {
      async readBundles() {
        return {
          bundles: [],
          returned: 0,
          total: null,
          truncated: true,
          cursor: "med:MED013|HAS_PRODUCT|product:1",
          diagnostics: {
            candidatePaths: 50,
            evaluatedPatterns: 16,
            filteredByPublication: { paths: 1, nodes: 2, edges: 3 },
            allowlistSkippedPatterns: 0,
            reasonCodes: ["filtered_by_publication_gate"],
          },
        };
      },
    };

    const result = await verifyGraphReasoningBundles(
      reader,
      {
        startId: "med:MED013",
        relationshipTypes: ["HAS_PRODUCT"],
        claim: CLAIM,
      },
      BUILD,
    );

    expect(result).toMatchObject({
      returned: 0,
      total: null,
      truncated: true,
      cursor: "med:MED013|HAS_PRODUCT|product:1",
    });
    expect(result.bundles).toEqual([]);
  });
});
