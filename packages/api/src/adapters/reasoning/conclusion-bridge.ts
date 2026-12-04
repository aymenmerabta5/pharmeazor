import {
  evaluateReasoningConclusion,
  foldKgText,
  type EvidenceClaimInput,
  type GraphBatch,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphPropertyValue,
  type ReasoningConclusion,
  type ReasoningEvidenceBundle,
  type ReasoningGraphPath,
} from "@repo/modules/retrieval";

import {
  assembleGraphReasoningEvidenceBundle,
  type GraphReasoningBuildContext,
  type GraphReasoningClaimRequest,
} from "../retrieval/graph-reasoning";

/**
 * Bridge from Person 3's verified graph bundle to Person 1's deterministic
 * conclusion engine.
 *
 * The adapter never invents a claim. Registration claims come from the
 * lifecycle-checked bundle; structural claims come from an exact verified
 * edge (composition, membership, form, route, class, holder). The bridge
 * returns `null` when it cannot build a complete Person 1 input, so the caller
 * can keep the explicit `evidence_only` fallback instead of pretending a
 * conclusion exists.
 */

const STRUCTURAL_EDGE_TYPES: ReadonlySet<GraphEdgeType> = new Set([
  "HAS_PRODUCT",
  "CONTAINS_SUBSTANCE",
  "HAS_DOSE_FORM",
  "HAS_ROUTE",
  "CLASSIFIED_AS",
  "AUTHORIZATION_HOLDER",
]);

const EDGE_INTENTS: readonly {
  readonly type: GraphEdgeType;
  readonly pattern: RegExp;
}[] = [
  {
    type: "CONTAINS_SUBSTANCE",
    pattern:
      /\b(?:substance|composition|active|ingredient|contains?|contient|dci|مادة|يحتوي|تركيب)\b/iu,
  },
  { type: "HAS_ROUTE", pattern: /\b(?:route|administration|voie|طريق|إعطاء)\b/iu },
  {
    type: "HAS_DOSE_FORM",
    pattern: /\b(?:form|forme|galenic|galenique|شكل|صيدلاني)\b/iu,
  },
  {
    type: "CLASSIFIED_AS",
    pattern: /\b(?:atc|class|classe|therapeutic|therapeutique|تصنيف|علاجي)\b/iu,
  },
  {
    type: "AUTHORIZATION_HOLDER",
    pattern: /\b(?:holder|authorization|autorisation|titulaire|exploitant|صاحب|ترخيص)\b/iu,
  },
  {
    type: "HAS_PRODUCT",
    pattern:
      /\b(?:dossier|membership|member|groupe|medicine\s+group|appartient|belongs?|med\d+|ملف|مجموعة)\b/iu,
  },
];

const STRUCTURAL_FIELDS: Readonly<Record<GraphEdgeType, string>> = {
  HAS_PRODUCT: "membership",
  CONTAINS_SUBSTANCE: "activeSubstance",
  HAS_DOSE_FORM: "doseForm",
  HAS_ROUTE: "route",
  CLASSIFIED_AS: "therapeuticClass",
  AUTHORIZATION_HOLDER: "authorizationHolder",
  REGISTERED_IN: "registrationStatus",
  PUBLISHED_BY: "publicationSource",
  MENTIONS: "mention",
};

const STRUCTURAL_SECTIONS: Readonly<Record<GraphEdgeType, string>> = {
  HAS_PRODUCT: "registration",
  CONTAINS_SUBSTANCE: "composition",
  HAS_DOSE_FORM: "composition",
  HAS_ROUTE: "route",
  CLASSIFIED_AS: "classification",
  AUTHORIZATION_HOLDER: "authorization",
  REGISTERED_IN: "registration",
  PUBLISHED_BY: "provenance",
  MENTIONS: "provenance",
};

const SUBSTANCE_VALUE_KEYS = ["dci", "dciNorm", "label", "name"] as const;
const FORM_VALUE_KEYS = ["key", "label", "name"] as const;
const CLASS_VALUE_KEYS = ["code", "label", "name"] as const;
const HOLDER_VALUE_KEYS = ["name", "nameNorm", "label"] as const;

export interface ReasoningConclusionBridgeInput {
  readonly bundle: ReasoningEvidenceBundle;
  readonly build: GraphReasoningBuildContext | null;
}

export function deriveReasoningConclusion(
  input: ReasoningConclusionBridgeInput,
): ReasoningConclusion | null {
  const { bundle, build } = input;
  if (!build) return null;
  if (!bundle.buildId?.trim() || !bundle.artifactSha256) return null;
  if (bundle.buildId !== build.buildId) return null;
  const mismatchedItem = [...bundle.facts, ...bundle.textEvidence, ...bundle.claims].some(
    (item) => item.buildId !== build.buildId,
  );
  if (mismatchedItem) return null;

  const graph = graphBatchFromBundle(bundle);
  const products = graph.nodes.filter((node) => node.label === "MedicinalProduct");
  if (products.length !== 1) {
    // Person 1 does not emit an ambiguity label yet. Do not pick the first
    // product; abstain instead of inventing a single dossier.
    return evaluateReasoningConclusion({
      question: bundle.question,
      claims: [],
    });
  }
  const product = products[0]!;

  const requestedEdge = requestedEdgeType(bundle.question);
  const path = buildPath(graph, product, requestedEdge);
  const subjectGraph = subjectGraphFor(graph, product, path);
  const sourceId = sourceIdFor(bundle, graph, product);
  const rowId = stringProperty(product.properties, "productKey") ?? undefined;
  const medicineId = medicineIdFor(product);
  const claims: EvidenceClaimInput[] = [];

  if (medicineId) {
    for (const claim of requestedEdge === null ? bundle.claims : []) {
      const assembled = assembleClaim({
        bundle,
        build,
        graph: subjectGraph,
        path,
        request: {
          medicineId,
          sectionCode: STRUCTURAL_SECTIONS[requestedEdge ?? "REGISTERED_IN"],
          field: claim.field,
          value: claim.value,
          ...(claim.sourceId ? { sourceId: claim.sourceId } : {}),
          ...(claim.rowReference ? { rowId: claim.rowReference } : {}),
        },
        sourceId,
      });
      if (assembled) claims.push(...assembled);
    }

    if (requestedEdge) {
      for (const edge of graph.edges) {
        if (edge.type !== requestedEdge) continue;
        if (edge.from !== product.id && edge.to !== product.id) continue;
        const targetId = edge.from === product.id ? edge.to : edge.from;
        const target = graph.nodes.find((node) => node.id === targetId);
        if (!target) continue;
        const value = structuralClaimValue(edge.type, target);
        if (!value) continue;
        const claimPath = buildPath(graph, product, requestedEdge, edge);
        const assembled = assembleClaim({
          bundle,
          build,
          graph: subjectGraphFor(graph, product, claimPath),
          path: claimPath,
          request: {
            medicineId,
            sectionCode: STRUCTURAL_SECTIONS[edge.type],
            field: STRUCTURAL_FIELDS[edge.type],
            value,
            ...(sourceId ? { sourceId } : {}),
            ...(rowId ? { rowId } : {}),
          },
          sourceId,
        });
        if (assembled) claims.push(...assembled);
      }
    }
  }

  const absence =
    claims.length === 0 && requestedEdge
      ? {
          request: { edgeType: requestedEdge, from: product.id },
          graph: { nodes: [product], edges: [] },
          buildEdgeCounts: build.edgeCounts,
          build: { buildId: build.buildId, artifactSha256: build.artifactSha256 },
        }
      : undefined;

  return evaluateReasoningConclusion({
    question: bundle.question,
    path,
    claims,
    ...(absence === undefined ? {} : { absence }),
  });
}

function requestedEdgeType(question: string): GraphEdgeType | null {
  const folded = foldKgText(question);
  for (const intent of EDGE_INTENTS) {
    if (intent.pattern.test(folded)) return intent.type;
  }
  return null;
}

function buildPath(
  graph: GraphBatch,
  product: GraphNode,
  requestedEdge: GraphEdgeType | null,
  exactEdge?: GraphEdge,
): ReasoningGraphPath {
  const edge =
    exactEdge ??
    graph.edges.find(
      (candidate) =>
        STRUCTURAL_EDGE_TYPES.has(candidate.type) &&
        candidate.from !== candidate.to &&
        (candidate.from === product.id || candidate.to === product.id) &&
        (requestedEdge === null || candidate.type === requestedEdge),
    );
  if (!edge) return { nodes: [product], edges: [] };
  const otherId = edge.from === product.id ? edge.to : edge.from;
  const other = graph.nodes.find((node) => node.id === otherId);
  if (!other) return { nodes: [product], edges: [] };
  return edge.from === product.id
    ? { nodes: [product, other], edges: [edge] }
    : { nodes: [other, product], edges: [edge] };
}

function assembleClaim(input: {
  readonly bundle: ReasoningEvidenceBundle;
  readonly build: GraphReasoningBuildContext;
  readonly graph: GraphBatch;
  readonly path: ReasoningGraphPath;
  readonly request: GraphReasoningClaimRequest;
  readonly sourceId: string | undefined;
}): readonly EvidenceClaimInput[] | null {
  try {
    const assembled = assembleGraphReasoningEvidenceBundle({
      question: input.bundle.question,
      path: input.path,
      graph: input.graph,
      build: input.build,
      claim: input.request,
    });
    return assembled.input.claims;
  } catch {
    return null;
  }
}

function subjectGraphFor(
  graph: GraphBatch,
  product: GraphNode,
  path: ReasoningGraphPath,
): GraphBatch {
  const keep = new Set<string>([product.id, ...path.nodes.map((node) => node.id)]);
  for (const node of graph.nodes) {
    if (node.label === "Source") keep.add(node.id);
  }
  for (const edge of graph.edges) {
    if (edge.type === "REGISTERED_IN" && edge.from === product.id) {
      keep.add(edge.from);
      keep.add(edge.to);
    }
  }
  const nodes = graph.nodes.filter((node) => keep.has(node.id));
  const edges = graph.edges.filter((edge) => keep.has(edge.from) && keep.has(edge.to));
  // Person 1 selects the first product; keep the subject first.
  nodes.sort((left, right) =>
    left.id === product.id ? -1 : right.id === product.id ? 1 : left.id.localeCompare(right.id),
  );
  return { nodes, edges };
}

function sourceIdFor(
  bundle: ReasoningEvidenceBundle,
  graph: GraphBatch,
  product: GraphNode,
): string | undefined {
  const provenance = graph.edges.find(
    (edge) => edge.type === "REGISTERED_IN" && edge.from === product.id,
  );
  if (!provenance) return bundle.claims[0]?.sourceId;
  const source = graph.nodes.find((node) => node.id === provenance.to);
  return (
    (source ? stringProperty(source.properties, "sourceId") : null) ?? bundle.claims[0]?.sourceId
  );
}

function medicineIdFor(product: GraphNode): string | null {
  const direct = stringProperty(product.properties, "medicineId");
  if (direct) return direct;
  const values = product.properties.medicineIds;
  if (Array.isArray(values)) {
    const first = values.find((value): value is string => typeof value === "string" && !!value);
    if (first) return first;
  }
  return null;
}

function structuralClaimValue(edge: GraphEdgeType, target: GraphNode): string | null {
  if (edge === "HAS_PRODUCT") {
    return (
      stringProperty(target.properties, "medicineId") ??
      stringProperty(target.properties, "label") ??
      target.id
    );
  }
  const keys =
    edge === "CONTAINS_SUBSTANCE"
      ? SUBSTANCE_VALUE_KEYS
      : edge === "HAS_DOSE_FORM"
        ? FORM_VALUE_KEYS
        : edge === "CLASSIFIED_AS"
          ? CLASS_VALUE_KEYS
          : HOLDER_VALUE_KEYS;
  for (const key of keys) {
    const value = stringProperty(target.properties, key);
    if (value) return value;
  }
  return null;
}

function graphBatchFromBundle(bundle: ReasoningEvidenceBundle): GraphBatch {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const fact of bundle.facts) {
    if (fact.kind === "node") nodes.push(graphNode(fact));
    else if (fact.fromLabel && fact.toLabel) edges.push(graphEdge(fact));
  }
  return { nodes, edges };
}

function graphNode(
  fact: Extract<ReasoningEvidenceBundle["facts"][number], { kind: "node" }>,
): GraphNode {
  const properties = cleanProperties(fact.properties);
  properties.candidateClusterId = fact.graphId;
  properties.label =
    stringProperty(fact.properties, "label") ??
    stringProperty(fact.properties, "brand") ??
    stringProperty(fact.properties, "dci") ??
    stringProperty(fact.properties, "name") ??
    fact.graphId;
  properties.aliases = arrayProperty(fact.properties.aliases);
  if (fact.lifecycle) {
    properties.publicationState = fact.lifecycle.publicationState;
    properties.reviewState = fact.lifecycle.reviewState;
    properties.observationState = fact.lifecycle.observationState;
    properties.schemaVersion = fact.lifecycle.schemaVersion;
  }
  return { id: fact.graphId, label: fact.label, properties };
}

function graphEdge(
  fact: Extract<ReasoningEvidenceBundle["facts"][number], { kind: "edge" }>,
): GraphEdge {
  const properties = cleanProperties(fact.properties);
  if (fact.lifecycle) {
    properties.publicationState = fact.lifecycle.publicationState;
    properties.reviewState = fact.lifecycle.reviewState;
    properties.observationState = fact.lifecycle.observationState;
    properties.schemaVersion = fact.lifecycle.schemaVersion;
  }
  properties.reviewMethod = stringProperty(fact.properties, "reviewMethod") ?? "reasoning_bridge";
  properties.publicationMethod =
    stringProperty(fact.properties, "publicationMethod") ?? "reasoning_bridge";
  return {
    type: fact.type,
    from: fact.from,
    to: fact.to,
    fromLabel: fact.fromLabel!,
    toLabel: fact.toLabel!,
    properties,
  };
}

function cleanProperties(
  source: Readonly<Record<string, unknown>>,
): Record<string, GraphPropertyValue> {
  const result: Record<string, GraphPropertyValue> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      result[key] = value;
    } else if (
      Array.isArray(value) &&
      value.every((entry): entry is string => typeof entry === "string")
    ) {
      result[key] = value;
    }
  }
  return result;
}

function stringProperty(properties: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = properties[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function arrayProperty(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}
