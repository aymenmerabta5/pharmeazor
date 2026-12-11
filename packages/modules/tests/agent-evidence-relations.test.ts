import { describe, expect, it } from "bun:test";
import { agentEvidenceFromOutputs, type AgentEvidenceRelation } from "@repo/contracts";

/**
 * The trace relation list is a deterministic projection.
 *
 * Graph edges come from a validated reasoning path, interaction rows from the
 * ANSM lookup, and source overlaps from the measured authority overlaps. None
 * of them is authored by the model, and nothing here can add a relation the
 * tools did not return.
 */

const CHUNK_A = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const CHUNK_B = "MED001__SRC_WHO__DOC002__smpc#dosage-0#0";

function reasoningOutput(): Record<string, unknown> {
  return {
    ok: true,
    path: {
      nodes: [
        { id: "product:p1", label: "DOLIPRANE", kind: "MedicinalProduct" },
        { id: "substance:s1", label: "PARACETAMOL", kind: "Substance" },
      ],
      relations: [
        {
          type: "CONTAINS_SUBSTANCE",
          from: "product:p1",
          to: "substance:s1",
          fromLabel: "DOLIPRANE",
          toLabel: "PARACETAMOL",
          direction: "forward",
        },
      ],
      depth: 1,
      maxDepth: 4,
      schemaVersion: "kg-v1",
      depthPolicy: "kg-v1:forward+explicit-reverse:max-4",
    },
  };
}

function interactionOutput(): Record<string, unknown> {
  return {
    a: "PARACETAMOL",
    b: "WARFARIN",
    disclaimer: "Interaction data is a screening aid.",
    absenceNotice: "",
    noListedInteraction: false,
    interactions: [
      {
        pairKey: "paracetamol|warfarin",
        a: "PARACETAMOL",
        b: "WARFARIN",
        severity: "major",
        severityRank: 4,
        severityLabels: ["Major"],
        riskText: "Increased bleeding risk.",
        sourcePages: [12],
        sourceId: "SRC_ANSM",
        sourceUrl: "https://example.test/ansm",
        edition: "2026",
      },
    ],
  };
}

function conflictSearchOutput(): Record<string, unknown> {
  return {
    chunks: [
      {
        chunkId: CHUNK_A,
        content: "La dose est de 500 mg.",
        sourceName: "ANPP SmPC",
        authorityLevel: 1,
        sourceUrls: ["https://example.test/anpp"],
      },
      {
        chunkId: CHUNK_B,
        content: "La dose est de 1000 mg.",
        sourceName: "WHO Model Formulary",
        authorityLevel: 2,
        sourceUrls: ["https://example.test/who"],
      },
    ],
    authorityOverlaps: [
      {
        entries: [
          { chunkId: CHUNK_A, sourceName: "ANPP SmPC", authorityLevel: 1 },
          { chunkId: CHUNK_B, sourceName: "WHO Model Formulary", authorityLevel: 2 },
        ],
        preferredChunkId: CHUNK_A,
        conflictType: "authority",
        medicineIds: ["MED001"],
        sectionCodes: ["dosage"],
        numericDivergence: ["500 vs 1000"],
        numbersCompared: true,
      },
    ],
  };
}

function keys(relations: readonly AgentEvidenceRelation[]): string[] {
  return relations.map((relation) => relation.key);
}

describe("agent evidence relations", () => {
  it("projects the validated reasoning path as graph edges", () => {
    const evidence = agentEvidenceFromOutputs([], "DOLIPRANE contains PARACETAMOL.", null, {
      reasoning: [reasoningOutput()],
    });

    expect(evidence).not.toBeNull();
    expect(evidence?.relations).toEqual([
      {
        key: "graph:CONTAINS_SUBSTANCE:product:p1:substance:s1",
        kind: "graph_edge",
        type: "CONTAINS_SUBSTANCE",
        from: "product:p1",
        to: "substance:s1",
        fromLabel: "DOLIPRANE",
        toLabel: "PARACETAMOL",
        direction: "forward",
        sourceName: null,
        chunkId: null,
        detail: null,
      },
    ]);
  });

  it("keeps reasoning evidence alive when no corpus search ran", () => {
    const evidence = agentEvidenceFromOutputs([], "No citation in this sentence.", null, {
      reasoning: [reasoningOutput()],
    });

    expect(evidence?.searchCount).toBe(0);
    expect(evidence?.documents).toEqual([]);
    expect(keys(evidence?.relations ?? [])).toEqual([
      "graph:CONTAINS_SUBSTANCE:product:p1:substance:s1",
    ]);
  });

  it("projects each interaction row as one relation", () => {
    const evidence = agentEvidenceFromOutputs([], "Check bleeding risk.", null, {
      interactions: [interactionOutput()],
    });

    const relation = evidence?.relations[0];
    expect(relation?.kind).toBe("interaction");
    expect(relation?.type).toBe("major");
    expect(relation?.from).toBe("PARACETAMOL");
    expect(relation?.to).toBe("WARFARIN");
    expect(relation?.detail).toBe("Increased bleeding risk.");
    expect(relation?.sourceName).toBe("SRC_ANSM");
  });

  it("projects each flagged source as an overlap with the retained source", () => {
    const evidence = agentEvidenceFromOutputs(
      [conflictSearchOutput()],
      "The sources differ.",
      null,
    );

    expect(evidence?.conflicts).toHaveLength(1);
    const relation = evidence?.relations[0];
    expect(relation?.kind).toBe("source_overlap");
    expect(relation?.type).toBe("authority");
    expect(relation?.fromLabel).toBe("WHO Model Formulary");
    expect(relation?.toLabel).toBe("ANPP SmPC");
    expect(relation?.chunkId).toBe(CHUNK_B);
    expect(relation?.detail).toBe("500 vs 1000");
  });

  it("bounds the relation list and drops duplicate keys", () => {
    const evidence = agentEvidenceFromOutputs([], "Same path twice.", null, {
      reasoning: [reasoningOutput(), reasoningOutput()],
    });
    expect(keys(evidence?.relations ?? [])).toHaveLength(1);
  });
});
