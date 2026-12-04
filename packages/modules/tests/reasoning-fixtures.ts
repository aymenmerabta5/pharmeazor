import { createHash } from "node:crypto";

import { GRAPH_CHUNKING_PROFILE, graphDocumentSnapshotId } from "@repo/modules/retrieval";
import type {
  GraphEdgeFact,
  GraphEvidenceClaim,
  GraphLifecycle,
  GraphNodeFact,
  GraphTextEvidenceFact,
  ReasoningEvidenceBundle,
  ReasoningModelOutput,
} from "@repo/modules/retrieval";

export const BUILD_ID = "kg-build-reasoning-fixture";
export const ARTIFACT_SHA256 = sha256("reasoning-artifact");
export const ALLOWED_URL = "https://example.test/sources/anpp";
export const ARTIFACT_ID = "ART_REASONING_001";
export const CONFIG_HASH = sha256("reasoning-config");
export const RAW_CONTENT =
  "DOLIPRANE 100MG contains PARACETAMOL. The register records it as registered.";
export const DOCUMENT_HASH = sha256(RAW_CONTENT);
export const SNAPSHOT_ID = graphDocumentSnapshotId(
  GRAPH_CHUNKING_PROFILE,
  CONFIG_HASH,
  ARTIFACT_ID,
  DOCUMENT_HASH,
);
export const QUOTE = "PARACETAMOL";
export const LOCAL_START = RAW_CONTENT.indexOf(QUOTE);
export const LOCAL_END = LOCAL_START + QUOTE.length;

export const PRODUCT_ID = "product:c8d2066067e6582f4e624b739021c1c1";
export const MEDICINE_ID = "med:MED001";
export const SUBSTANCE_ID = "substance:PARACETAMOL";
export const SOURCE_ID = "source:SANTE_MSP";
export const PHARMNET_SOURCE_ID = "source:PHARMNET_CATALOG";

export const LIFECYCLE: GraphLifecycle = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
  schemaVersion: "kg-v1",
};

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function node(
  graphId: string,
  label: GraphNodeFact["label"],
  properties: GraphNodeFact["properties"],
): GraphNodeFact {
  return {
    kind: "node",
    bundleId: `node:${graphId}`,
    graphId,
    label,
    lifecycle: LIFECYCLE,
    properties,
    buildId: BUILD_ID,
  };
}

export function edge(
  type: GraphEdgeFact["type"],
  from: string,
  to: string,
  fromLabel: GraphEdgeFact["fromLabel"],
  toLabel: GraphEdgeFact["toLabel"],
): GraphEdgeFact {
  return {
    kind: "edge",
    bundleId: `edge:${type}:${from}:${to}`,
    type,
    from,
    to,
    fromLabel,
    toLabel,
    lifecycle: LIFECYCLE,
    properties: {},
    buildId: BUILD_ID,
  };
}

export function textEvidence(): GraphTextEvidenceFact {
  return {
    kind: "text_span",
    bundleId: "text:ev_fixture_1",
    evidenceId: "ev_fixture_1",
    entityId: PRODUCT_ID,
    sourceId: "SANTE_MSP",
    quote: QUOTE,
    rawContent: RAW_CONTENT,
    documentContent: RAW_CONTENT,
    snapshot: {
      profile: GRAPH_CHUNKING_PROFILE,
      configHash: CONFIG_HASH,
      documentContentSha256: DOCUMENT_HASH,
      artifactId: ARTIFACT_ID,
      documentSnapshotId: SNAPSHOT_ID,
      rawContentSha256: sha256(RAW_CONTENT),
      quoteSha256: sha256(QUOTE),
      offsetEncoding: "utf16-code-unit",
      localStart: LOCAL_START,
      localEnd: LOCAL_END,
      documentStart: LOCAL_START,
      documentEnd: LOCAL_END,
    },
    entityLifecycle: LIFECYCLE,
    relationshipLifecycle: LIFECYCLE,
    evidenceLifecycle: LIFECYCLE,
    sourceUrls: [ALLOWED_URL],
    buildId: BUILD_ID,
  };
}

export function claim(overrides: Partial<GraphEvidenceClaim> = {}): GraphEvidenceClaim {
  const base: GraphEvidenceClaim = {
    kind: "claim",
    bundleId: `claim:${PRODUCT_ID}:SANTE_MSP:registrationStatus`,
    subjectId: PRODUCT_ID,
    field: "registrationStatus",
    value: "registered",
    sourceId: "SANTE_MSP",
    sourceUrl: ALLOWED_URL,
    authorityLevel: 2,
    rowReference: "201/03 B 007/00/24",
    observedAt: "2026-01-01T00:00:00.000Z",
    subjectLifecycle: LIFECYCLE,
    relationshipLifecycle: LIFECYCLE,
    sourceLifecycle: LIFECYCLE,
    buildId: BUILD_ID,
  };
  return { ...base, ...overrides };
}

export function validBundle(): ReasoningEvidenceBundle {
  const nodes = [
    node(MEDICINE_ID, "MedicineGroup", {
      label: "paracetamol",
      medicineId: "MED001",
      medicineIds: ["MED001"],
    }),
    node(PRODUCT_ID, "MedicinalProduct", {
      brand: "DOLIPRANE",
      dosage: "100MG",
      registrationNumber: "201/03 B 007/00/24",
      registrationStatus: "registered",
      dci: "PARACETAMOL",
      medicineIds: ["MED001"],
    }),
    node(SUBSTANCE_ID, "Substance", {
      dci: "PARACETAMOL",
      dciNorm: "PARACETAMOL",
    }),
    node(SOURCE_ID, "Source", {
      sourceId: "SANTE_MSP",
      name: "Ministere de la Sante",
      authorityLevel: 2,
    }),
  ];
  return {
    bundleId: "bundle:fixture:supported",
    question: "Which active substance does DOLIPRANE 100 mg contain?",
    verdict: "supported",
    schemaVersion: "kg-v1",
    buildId: BUILD_ID,
    artifactSha256: ARTIFACT_SHA256,
    facts: [
      ...nodes,
      edge("HAS_PRODUCT", MEDICINE_ID, PRODUCT_ID, "MedicineGroup", "MedicinalProduct"),
      edge("CONTAINS_SUBSTANCE", PRODUCT_ID, SUBSTANCE_ID, "MedicinalProduct", "Substance"),
      edge("REGISTERED_IN", PRODUCT_ID, SOURCE_ID, "MedicinalProduct", "Source"),
    ],
    textEvidence: [textEvidence()],
    claims: [claim()],
    allowedSourceUrls: [ALLOWED_URL],
    limitations: ["Composition is a register fact, not an indication."],
    truncated: false,
  };
}

export function conflictingBundle(): ReasoningEvidenceBundle {
  const base = validBundle();
  const secondSource = node(PHARMNET_SOURCE_ID, "Source", {
    sourceId: "PHARMNET_CATALOG",
    name: "Pharm'Net catalogue",
    authorityLevel: 4,
  });
  return {
    ...base,
    bundleId: "bundle:fixture:conflict",
    question: "What is the registration status of DOLIPRANE 100 mg?",
    verdict: "supported",
    facts: [
      ...base.facts,
      secondSource,
      edge("REGISTERED_IN", PRODUCT_ID, PHARMNET_SOURCE_ID, "MedicinalProduct", "Source"),
    ],
    claims: [
      claim(),
      claim({
        bundleId: `claim:${PRODUCT_ID}:PHARMNET_CATALOG:registrationStatus`,
        value: "withdrawn",
        sourceId: "PHARMNET_CATALOG",
        sourceUrl: ALLOWED_URL,
        authorityLevel: 4,
        rowReference: "201/03 B 007/00/24",
      }),
    ],
  };
}

export function validModelOutput(): ReasoningModelOutput {
  const edgeId = `edge:CONTAINS_SUBSTANCE:${PRODUCT_ID}:${SUBSTANCE_ID}`;
  return {
    answer: "DOLIPRANE 100 mg contains PARACETAMOL [text:ev_fixture_1].",
    explanation: "The verified composition edge and the exact text span agree [text:ev_fixture_1].",
    citations: ["text:ev_fixture_1", edgeId, `node:${PRODUCT_ID}`, claim().bundleId],
    sourceUrls: [ALLOWED_URL],
    claims: [
      {
        text: "DOLIPRANE 100 mg contains PARACETAMOL.",
        citationIds: ["text:ev_fixture_1", edgeId, `node:${PRODUCT_ID}`],
      },
      {
        text: "The register records the product as registered.",
        citationIds: [claim().bundleId],
      },
    ],
    relationships: [
      {
        type: "CONTAINS_SUBSTANCE",
        from: PRODUCT_ID,
        to: SUBSTANCE_ID,
      },
    ],
    limitations: ["This is composition, not an indication or dose."],
    conflictStatus: "none",
    conflictClaimIds: [],
    confidence: "high",
    verdict: "supported",
  };
}

export function conflictModelOutput(): ReasoningModelOutput {
  const ids = [
    `claim:${PRODUCT_ID}:SANTE_MSP:registrationStatus`,
    `claim:${PRODUCT_ID}:PHARMNET_CATALOG:registrationStatus`,
  ];
  return {
    answer:
      "The verified sources disagree about registrationStatus for DOLIPRANE 100 mg. " +
      "SANTE_MSP states registered and PHARMNET_CATALOG states withdrawn. No winner is selected.",
    explanation:
      "Both claims are published and carry their own source and row reference. The system does not choose one.",
    citations: ids,
    sourceUrls: [],
    claims: [],
    relationships: [],
    limitations: ["The conflict is fixture data in this test."],
    conflictStatus: "reported",
    conflictClaimIds: ids,
    confidence: "low",
    verdict: "conflict",
  };
}
