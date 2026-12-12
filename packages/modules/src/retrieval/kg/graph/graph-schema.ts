/**
 * The published-graph contract for `kg-v1`.
 *
 * This is not a second graph stack. It is the schema for records that the
 * existing reader already serves: `:GraphEntity` nodes with a
 * `candidateClusterId`, `label`, `aliases`, the three lifecycle fields, and
 * `:Evidence {kind: "text_span"}` nodes linked by `HAS_EVIDENCE`.
 *
 * The reader, the bridge and the third RRF arm are unchanged. This module only
 * makes the producer deterministic and testable.
 */

import { createHash } from "node:crypto";
import { GRAPH_ENTITY_LABEL } from "../population/graph-population";
import { GRAPH_PUBLISHED_RECORD } from "../population/graph-publication";

export const GRAPH_SCHEMA_VERSION = "kg-v1" as const;

/** Writer values the registry builder stamps on every node and edge. */
export const GRAPH_REGISTRY_REVIEW_METHOD = "source_registry" as const;
export const GRAPH_REGISTRY_PUBLICATION_METHOD = "registry_build" as const;

/**
 * Nine labels. `MedicineGroup` is the corpus dossier (MED001..MED040); it is a
 * retrieval grouping, not a pharmacological product. `MedicinalProduct` is the
 * register row. The other seven reuse the existing ontology vocabulary.
 */
export const GRAPH_NODE_LABELS = [
  "MedicineGroup",
  "MedicinalProduct",
  "Substance",
  "Organization",
  "TherapeuticClass",
  "DoseForm",
  "RouteOfAdministration",
  "Document",
  "Source",
] as const;

export type GraphNodeLabel = (typeof GRAPH_NODE_LABELS)[number];

/**
 * Nine edges. Six reuse names already present in the population/ontology
 * vocabulary; `HAS_PRODUCT`, `REGISTERED_IN` and `MENTIONS` are the only new
 * names, and each describes a fact the register actually carries.
 */
export const GRAPH_EDGE_TYPES = [
  "HAS_PRODUCT",
  "CONTAINS_SUBSTANCE",
  "HAS_DOSE_FORM",
  "HAS_ROUTE",
  "CLASSIFIED_AS",
  "AUTHORIZATION_HOLDER",
  "REGISTERED_IN",
  "PUBLISHED_BY",
  "MENTIONS",
] as const;

export type GraphEdgeType = (typeof GRAPH_EDGE_TYPES)[number];

export const GRAPH_NODE_DESCRIPTIONS: Readonly<Record<GraphNodeLabel, string>> = {
  MedicineGroup:
    "A corpus medicine dossier (MED001..MED040). It is the join key to retrieval chunks, not a pharmacological entity.",
  MedicinalProduct: "One register product: brand, registration number, dosage and status.",
  Substance: "A normalized active substance (DCI). Combination products point at several.",
  Organization: "A marketing-authorization holder or manufacturer named by the register.",
  TherapeuticClass: "An ATC class or the source register's therapeutic class.",
  DoseForm: "A normalized pharmaceutical form.",
  RouteOfAdministration: "A normalized route of administration, when the source states one.",
  Document: "One clean source document, identified by its retrieval artifact id.",
  Source: "A source registry entry with its authority level and jurisdiction.",
};

export const GRAPH_EDGE_DESCRIPTIONS: Readonly<Record<GraphEdgeType, string>> = {
  HAS_PRODUCT: "A corpus dossier contains this register product.",
  CONTAINS_SUBSTANCE: "A product contains this active substance.",
  HAS_DOSE_FORM: "A product has this pharmaceutical form.",
  HAS_ROUTE: "A product has this route of administration.",
  CLASSIFIED_AS: "A product belongs to this therapeutic class.",
  AUTHORIZATION_HOLDER: "A product's marketing authorization is held by this organization.",
  REGISTERED_IN: "A product appears in this source register.",
  PUBLISHED_BY: "A document was published by this source.",
  MENTIONS: "A document mentions this product or substance at a specific chunk.",
};

export const GRAPH_EDGE_ENDPOINTS: Readonly<
  Record<
    GraphEdgeType,
    { readonly from: readonly GraphNodeLabel[]; readonly to: readonly GraphNodeLabel[] }
  >
> = {
  HAS_PRODUCT: { from: ["MedicineGroup"], to: ["MedicinalProduct"] },
  CONTAINS_SUBSTANCE: { from: ["MedicinalProduct"], to: ["Substance"] },
  HAS_DOSE_FORM: { from: ["MedicinalProduct"], to: ["DoseForm"] },
  HAS_ROUTE: { from: ["MedicinalProduct"], to: ["RouteOfAdministration"] },
  CLASSIFIED_AS: { from: ["MedicinalProduct"], to: ["TherapeuticClass"] },
  AUTHORIZATION_HOLDER: { from: ["MedicinalProduct"], to: ["Organization"] },
  REGISTERED_IN: { from: ["MedicinalProduct"], to: ["Source"] },
  PUBLISHED_BY: { from: ["Document"], to: ["Source"] },
  MENTIONS: { from: ["Document"], to: ["MedicinalProduct", "Substance"] },
};

export const GRAPH_REQUIRED_PROPERTIES: Readonly<Record<GraphNodeLabel, readonly string[]>> = {
  MedicineGroup: ["medicineId", "medicineIds"],
  MedicinalProduct: ["productKey", "registrationNumber", "brand", "registrationStatus"],
  Substance: ["dci", "dciNorm"],
  Organization: ["name", "nameNorm"],
  TherapeuticClass: ["code"],
  DoseForm: ["key"],
  RouteOfAdministration: ["key"],
  Document: ["documentId", "title", "sourceIds"],
  Source: ["sourceId", "name", "authorityLevel"],
};

/**
 * Properties every node carries. They are what the reader and the lifecycle
 * gate expect, so a node that bypasses the builder fails validation.
 */
export const GRAPH_COMMON_PROPERTIES = [
  "candidateClusterId",
  "label",
  "aliases",
  "publicationState",
  "reviewState",
  "observationState",
  "schemaVersion",
] as const;

export const GRAPH_ID_PREFIX: Readonly<Record<GraphNodeLabel, string>> = {
  MedicineGroup: "med:",
  MedicinalProduct: "product:",
  Substance: "substance:",
  Organization: "org:",
  TherapeuticClass: "class:",
  DoseForm: "form:",
  RouteOfAdministration: "route:",
  Document: "doc:",
  Source: "source:",
};

export const GRAPH_RESERVED_PROPERTIES = ["id", "buildId", "updatedAt"] as const;

/** Lifecycle fields every edge carries so the reader can gate it. */
export const GRAPH_COMMON_EDGE_PROPERTIES = [
  "publicationState",
  "reviewState",
  "observationState",
  "reviewMethod",
  "publicationMethod",
  "schemaVersion",
] as const;

export type GraphPropertyValue = string | number | boolean | readonly string[];

export interface GraphNode {
  readonly id: string;
  readonly label: GraphNodeLabel;
  readonly properties: Readonly<Record<string, GraphPropertyValue>>;
}

export interface GraphEdge {
  readonly type: GraphEdgeType;
  readonly from: string;
  readonly to: string;
  readonly fromLabel: GraphNodeLabel;
  readonly toLabel: GraphNodeLabel;
  readonly properties: Readonly<Record<string, GraphPropertyValue>>;
}

export interface GraphBatch {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

export interface GraphValidationIssue {
  readonly code: string;
  readonly message: string;
  readonly subject?: string;
}

export interface GraphValidationResult {
  readonly ok: boolean;
  readonly errors: readonly GraphValidationIssue[];
  readonly warnings: readonly GraphValidationIssue[];
}

export interface GraphCounts {
  readonly nodes: Readonly<Record<GraphNodeLabel, number>>;
  readonly edges: Readonly<Record<GraphEdgeType, number>>;
}

function requiredKey(value: string, label: string): string {
  const key = value.trim().replace(/\s+/gu, " ");
  if (!key) throw new Error(`${label} must not be empty`);
  return key;
}

export function graphMedicineId(medicineId: string): string {
  return `med:${requiredKey(medicineId, "medicineId")}`;
}

export function graphProductId(productKey: string): string {
  return `product:${requiredKey(productKey, "productKey")}`;
}

export function graphSubstanceId(dciNorm: string): string {
  return `substance:${requiredKey(dciNorm, "dciNorm")}`;
}

export function graphOrganizationId(nameNorm: string): string {
  return `org:${requiredKey(nameNorm, "organization name")}`;
}

export function graphTherapeuticClassId(code: string): string {
  return `class:${requiredKey(code, "therapeutic class code")}`;
}

export function graphDoseFormId(key: string): string {
  return `form:${requiredKey(key, "dose form key")}`;
}

export function graphRouteId(key: string): string {
  return `route:${requiredKey(key, "route key")}`;
}

export function graphDocumentId(documentId: string): string {
  return `doc:${requiredKey(documentId, "documentId")}`;
}

export function graphSourceId(sourceId: string): string {
  return `source:${requiredKey(sourceId, "sourceId")}`;
}

export function isGraphNodeLabel(value: string): value is GraphNodeLabel {
  return (GRAPH_NODE_LABELS as readonly string[]).includes(value);
}

export function isGraphEdgeType(value: string): value is GraphEdgeType {
  return (GRAPH_EDGE_TYPES as readonly string[]).includes(value);
}

export function graphCommonProperties(
  id: string,
  label: string,
  aliases: readonly string[],
): Record<string, GraphPropertyValue> {
  return {
    candidateClusterId: id,
    label,
    aliases: [...new Set(aliases.map((alias) => alias.trim()).filter(Boolean))],
    publicationState: GRAPH_PUBLISHED_RECORD.publicationState,
    reviewState: GRAPH_PUBLISHED_RECORD.reviewState,
    observationState: GRAPH_PUBLISHED_RECORD.observationState,
    reviewMethod: GRAPH_REGISTRY_REVIEW_METHOD,
    publicationMethod: GRAPH_REGISTRY_PUBLICATION_METHOD,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    entityLabel: GRAPH_ENTITY_LABEL,
  };
}

export function graphCommonEdgeProperties(): Record<string, GraphPropertyValue> {
  return {
    publicationState: GRAPH_PUBLISHED_RECORD.publicationState,
    reviewState: GRAPH_PUBLISHED_RECORD.reviewState,
    observationState: GRAPH_PUBLISHED_RECORD.observationState,
    reviewMethod: GRAPH_REGISTRY_REVIEW_METHOD,
    publicationMethod: GRAPH_REGISTRY_PUBLICATION_METHOD,
    schemaVersion: GRAPH_SCHEMA_VERSION,
  };
}

export function emptyGraphCounts(): GraphCounts {
  const nodes = Object.fromEntries(GRAPH_NODE_LABELS.map((label) => [label, 0])) as Record<
    GraphNodeLabel,
    number
  >;
  const edges = Object.fromEntries(GRAPH_EDGE_TYPES.map((type) => [type, 0])) as Record<
    GraphEdgeType,
    number
  >;
  return { nodes, edges };
}

export function countGraphBatch(batch: GraphBatch): GraphCounts {
  const base = emptyGraphCounts();
  const nodes: Record<GraphNodeLabel, number> = { ...base.nodes };
  const edges: Record<GraphEdgeType, number> = { ...base.edges };
  for (const node of batch.nodes) nodes[node.label] += 1;
  for (const edge of batch.edges) edges[edge.type] += 1;
  return { nodes, edges };
}

/**
 * Content-addressed build id: SHA-256 over `{schemaVersion, nodes, edges}`.
 *
 * This is the one formula the build, apply and verify workers share, so a
 * recomputed id can be compared against both the artifact and its manifest.
 * The JSON shape (key order, no canonicalisation) is frozen: it must keep
 * reproducing the build id recorded on already-built artifacts, whose
 * nodes/edges parse back in file order. Changing the serialisation is a
 * rebuild of every artifact, not a refactor.
 */
export function computeBuildId(
  batch: GraphBatch,
  schemaVersion: string = GRAPH_SCHEMA_VERSION,
): string {
  return createHash("sha256")
    .update(JSON.stringify({ schemaVersion, nodes: batch.nodes, edges: batch.edges }), "utf8")
    .digest("hex");
}

export interface GraphValidationOptions {
  /**
   * Exact-value mode for registry build artifacts only: the lifecycle triple
   * must equal `GRAPH_PUBLISHED_RECORD`, `reviewMethod`/`publicationMethod`
   * must be present with the registry writer values, and edge
   * `schemaVersion` must equal the current schema. The default (unset)
   * preserves the structural checks the reasoning/candidate paths rely on,
   * whose records legitimately carry other lifecycle values.
   */
  readonly exactLifecycle?: boolean;
}

/**
 * Validate a complete batch before it is written or hashed.
 *
 * Errors mean the batch is structurally impossible. Warnings mean the graph is
 * valid but incomplete, and the build report must show them.
 */
export function validateGraphBatch(
  batch: GraphBatch,
  options: GraphValidationOptions = {},
): GraphValidationResult {
  const exactLifecycle = options.exactLifecycle === true;
  const errors: GraphValidationIssue[] = [];
  const warnings: GraphValidationIssue[] = [];
  const nodeById = new Map<string, GraphNode>();
  const edgeKeys = new Set<string>();

  for (const node of batch.nodes) {
    if (!isGraphNodeLabel(node.label)) {
      errors.push({
        code: "unknown-label",
        message: `Unknown node label ${String(node.label)}`,
        subject: node.id,
      });
      continue;
    }
    if (!node.id.startsWith(GRAPH_ID_PREFIX[node.label])) {
      errors.push({
        code: "invalid-id",
        message: `Node ${node.id} does not use the ${node.label} prefix ${GRAPH_ID_PREFIX[node.label]}`,
        subject: node.id,
      });
    }
    const existing = nodeById.get(node.id);
    if (existing) {
      errors.push({
        code: "duplicate-node",
        message: `Node ${node.id} appears more than once (${existing.label}, ${node.label})`,
        subject: node.id,
      });
      continue;
    }
    nodeById.set(node.id, node);
    for (const property of [
      ...GRAPH_COMMON_PROPERTIES,
      // Exact mode only: builder output always carries the two method
      // properties, so a registry artifact missing them is malformed here
      // even though candidate/reasoning batches may omit them.
      ...(exactLifecycle ? ["reviewMethod", "publicationMethod"] : []),
      ...GRAPH_REQUIRED_PROPERTIES[node.label],
    ]) {
      const value = node.properties[property];
      if (value === undefined || value === null || value === "") {
        errors.push({
          code: "missing-property",
          message: `${node.label} ${node.id} is missing required property ${property}`,
          subject: node.id,
        });
      }
    }
    if (node.properties.schemaVersion !== GRAPH_SCHEMA_VERSION) {
      errors.push({
        code: "schema-version-mismatch",
        message: `${node.label} ${node.id} must use schemaVersion ${GRAPH_SCHEMA_VERSION}`,
        subject: node.id,
      });
    }
    if (node.properties.candidateClusterId !== node.id) {
      errors.push({
        code: "candidate-id-mismatch",
        message: `${node.label} ${node.id} must use its canonical id as candidateClusterId`,
        subject: node.id,
      });
    }
    if (exactLifecycle) {
      for (const field of ["publicationState", "reviewState", "observationState"] as const) {
        const value = node.properties[field];
        if (value !== undefined && value !== GRAPH_PUBLISHED_RECORD[field]) {
          errors.push({
            code: "lifecycle-mismatch",
            message: `${node.label} ${node.id} must carry ${field} ${GRAPH_PUBLISHED_RECORD[field]}`,
            subject: node.id,
          });
        }
      }
      const reviewMethod = node.properties.reviewMethod;
      if (reviewMethod !== undefined && reviewMethod !== GRAPH_REGISTRY_REVIEW_METHOD) {
        errors.push({
          code: "review-method-mismatch",
          message: `${node.label} ${node.id} must carry reviewMethod ${GRAPH_REGISTRY_REVIEW_METHOD}`,
          subject: node.id,
        });
      }
      const publicationMethod = node.properties.publicationMethod;
      if (
        publicationMethod !== undefined &&
        publicationMethod !== GRAPH_REGISTRY_PUBLICATION_METHOD
      ) {
        errors.push({
          code: "publication-method-mismatch",
          message: `${node.label} ${node.id} must carry publicationMethod ${GRAPH_REGISTRY_PUBLICATION_METHOD}`,
          subject: node.id,
        });
      }
    }
    for (const property of GRAPH_RESERVED_PROPERTIES) {
      if (property in node.properties) {
        errors.push({
          code: "reserved-property",
          message: `${node.label} ${node.id} sets reserved property ${property}`,
          subject: node.id,
        });
      }
    }
  }

  for (const edge of batch.edges) {
    if (!isGraphEdgeType(edge.type)) {
      errors.push({
        code: "unknown-edge-type",
        message: `Unknown edge type ${String(edge.type)}`,
        subject: `${edge.from}->${edge.to}`,
      });
      continue;
    }
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    if (!from || !to) {
      errors.push({
        code: "missing-endpoint",
        message: `Edge ${edge.type} has a missing endpoint (${edge.from} -> ${edge.to})`,
        subject: `${edge.from}->${edge.to}`,
      });
      continue;
    }
    if (from.label !== edge.fromLabel || to.label !== edge.toLabel) {
      errors.push({
        code: "label-mismatch",
        message: `Edge ${edge.type} declares ${edge.fromLabel}->${edge.toLabel} but the nodes are ${from.label}->${to.label}`,
        subject: `${edge.from}->${edge.to}`,
      });
    }
    const allowed = GRAPH_EDGE_ENDPOINTS[edge.type];
    if (!allowed.from.includes(from.label) || !allowed.to.includes(to.label)) {
      errors.push({
        code: "invalid-endpoint",
        message: `Edge ${edge.type} does not allow ${from.label} -> ${to.label}`,
        subject: `${edge.from}->${edge.to}`,
      });
    }
    if (edge.from === edge.to) {
      errors.push({
        code: "self-loop",
        message: `Edge ${edge.type} points at itself`,
        subject: edge.from,
      });
    }
    for (const property of GRAPH_COMMON_EDGE_PROPERTIES) {
      const value = edge.properties[property];
      if (value === undefined || value === null || value === "") {
        errors.push({
          code: "missing-edge-property",
          message: `Edge ${edge.type} ${edge.from} -> ${edge.to} is missing ${property}`,
          subject: `${edge.from}->${edge.to}`,
        });
      }
    }
    if (exactLifecycle) {
      const subject = `${edge.from}->${edge.to}`;
      for (const field of ["publicationState", "reviewState", "observationState"] as const) {
        const value = edge.properties[field];
        if (value !== undefined && value !== GRAPH_PUBLISHED_RECORD[field]) {
          errors.push({
            code: "lifecycle-mismatch",
            message: `Edge ${edge.type} ${subject} must carry ${field} ${GRAPH_PUBLISHED_RECORD[field]}`,
            subject,
          });
        }
      }
      if (
        edge.properties.schemaVersion !== undefined &&
        edge.properties.schemaVersion !== GRAPH_SCHEMA_VERSION
      ) {
        errors.push({
          code: "schema-version-mismatch",
          message: `Edge ${edge.type} ${subject} must use schemaVersion ${GRAPH_SCHEMA_VERSION}`,
          subject,
        });
      }
      const reviewMethod = edge.properties.reviewMethod;
      if (reviewMethod !== undefined && reviewMethod !== GRAPH_REGISTRY_REVIEW_METHOD) {
        errors.push({
          code: "review-method-mismatch",
          message: `Edge ${edge.type} ${subject} must carry reviewMethod ${GRAPH_REGISTRY_REVIEW_METHOD}`,
          subject,
        });
      }
      const publicationMethod = edge.properties.publicationMethod;
      if (
        publicationMethod !== undefined &&
        publicationMethod !== GRAPH_REGISTRY_PUBLICATION_METHOD
      ) {
        errors.push({
          code: "publication-method-mismatch",
          message: `Edge ${edge.type} ${subject} must carry publicationMethod ${GRAPH_REGISTRY_PUBLICATION_METHOD}`,
          subject,
        });
      }
    }
    const edgeKey = `${edge.type}|${edge.from}|${edge.to}`;
    if (edgeKeys.has(edgeKey)) {
      errors.push({
        code: "duplicate-edge",
        message: `Edge ${edge.type} ${edge.from} -> ${edge.to} appears more than once`,
        subject: `${edge.from}->${edge.to}`,
      });
    }
    edgeKeys.add(edgeKey);
  }

  const products = batch.nodes.filter((node) => node.label === "MedicinalProduct");
  const substancesByProduct = new Map<string, number>();
  const forms = new Set<string>();
  const holders = new Set<string>();
  const classes = new Set<string>();
  const medicines = new Set<string>();
  for (const edge of batch.edges) {
    if (edge.type === "CONTAINS_SUBSTANCE") {
      substancesByProduct.set(edge.from, (substancesByProduct.get(edge.from) ?? 0) + 1);
    } else if (edge.type === "HAS_DOSE_FORM") forms.add(edge.from);
    else if (edge.type === "AUTHORIZATION_HOLDER") holders.add(edge.from);
    else if (edge.type === "CLASSIFIED_AS") classes.add(edge.from);
    else if (edge.type === "HAS_PRODUCT") medicines.add(edge.to);
  }
  for (const product of products) {
    const substanceCount = substancesByProduct.get(product.id) ?? 0;
    if (substanceCount === 0) {
      warnings.push({
        code: "product-without-substance",
        message: `Product ${product.id} has no CONTAINS_SUBSTANCE edge`,
        subject: product.id,
      });
    }
    if (product.properties.isCombination === true && substanceCount < 2) {
      warnings.push({
        code: "combination-with-single-substance",
        message: `Product ${product.id} is a combination but has ${substanceCount} substance edge(s)`,
        subject: product.id,
      });
    }
    if (!forms.has(product.id)) {
      warnings.push({
        code: "product-without-form",
        message: `Product ${product.id} has no HAS_DOSE_FORM edge`,
        subject: product.id,
      });
    }
    if (!holders.has(product.id)) {
      warnings.push({
        code: "product-without-holder",
        message: `Product ${product.id} has no AUTHORIZATION_HOLDER edge`,
        subject: product.id,
      });
    }
    if (!classes.has(product.id)) {
      warnings.push({
        code: "product-without-class",
        message: `Product ${product.id} has no CLASSIFIED_AS edge`,
        subject: product.id,
      });
    }
    if (!medicines.has(product.id)) {
      warnings.push({
        code: "product-without-medicine",
        message: `Product ${product.id} is not attached to a MedicineGroup`,
        subject: product.id,
      });
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}
