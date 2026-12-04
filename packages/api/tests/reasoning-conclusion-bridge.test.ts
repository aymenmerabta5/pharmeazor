import { describe, expect, it } from "bun:test";

import {
  buildRegistryGraph,
  type GraphEdge,
  type GraphEdgeFact,
  type GraphLifecycle,
  type GraphNode,
  type GraphNodeFact,
  type ReasoningEvidenceBundle,
} from "@repo/modules/retrieval";

import { deriveReasoningConclusion } from "../src/adapters/reasoning/conclusion-bridge";

const BUILD_ID = "kg-build-bridge-test";
const ARTIFACT = "a".repeat(64);

function graphInput() {
  return {
    sources: [
      {
        sourceId: "SANTE_MSP",
        name: "Ministere de la Sante",
        authorityLevel: 1,
        jurisdiction: "Algeria",
      },
      {
        sourceId: "PHARMNET_CATALOG",
        name: "PharmNet",
        authorityLevel: 4,
        jurisdiction: "Algeria",
      },
    ],
    medicines: [
      {
        medicineId: "MED001",
        label: "paracetamol",
        dci: "paracetamol",
        atcCode: "N02BE01",
        therapeuticClass: "Antalgiques",
      },
    ],
    products: [
      {
        productKey: "doliprane-key",
        registrationNumber: "201/03 B 007/00/24",
        registrationNorm: "201/03B007/00/24",
        brand: "DOLIPRANE",
        brandNorm: "DOLIPRANE",
        dci: "paracetamol",
        dciNorm: "PARACETAMOL",
        dciCode: "03 B 007",
        form: "COMPRIME",
        dosage: "100MG",
        pack: "B/20",
        schedule: null,
        holder: "SANOFI",
        holderCountry: "ALGERIE",
        productType: "GE",
        registrationStatus: "registered",
        withdrawalDate: null,
        isCombination: false,
        inScope: true,
        medicineIds: ["MED001"],
        sources: ["SANTE_MSP", "PHARMNET_CATALOG"],
      },
    ],
    documents: [],
  };
}

function lifecycle(properties: Readonly<Record<string, unknown>>): GraphLifecycle {
  return {
    publicationState: String(properties.publicationState),
    reviewState: String(properties.reviewState),
    observationState: String(properties.observationState),
    schemaVersion: String(properties.schemaVersion),
  };
}

function nodeFact(node: GraphNode): GraphNodeFact {
  return {
    kind: "node",
    bundleId: `node:${node.id}`,
    graphId: node.id,
    label: node.label,
    lifecycle: lifecycle(node.properties),
    properties: node.properties,
    buildId: BUILD_ID,
  };
}

function edgeFact(edge: GraphEdge): GraphEdgeFact {
  return {
    kind: "edge",
    bundleId: `edge:${edge.type}:${edge.from}:${edge.to}`,
    type: edge.type,
    from: edge.from,
    to: edge.to,
    fromLabel: edge.fromLabel,
    toLabel: edge.toLabel,
    lifecycle: lifecycle(edge.properties),
    properties: edge.properties,
    buildId: BUILD_ID,
  };
}

function bundleFor(
  question: string,
  options: { readonly claims?: boolean } = {},
): ReasoningEvidenceBundle {
  const graph = buildRegistryGraph(graphInput());
  const product = graph.nodes.find((node) => node.label === "MedicinalProduct")!;
  const source = graph.nodes.find(
    (node) => node.label === "Source" && node.properties.sourceId === "SANTE_MSP",
  )!;
  const registeredIn = graph.edges.find(
    (edge) => edge.type === "REGISTERED_IN" && edge.from === product.id && edge.to === source.id,
  )!;
  const facts = [...graph.nodes.map(nodeFact), ...graph.edges.map(edgeFact)];
  const claims =
    options.claims === false
      ? []
      : [
          {
            kind: "claim" as const,
            bundleId: `claim:${product.id}:SANTE_MSP:registrationStatus`,
            subjectId: product.id,
            field: "registrationStatus",
            value: "registered",
            sourceId: "SANTE_MSP",
            sourceUrl: null,
            authorityLevel: 1,
            rowReference: String(product.properties.productKey),
            observedAt: null,
            subjectLifecycle: lifecycle(product.properties),
            relationshipLifecycle: lifecycle(registeredIn.properties),
            sourceLifecycle: lifecycle(source.properties),
            buildId: BUILD_ID,
          },
        ];
  return {
    bundleId: "bundle:bridge-test",
    question,
    verdict: "evidence_only",
    schemaVersion: "kg-v1",
    buildId: BUILD_ID,
    artifactSha256: ARTIFACT,
    facts,
    textEvidence: [],
    claims,
    allowedSourceUrls: [],
    limitations: [],
    truncated: false,
  };
}

const build = {
  buildId: BUILD_ID,
  artifactSha256: ARTIFACT,
  edgeCounts: { HAS_ROUTE: 0, CONTAINS_SUBSTANCE: 1, HAS_PRODUCT: 1 },
};

describe("reasoning conclusion bridge", () => {
  it("uses the real registry graph and Person 1 engine for a supported registration claim", () => {
    const conclusion = deriveReasoningConclusion({
      bundle: bundleFor("What is the registration status of DOLIPRANE?"),
      build,
    });

    expect(conclusion?.verdict).toBe("supported");
    expect(conclusion?.verdictId).toBe("V-01");
    expect(conclusion?.appliedRule).toBe("R-01");
    expect(conclusion?.pathValidation?.valid).toBe(true);
    expect(conclusion?.evidence.claims[0]?.status).toBe("complete");
  });

  it("derives a composition claim from the exact CONTAINS_SUBSTANCE edge", () => {
    const conclusion = deriveReasoningConclusion({
      bundle: bundleFor("Which active substance does DOLIPRANE contain?"),
      build,
    });

    expect(conclusion?.verdict).toBe("supported");
    expect(
      conclusion?.evidence.claims.some((claim) => claim.input.field === "activeSubstance"),
    ).toBe(true);
  });

  it("derives a membership claim from the exact HAS_PRODUCT edge", () => {
    const conclusion = deriveReasoningConclusion({
      bundle: bundleFor("Is DOLIPRANE in MED001?"),
      build,
    });

    expect(conclusion?.verdict).toBe("supported");
    expect(conclusion?.evidence.claims.some((claim) => claim.input.field === "membership")).toBe(
      true,
    );
  });

  it("reports a verified multi-source conflict without choosing a winner", () => {
    const bundle = bundleFor("What is the registration status of DOLIPRANE?");
    const product = bundle.facts.find(
      (fact) => fact.kind === "node" && fact.label === "MedicinalProduct",
    );
    const pharmnet = bundle.facts.find(
      (fact) =>
        fact.kind === "node" &&
        fact.label === "Source" &&
        fact.properties.sourceId === "PHARMNET_CATALOG",
    );
    if (!product || product.kind !== "node" || !pharmnet || pharmnet.kind !== "node") {
      throw new Error("fixture is missing the conflict nodes");
    }
    const secondClaim = {
      ...bundle.claims[0]!,
      bundleId: `claim:${product.graphId}:PHARMNET_CATALOG:registrationStatus`,
      value: "withdrawn",
      sourceId: "PHARMNET_CATALOG",
      sourceLifecycle: pharmnet.lifecycle,
    };
    const conclusion = deriveReasoningConclusion({
      bundle: { ...bundle, claims: [...bundle.claims, secondClaim] },
      build,
    });

    expect(conclusion?.verdict).toBe("conflict");
    expect(conclusion?.evidence.conflicts[0]?.winner).toBeNull();
    expect(conclusion?.evidence.conflicts[0]?.values).toEqual(["registered", "withdrawn"]);
  });

  it("uses the buildup absence proof for a route only when the edge type is unpopulated", () => {
    const conclusion = deriveReasoningConclusion({
      bundle: bundleFor("What route is recorded for DOLIPRANE?"),
      build,
    });

    expect(conclusion?.verdict).toBe("not_recorded");
    expect(conclusion?.verdictId).toBe("V-03");
    expect(conclusion?.reasonCode).toBe("edge_type_unpopulated");
  });

  it("maps a lifecycle exclusion from the graph path to excluded_unpublished", () => {
    const base = bundleFor("What is the registration status of DOLIPRANE?");
    const unpublished = base.facts.map((fact) =>
      fact.kind === "node" && fact.label === "MedicinalProduct"
        ? {
            ...fact,
            lifecycle: {
              ...fact.lifecycle!,
              publicationState: "unpublished",
              reviewState: "pending",
              observationState: "quarantined",
            },
          }
        : fact,
    );
    const conclusion = deriveReasoningConclusion({
      bundle: { ...base, facts: unpublished, claims: [] },
      build,
    });

    expect(conclusion?.verdict).toBe("excluded_unpublished");
    expect(conclusion?.verdictId).toBe("V-08");
    expect(conclusion?.reasonCode).toBe("filtered_by_publication_gate");
  });

  it("does not invent a conclusion without build identity or matching facts", () => {
    expect(
      deriveReasoningConclusion({
        bundle: bundleFor("What is the registration status of DOLIPRANE?"),
        build: null,
      }),
    ).toBeNull();
    expect(
      deriveReasoningConclusion({
        bundle: {
          ...bundleFor("What is the registration status of DOLIPRANE?"),
          buildId: "another-build",
        },
        build,
      }),
    ).toBeNull();
  });
});
