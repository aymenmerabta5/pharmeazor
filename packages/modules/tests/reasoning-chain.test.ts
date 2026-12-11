import { describe, expect, it } from "bun:test";

import {
  CHAIN_INTENTS,
  chainTemplates,
  evaluateChainExecution,
  executeReasoningChain,
  graphCommonEdgeProperties,
  graphCommonProperties,
  normalizeChainBudget,
  planReasoningChain,
  summarizeChainEvaluations,
  validateChainTemplates,
  type ChainGoldScenario,
  type ChainStepEdge,
  type ChainStepExpansionRequest,
  type ChainStepReader,
  type GraphEdge,
  type GraphNode,
  type GraphNodeLabel,
} from "@repo/modules/retrieval";

const MED001 = "med:MED001";
const MED002 = "med:MED002";
const MED003 = "med:MED003";
const P1 = "product:P1";
const P3 = "product:P3";
const P4 = "product:P4";
const P5 = "product:P5";
const S1 = "substance:S1";
const S2 = "substance:S2";
const S3 = "substance:S3";
const C1 = "class:C1";
const O1 = "org:O1";

function node(
  id: string,
  label: GraphNodeLabel,
  properties: Record<string, string | number | readonly string[]>,
  aliases: string[] = [],
): GraphNode {
  return {
    id,
    label,
    properties: { ...graphCommonProperties(id, id, aliases), ...properties },
  };
}

function edge(type: GraphEdge["type"], from: string, to: string): GraphEdge {
  const labels: Readonly<Record<string, GraphNodeLabel>> = {
    [MED001]: "MedicineGroup",
    [MED002]: "MedicineGroup",
    [MED003]: "MedicineGroup",
    [P1]: "MedicinalProduct",
    [P3]: "MedicinalProduct",
    [P4]: "MedicinalProduct",
    [P5]: "MedicinalProduct",
    [S1]: "Substance",
    [S2]: "Substance",
    [S3]: "Substance",
    [C1]: "TherapeuticClass",
    [O1]: "Organization",
  };
  return {
    type,
    from,
    to,
    fromLabel: labels[from]!,
    toLabel: labels[to]!,
    properties: graphCommonEdgeProperties(),
  };
}

const NODES: readonly GraphNode[] = [
  node(MED001, "MedicineGroup", { medicineId: "MED001", medicineIds: ["MED001"] }, ["paracétamol"]),
  node(MED002, "MedicineGroup", { medicineId: "MED002", medicineIds: ["MED002"] }, ["ibuprofène"]),
  node(MED003, "MedicineGroup", { medicineId: "MED003", medicineIds: ["MED003"] }, ["diclofénac"]),
  node(P1, "MedicinalProduct", {
    productKey: "P1",
    registrationNumber: "REG-P1",
    brand: "BRAND P1",
    registrationStatus: "registered",
  }),
  node(P3, "MedicinalProduct", {
    productKey: "P3",
    registrationNumber: "REG-P3",
    brand: "BRAND P3",
    registrationStatus: "registered",
  }),
  node(P4, "MedicinalProduct", {
    productKey: "P4",
    registrationNumber: "REG-P4",
    brand: "BRAND P4",
    registrationStatus: "registered",
  }),
  node(P5, "MedicinalProduct", {
    productKey: "P5",
    registrationNumber: "REG-P5",
    brand: "BRAND P5",
    registrationStatus: "registered",
  }),
  node(S1, "Substance", { dci: "S1", dciNorm: "S1" }),
  node(S2, "Substance", { dci: "S2", dciNorm: "S2" }),
  node(S3, "Substance", { dci: "S3", dciNorm: "S3" }),
  node(C1, "TherapeuticClass", { code: "C1" }),
  node(O1, "Organization", { name: "ORG ONE", nameNorm: "ORG ONE" }),
];

const EDGES: readonly GraphEdge[] = [
  edge("HAS_PRODUCT", MED001, P1),
  edge("HAS_PRODUCT", MED001, P3),
  edge("HAS_PRODUCT", MED002, P4),
  edge("HAS_PRODUCT", MED003, P5),
  edge("CONTAINS_SUBSTANCE", P1, S1),
  edge("CONTAINS_SUBSTANCE", P3, S2),
  edge("CONTAINS_SUBSTANCE", P4, S1),
  edge("CONTAINS_SUBSTANCE", P4, S2),
  edge("CONTAINS_SUBSTANCE", P5, S3),
  edge("CLASSIFIED_AS", P1, C1),
  edge("CLASSIFIED_AS", P3, C1),
  edge("CLASSIFIED_AS", P4, C1),
  edge("AUTHORIZATION_HOLDER", P1, O1),
];

function fixtureReader(
  options: {
    readonly failStart?: boolean;
  } = {},
): ChainStepReader {
  const byId = new Map(NODES.map((entry) => [entry.id, entry]));
  const edges = EDGES;

  return {
    async readNode(id) {
      if (options.failStart) throw new Error("reader unavailable");
      return byId.get(id) ?? null;
    },
    async expand(request: ChainStepExpansionRequest) {
      const matched: ChainStepEdge[] = [];
      for (const candidate of edges) {
        if (candidate.type !== request.edgeType) continue;
        for (const fromId of request.fromIds) {
          const connected =
            request.direction === "forward" ? candidate.from === fromId : candidate.to === fromId;
          if (!connected) continue;
          const neighborId = request.direction === "forward" ? candidate.to : candidate.from;
          const neighbor = byId.get(neighborId);
          if (!neighbor || neighbor.label !== request.toLabel) continue;
          matched.push({
            edge: {
              type: candidate.type,
              from: candidate.from,
              to: candidate.to,
              properties: candidate.properties,
            },
            node: neighbor,
          });
        }
      }
      matched.sort((left, right) => left.node.id.localeCompare(right.node.id));
      return { edges: matched.slice(0, request.limit), truncated: matched.length > request.limit };
    },
  };
}

function plan(intent: string, startId: string) {
  const result = planReasoningChain({ intent, startId });
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}

const SUBSTANCE_GOLD: ChainGoldScenario = {
  chainId: "CH-TEST-01",
  intent: "other_dossiers_sharing_substance",
  startId: MED001,
  expectedDepth: 4,
  expectedTargets: [MED002],
};

describe("chain templates and planner", () => {
  it("accepts only the closed template list", () => {
    const validation = validateChainTemplates();
    expect(validation.issues).toEqual([]);
    expect(validation.ok).toBe(true);
    expect(chainTemplates().map((template) => template.intent)).toEqual([...CHAIN_INTENTS]);
    expect(chainTemplates().map((template) => template.steps.length)).toEqual([4, 3, 3, 2]);
  });

  it("plans each registered intent with the exact depth", () => {
    expect(plan("other_dossiers_sharing_substance", MED001).depth).toBe(4);
    expect(plan("other_products_sharing_substance", MED001).depth).toBe(3);
    expect(plan("products_sharing_therapeutic_class", MED001).depth).toBe(3);
    expect(plan("authorization_holders_of_dossier", MED001).depth).toBe(2);
  });

  it("marks plans deeper than the user-facing surface", () => {
    expect(plan("authorization_holders_of_dossier", MED001).exceedsUserFacingDepth).toBe(false);
    expect(plan("other_products_sharing_substance", MED001).exceedsUserFacingDepth).toBe(true);
    expect(plan("products_sharing_therapeutic_class", MED001).exceedsUserFacingDepth).toBe(true);
    expect(plan("other_dossiers_sharing_substance", MED001).exceedsUserFacingDepth).toBe(true);
  });

  it("rejects unknown intents instead of guessing", () => {
    const result = planReasoningChain({ intent: "summarise_the_corpus", startId: MED001 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("unknown_intent");
      expect(result.allowedIntents).toEqual([...CHAIN_INTENTS]);
    }
  });

  it("rejects a start id that does not match the template label", () => {
    const result = planReasoningChain({
      intent: "other_dossiers_sharing_substance",
      startId: P1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("invalid_start_id");
  });

  it("rejects a prefix with no identity", () => {
    const result = planReasoningChain({
      intent: "other_dossiers_sharing_substance",
      startId: "med:",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("invalid_start_id");
  });
});

describe("bounded beam executor", () => {
  it("finds the four-hop other-dossier target and excludes the seed", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const result = await executeReasoningChain(chain, fixtureReader());

    expect(result.truncated).toBe(false);
    expect(result.total).toBe(1);
    expect(result.targets.map((target) => target.node.id)).toEqual([MED002]);
    expect(result.targets[0]?.path.edges.map((step) => step.type)).toEqual([
      "HAS_PRODUCT",
      "CONTAINS_SUBSTANCE",
      "CONTAINS_SUBSTANCE",
      "HAS_PRODUCT",
    ]);
    expect(result.targets[0]?.path.nodes.map((entry) => entry.id)).toEqual([
      MED001,
      P1,
      S1,
      P4,
      MED002,
    ]);
    expect(result.targets[0]?.path.nodes.map((entry) => entry.label)).toEqual([
      "MedicineGroup",
      "MedicinalProduct",
      "Substance",
      "MedicinalProduct",
      "MedicineGroup",
    ]);
    expect(result.diagnostics.steps.map((step) => step.expanded)).toEqual([2, 2, 4, 1]);
    expect(result.diagnostics.invalidPaths).toBe(0);
  });

  it("excludes the dossier's own products from a class chain", async () => {
    const chain = plan("products_sharing_therapeutic_class", MED001);
    const result = await executeReasoningChain(chain, fixtureReader());

    expect(result.targets.map((target) => target.node.id)).toEqual([P4]);
    expect(result.targets[0]?.path.nodes.map((entry) => entry.id)).toEqual([MED001, P1, C1, P4]);
    expect(result.total).toBe(1);
  });

  it("ends a two-hop chain at a provenance-only organisation", async () => {
    const chain = plan("authorization_holders_of_dossier", MED001);
    const result = await executeReasoningChain(chain, fixtureReader());

    expect(result.targets.map((target) => target.node.id)).toEqual([O1]);
    expect(result.targets[0]?.path.edges.at(-1)?.type).toBe("AUTHORIZATION_HOLDER");
    expect(result.truncated).toBe(false);
  });

  it("reports an empty closure as an exact zero, not as truncation", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED003);
    const result = await executeReasoningChain(chain, fixtureReader());

    expect(result.targets).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.truncated).toBe(false);
    expect(result.diagnostics.stopReason).toBe("completed");
  });

  it("never claims a total after beam trimming", async () => {
    const chain = plan("products_sharing_therapeutic_class", MED001);
    const result = await executeReasoningChain(chain, fixtureReader(), { beamWidth: 1 });

    expect(result.truncated).toBe(true);
    expect(result.total).toBeNull();
    expect(result.diagnostics.reasonCodes).toContain("beam_width_trimmed");
    expect(result.targets.map((target) => target.node.id)).toEqual([P4]);
  });

  it("never claims a total after an expansion limit", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const result = await executeReasoningChain(chain, fixtureReader(), {
      expansionLimit: 1,
      beamWidth: 16,
    });

    expect(result.truncated).toBe(true);
    expect(result.total).toBeNull();
    expect(result.diagnostics.reasonCodes).toContain("expansion_truncated");
  });

  it("stops on the node budget and says so", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const result = await executeReasoningChain(chain, fixtureReader(), {
      maxNodesRead: 3,
      expansionLimit: 10,
    });

    expect(result.truncated).toBe(true);
    expect(result.total).toBeNull();
    expect(result.diagnostics.stopReason).toBe("node_budget");
    expect(result.diagnostics.nodesRead).toBeLessThanOrEqual(3);
    expect(result.diagnostics.reasonCodes).toContain("node_budget_exceeded");
  });

  it("rejects an expansion that does not attach to the current frontier", async () => {
    const chain = plan("authorization_holders_of_dossier", MED001);
    const base = fixtureReader();
    const bogus: ChainStepReader = {
      readNode: (id) => base.readNode(id),
      async expand(request) {
        const expansion = await base.expand(request);
        if (request.edgeType !== "AUTHORIZATION_HOLDER") return expansion;
        return {
          edges: [
            ...expansion.edges,
            {
              edge: {
                type: "AUTHORIZATION_HOLDER",
                from: P4,
                to: O1,
                properties: graphCommonEdgeProperties(),
              },
              node: NODES.find((entry) => entry.id === O1)!,
            },
          ],
          truncated: false,
        };
      },
    };
    const result = await executeReasoningChain(chain, bogus);

    expect(result.targets.map((target) => target.node.id)).toEqual([O1]);
    expect(result.diagnostics.rejectedExpansions).toBe(1);
    expect(result.diagnostics.reasonCodes).toContain("invalid_expansion");
    // A rejected candidate means the closure is not provably complete.
    expect(result.truncated).toBe(true);
    expect(result.total).toBeNull();
  });

  it("marks an all-rejected expansion as truncated instead of an exact zero", async () => {
    const chain = plan("authorization_holders_of_dossier", MED001);
    const base = fixtureReader();
    const bogus: ChainStepReader = {
      readNode: (id) => base.readNode(id),
      async expand(request) {
        const expansion = await base.expand(request);
        return {
          edges: expansion.edges.map((entry) => ({
            ...entry,
            edge: { ...entry.edge, to: P5 },
          })),
          truncated: false,
        };
      },
    };
    const result = await executeReasoningChain(chain, bogus);

    expect(result.targets).toEqual([]);
    expect(result.diagnostics.rejectedExpansions).toBeGreaterThan(0);
    expect(result.diagnostics.stopReason).toBe("expansion_empty");
    expect(result.truncated).toBe(true);
    expect(result.total).toBeNull();
  });

  it("reports a reader failure instead of inventing a closure", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const result = await executeReasoningChain(chain, fixtureReader({ failStart: true }));

    expect(result.targets).toEqual([]);
    expect(result.total).toBeNull();
    expect(result.truncated).toBe(true);
    expect(result.diagnostics.stopReason).toBe("reader_error");
  });

  it("returns the same targets and paths on repeated runs", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const first = await executeReasoningChain(chain, fixtureReader());
    const second = await executeReasoningChain(chain, fixtureReader());
    expect(second.targets.map((target) => target.node.id)).toEqual(
      first.targets.map((target) => target.node.id),
    );
    expect(second.targets[0]?.path).toEqual(first.targets[0]?.path);
  });
});

describe("chain metrics", () => {
  it("scores a complete exact match as precision and recall 1", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const result = await executeReasoningChain(chain, fixtureReader());
    const evaluation = evaluateChainExecution(result, SUBSTANCE_GOLD);

    expect(evaluation.exactMatch).toBe(true);
    expect(evaluation.precision).toBe(1);
    expect(evaluation.recall).toBe(1);
    expect(evaluation.f1).toBe(1);
    expect(evaluation.pathDepthCorrect).toBe(true);
    expect(evaluation.traversalCompleted).toBe(true);
    expect(evaluation.truncated).toBe(false);
  });

  it("does not report a truncated run as traversal completed", async () => {
    const chain = plan("products_sharing_therapeutic_class", MED001);
    const result = await executeReasoningChain(chain, fixtureReader(), { beamWidth: 1 });
    const evaluation = evaluateChainExecution(result, {
      chainId: "CH-TEST-TRUNCATED",
      intent: "products_sharing_therapeutic_class",
      startId: MED001,
      expectedDepth: 3,
      expectedTargets: [P4],
    });

    expect(result.truncated).toBe(true);
    expect(evaluation.truncated).toBe(true);
    expect(evaluation.traversalCompleted).toBe(false);
  });

  it("scores a wrong target as a false positive and a miss as a false negative", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED001);
    const result = await executeReasoningChain(chain, fixtureReader());
    const evaluation = evaluateChainExecution(result, {
      ...SUBSTANCE_GOLD,
      expectedTargets: [P1],
    });

    expect(evaluation.truePositives).toEqual([]);
    expect(evaluation.falsePositives).toEqual([MED002]);
    expect(evaluation.falseNegatives).toEqual([P1]);
    expect(evaluation.precision).toBe(0);
    expect(evaluation.recall).toBe(0);
    expect(evaluation.exactMatch).toBe(false);
  });

  it("treats empty-against-empty as an exact match", async () => {
    const chain = plan("other_dossiers_sharing_substance", MED003);
    const result = await executeReasoningChain(chain, fixtureReader());
    const evaluation = evaluateChainExecution(result, {
      chainId: "CH-TEST-NEGATIVE",
      intent: "other_dossiers_sharing_substance",
      startId: MED003,
      expectedDepth: 4,
      expectedTargets: [],
    });

    expect(evaluation.precision).toBe(1);
    expect(evaluation.recall).toBe(1);
    expect(evaluation.f1).toBe(1);
    expect(evaluation.exactMatch).toBe(true);
  });

  it("summarises with explicit micro denominators", async () => {
    const summary = summarizeChainEvaluations([
      {
        chainId: "A",
        intent: "authorization_holders_of_dossier",
        startId: MED001,
        depth: 2,
        predicted: [O1],
        gold: [O1, "org:O2"],
        truePositives: [O1],
        falsePositives: [],
        falseNegatives: ["org:O2"],
        precision: 1,
        recall: 0.5,
        f1: 2 / 3,
        exactMatch: false,
        traversalCompleted: true,
        pathDepthCorrect: true,
        truncated: false,
        total: 1,
      },
      {
        chainId: "B",
        intent: "other_dossiers_sharing_substance",
        startId: MED001,
        depth: 4,
        predicted: [MED002, P1],
        gold: [MED002],
        truePositives: [MED002],
        falsePositives: [P1],
        falseNegatives: [],
        precision: 0.5,
        recall: 1,
        f1: 2 / 3,
        exactMatch: false,
        traversalCompleted: true,
        pathDepthCorrect: true,
        truncated: false,
        total: 2,
      },
    ]);

    expect(summary.scenarios).toBe(2);
    expect(summary.exactMatches).toBe(0);
    expect(summary.truePositives).toBe(2);
    expect(summary.falsePositives).toBe(1);
    expect(summary.falseNegatives).toBe(1);
    expect(summary.microPrecision).toBeCloseTo(2 / 3);
    expect(summary.microRecall).toBeCloseTo(2 / 3);
    expect(summary.microF1).toBeCloseTo(2 / 3);
  });

  it("rejects budgets outside the bounded range", () => {
    expect(() => normalizeChainBudget({ beamWidth: 0 })).toThrow();
    expect(() => normalizeChainBudget({ expansionLimit: 10_000_000 })).toThrow();
    expect(() => normalizeChainBudget({ maxNodesRead: 1.5 })).toThrow();
    expect(normalizeChainBudget({ beamWidth: 2, expansionLimit: 3, maxNodesRead: 4 })).toEqual({
      beamWidth: 2,
      expansionLimit: 3,
      maxNodesRead: 4,
    });
  });
});
