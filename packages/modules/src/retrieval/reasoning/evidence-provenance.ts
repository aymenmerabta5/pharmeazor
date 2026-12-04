/**
 * Publication-status and evidence-provenance validation for the reasoning
 * engine.
 *
 * This module implements the approved rules recorded in
 * `tooling/rules/REASONING-RULES.md`:
 *
 * - G-01: every `kg-v1` node and edge in a reasoning path or evidence bundle
 *   must carry the exact published lifecycle triple. The triple is written by
 *   `graphCommonProperties` / `graphCommonEdgeProperties` and is the same
 *   `GRAPH_PUBLISHED_RECORD` the reader re-checks on every row.
 * - R-08: a claim must carry the provenance kind that fits it. A
 *   `registry_fact` carries the build identity plus the
 *   `REGISTERED_IN -> Source {sourceId, authorityLevel}` chain and the
 *   product key. A `text_span` carries the artifact id, exact quote, offsets
 *   and quote hash. A quote is never fabricated for a registry fact.
 *
 * Nothing is assumed when metadata is missing: each missing or failing field
 * is returned as an explicit issue. A complete lifecycle triple that is not
 * the published triple maps to the adopted `excluded_unpublished` verdict and
 * `filtered_by_publication_gate` reason code. A missing or unrecognized
 * lifecycle triple cannot be verified and carries `verdict: null`; no verdict
 * is invented for it (UNDEFINED U-04). Missing provenance is reported the same
 * way because the adopted vocabulary has no insufficiency verdict.
 *
 * Scope and live-storage notes:
 *
 * - Registry facts use the real graph chain. The product node's
 *   `productKey` is the canonical row reference required by the `kg-v1`
 *   schema; the `Source` node carries the source id and authority level.
 * - Text spans use the exact fields the candidate importer writes on
 *   `:Evidence {kind: "text_span"}` from `LinkTextEvidence`. The published
 *   reader gates the attached `GraphEntity` and filters `kind`, `artifactId`
 *   and `quote`; this validator follows that implemented gate and also
 *   verifies the offsets and the quote hash that R-08 requires.
 * - The live importer writes no lifecycle triple on `:Evidence` nodes or
 *   `HAS_EVIDENCE` edges, and `HAS_EVIDENCE` is not one of the nine `kg-v1`
 *   edge types. The validator therefore checks the publication of the
 *   attachment entity, not of the attachment edge. That gap is recorded in
 *   `tooling/rules/REASONING-RULES.md` rather than silently treated as
 *   published.
 * - The published evidence reader returns only `evidenceId`, `artifactId`,
 *   `quote` and `entityId`, so an adapter must select the full evidence
 *   fields before this validator can verify a live text span. The missing
 *   reader fields are recorded in the workspace documentation.
 */

import type { GraphBatch, GraphEdge, GraphNode, GraphPropertyValue } from "../kg/graph";
import { validateGraphBatch } from "../kg/graph";
import { sha256 } from "../kg/evaluation/evidence";
import { checkReasoningPublication, reasoningPublicationTriple } from "./publication";

/** The only provenance kinds adopted for R-08. */
export const REASONING_EVIDENCE_KINDS = ["registry_fact", "text_span"] as const;

export type ReasoningEvidenceKind = (typeof REASONING_EVIDENCE_KINDS)[number];

export type ReasoningEvidenceClause = "publication" | "provenance" | "identity";

export interface ReasoningEvidenceIssue {
  /** Stable code for the failing check. Publication uses the adopted RC-03. */
  readonly code: string;
  readonly clause: ReasoningEvidenceClause;
  readonly message: string;
  readonly subject?: string;
  /** Required provenance fields that were absent or unusable. */
  readonly missing: readonly string[];
  /** The adopted verdict when one exists; `null` when none is adopted. */
  readonly verdict: "excluded_unpublished" | null;
}

export interface ReasoningBuildIdentity {
  /** Graph build id recorded by the build/apply workers. */
  readonly buildId?: string;
  /** SHA-256 of the registry-graph artifact. */
  readonly artifactSha256?: string;
}

export interface ReasoningRegistryFactEvidence {
  readonly kind: "registry_fact";
  /**
   * The nodes and edges the claim rests on. It must include the product node
   * and its `REGISTERED_IN` chain to the `Source` node.
   */
  readonly graph: GraphBatch;
  /** Build identity of the artifact that produced the graph records. */
  readonly build?: ReasoningBuildIdentity;
  /** Optional source id the claim is bound to; the chain must contain it. */
  readonly sourceId?: string;
  /** Optional product key the claim is bound to; a product must match it. */
  readonly productKey?: string;
}

/**
 * Exact text-span fields. They mirror `LinkTextEvidence`; every field is
 * optional on input so missing metadata is reported instead of rejected by
 * the type system before validation.
 */
export interface ReasoningTextSpanFields {
  readonly artifactId?: string;
  readonly quote?: string;
  readonly localStart?: number;
  readonly localEnd?: number;
  readonly documentStart?: number;
  readonly documentEnd?: number;
  readonly quoteSha256?: string;
  readonly rawContentSha256?: string;
  readonly textUnitId?: string;
  readonly documentId?: string;
}

/** The published entity the evidence is attached to through `HAS_EVIDENCE`. */
export interface ReasoningTextSpanAttachment {
  readonly id?: string;
  readonly properties?: Readonly<Record<string, GraphPropertyValue>>;
}

export interface ReasoningTextSpanEvidence {
  readonly kind: "text_span";
  readonly evidence: ReasoningTextSpanFields;
  readonly attachment?: ReasoningTextSpanAttachment;
}

export type ReasoningEvidenceInput = ReasoningRegistryFactEvidence | ReasoningTextSpanEvidence;

export interface ReasoningEvidencePublication {
  readonly nodesChecked: number;
  readonly edgesChecked: number;
  readonly attachmentChecked: boolean;
  readonly valid: boolean;
}

export interface ReasoningEvidenceValidation {
  readonly valid: boolean;
  readonly kind: ReasoningEvidenceKind;
  readonly issues: readonly ReasoningEvidenceIssue[];
  readonly publication: ReasoningEvidencePublication;
  /** Fields and chains this validation actually checked successfully. */
  readonly verified: readonly string[];
  /** The original claim, unchanged. */
  readonly input: ReasoningEvidenceInput;
}

const SHA256_HEX = /^[a-f0-9]{64}$/u;

/** Writer-set metadata that is not part of the `kg-v1` build record. */
const WRITER_PROPERTIES = ["id", "buildId", "updatedAt"] as const;

function issue(
  code: string,
  clause: ReasoningEvidenceClause,
  message: string,
  options: {
    readonly subject?: string;
    readonly missing?: readonly string[];
    readonly verdict?: "excluded_unpublished" | null;
  } = {},
): ReasoningEvidenceIssue {
  return {
    code,
    clause,
    message,
    ...(options.subject === undefined ? {} : { subject: options.subject }),
    missing: options.missing ?? [],
    verdict: options.verdict ?? null,
  };
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function stringProperty(
  properties: Readonly<Record<string, GraphPropertyValue>>,
  key: string,
): string | null {
  return nonEmptyString(properties[key]);
}

/**
 * `validateGraphBatch` validates build artifacts, where `id`, `buildId` and
 * `updatedAt` are reserved. Applied graph rows carry those writer-set fields,
 * so structural validation runs on copies with the writer metadata removed.
 * The original records stay unchanged in the result.
 */
function structuralBatch(graph: GraphBatch): GraphBatch {
  const contractProperties = (
    source: Readonly<Record<string, GraphPropertyValue>>,
  ): Record<string, GraphPropertyValue> => {
    const copy: Record<string, GraphPropertyValue> = {};
    for (const [key, value] of Object.entries(source)) {
      if (!(WRITER_PROPERTIES as readonly string[]).includes(key)) copy[key] = value;
    }
    return copy;
  };

  return {
    nodes: graph.nodes.map((node) => ({
      ...node,
      properties: contractProperties(node.properties),
    })),
    edges: graph.edges.map((edge) => ({
      ...edge,
      properties: contractProperties(edge.properties),
    })),
  };
}

function recordPublicationIssues(
  label: string,
  subject: string,
  properties: Readonly<Record<string, GraphPropertyValue>> | undefined,
): ReasoningEvidenceIssue[] {
  const check = checkReasoningPublication(properties);
  if (check.status === "published") return [];

  if (check.status === "excluded") {
    return [
      issue(
        "filtered_by_publication_gate",
        "publication",
        `${label} ${subject} is not published (${reasoningPublicationTriple()}).`,
        { subject, verdict: "excluded_unpublished" },
      ),
    ];
  }

  const issues: ReasoningEvidenceIssue[] = [];
  if (check.missing.length > 0) {
    issues.push(
      issue(
        "missing_publication_state",
        "publication",
        `${label} ${subject} has an incomplete lifecycle triple: ${check.missing.join(", ")}.`,
        { subject, missing: check.missing },
      ),
    );
  }
  if (check.invalid.length > 0) {
    issues.push(
      issue(
        "invalid_publication_state",
        "publication",
        `${label} ${subject} has lifecycle values outside the kg-v1 vocabulary: ${check.invalid.join(", ")}.`,
        { subject, missing: check.invalid },
      ),
    );
  }
  return issues;
}

function publicationIssues(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): ReasoningEvidenceIssue[] {
  return [
    ...nodes.flatMap((node) => recordPublicationIssues("Node", node.id, node.properties)),
    ...edges.flatMap((edge) =>
      recordPublicationIssues(`Edge ${edge.type}`, `${edge.from}->${edge.to}`, edge.properties),
    ),
  ];
}

function attachmentPublicationIssues(
  attachment: ReasoningTextSpanAttachment | undefined,
): ReasoningEvidenceIssue[] {
  if (!attachment) {
    return [
      issue(
        "missing_text_attachment",
        "publication",
        "Text-span evidence has no published attachment entity. Publication cannot be verified.",
        { missing: ["attachment"] },
      ),
    ];
  }

  const subject = attachment.id === undefined ? "<unknown>" : attachment.id;
  return recordPublicationIssues("Evidence attachment", subject, attachment.properties);
}

function buildIdentityIssues(build: ReasoningBuildIdentity | undefined): {
  readonly issues: readonly ReasoningEvidenceIssue[];
  readonly verified: readonly string[];
} {
  const buildId = nonEmptyString(build?.buildId);
  const artifactSha256 = nonEmptyString(build?.artifactSha256);
  const missing: string[] = [];

  if (!buildId) missing.push("buildId");
  if (!artifactSha256) missing.push("artifactSha256");

  if (missing.length > 0) {
    return {
      issues: [
        issue(
          "missing_build_identity",
          "provenance",
          `Registry-fact provenance is missing the graph build identity: ${missing.join(", ")}.`,
          { missing },
        ),
      ],
      verified: [],
    };
  }

  const verified: string[] = ["build.buildId", "build.artifactSha256"];
  const issues: ReasoningEvidenceIssue[] = [];

  if (artifactSha256 && !SHA256_HEX.test(artifactSha256)) {
    issues.push(
      issue(
        "invalid_artifact_sha256",
        "provenance",
        `Artifact hash ${artifactSha256} is not a lowercase SHA-256 hex digest.`,
        { missing: ["artifactSha256"] },
      ),
    );
    verified.splice(verified.indexOf("build.artifactSha256"), 1);
  }

  return { issues, verified };
}

function registryChainIssues(input: ReasoningRegistryFactEvidence): {
  readonly issues: readonly ReasoningEvidenceIssue[];
  readonly verified: readonly string[];
} {
  const issues: ReasoningEvidenceIssue[] = [];
  const verified: string[] = [];
  const nodeById = new Map(input.graph.nodes.map((node) => [node.id, node]));
  const products = input.graph.nodes.filter((node) => node.label === "MedicinalProduct");

  if (products.length === 0) {
    issues.push(
      issue(
        "missing_registry_product",
        "provenance",
        "Registry-fact evidence contains no MedicinalProduct node to carry the provenance chain.",
        { missing: ["MedicinalProduct"] },
      ),
    );
    return { issues, verified };
  }

  if (input.productKey !== undefined) {
    const matches = products.some(
      (product) => stringProperty(product.properties, "productKey") === input.productKey,
    );
    if (!matches) {
      issues.push(
        issue(
          "registry_product_key_mismatch",
          "provenance",
          `Registry-fact claim names productKey ${input.productKey}, but no product node carries it.`,
          { subject: input.productKey, missing: ["productKey"] },
        ),
      );
    }
  }

  let matchedRequestedSource = input.sourceId === undefined;

  for (const product of products) {
    const productKey = stringProperty(product.properties, "productKey");
    if (!productKey) {
      issues.push(
        issue(
          "missing_registry_product_key",
          "provenance",
          `Product ${product.id} has no canonical productKey row reference.`,
          { subject: product.id, missing: ["productKey"] },
        ),
      );
    } else {
      verified.push(`product.${product.id}.productKey`);
    }

    const registeredIn = input.graph.edges.filter(
      (edge) => edge.type === "REGISTERED_IN" && edge.from === product.id,
    );

    if (registeredIn.length === 0) {
      issues.push(
        issue(
          "missing_registered_in_chain",
          "provenance",
          `Product ${product.id} has no REGISTERED_IN edge to a Source node.`,
          { subject: product.id, missing: ["REGISTERED_IN"] },
        ),
      );
      continue;
    }

    for (const edge of registeredIn) {
      const source = nodeById.get(edge.to);
      if (!source || source.label !== "Source") {
        issues.push(
          issue(
            "missing_registry_source",
            "provenance",
            `REGISTERED_IN ${edge.from} -> ${edge.to} does not resolve to a Source node.`,
            { subject: `${edge.from}->${edge.to}`, missing: ["Source"] },
          ),
        );
        continue;
      }

      const sourceId = stringProperty(source.properties, "sourceId");
      const authorityLevel = source.properties.authorityLevel;

      if (!sourceId) {
        issues.push(
          issue(
            "missing_registry_source_id",
            "provenance",
            `Source ${source.id} has no sourceId.`,
            { subject: source.id, missing: ["sourceId"] },
          ),
        );
      } else {
        verified.push(`source.${source.id}.sourceId`);
      }

      if (typeof authorityLevel !== "number" || !Number.isFinite(authorityLevel)) {
        issues.push(
          issue(
            "missing_registry_authority_level",
            "provenance",
            `Source ${source.id} has no numeric authorityLevel.`,
            { subject: source.id, missing: ["authorityLevel"] },
          ),
        );
      } else {
        verified.push(`source.${source.id}.authorityLevel`);
      }

      verified.push(`REGISTERED_IN.${edge.from}->${edge.to}`);

      if (input.sourceId !== undefined && sourceId === input.sourceId) {
        matchedRequestedSource = true;
      }
    }
  }

  if (!matchedRequestedSource) {
    issues.push(
      issue(
        "registry_source_id_mismatch",
        "provenance",
        `Registry-fact claim names sourceId ${String(input.sourceId)}, but the provenance chain does not contain it.`,
        { subject: input.sourceId, missing: ["sourceId"] },
      ),
    );
  }

  return { issues, verified };
}

function offsetsAreValid(fields: ReasoningTextSpanFields): boolean {
  const { localStart, localEnd, documentStart, documentEnd } = fields;
  if (
    localStart === undefined ||
    localEnd === undefined ||
    documentStart === undefined ||
    documentEnd === undefined
  ) {
    return false;
  }
  if (
    !Number.isInteger(localStart) ||
    !Number.isInteger(localEnd) ||
    !Number.isInteger(documentStart) ||
    !Number.isInteger(documentEnd)
  ) {
    return false;
  }
  return (
    localStart >= 0 &&
    localEnd > localStart &&
    documentStart >= 0 &&
    documentEnd > documentStart &&
    documentEnd - documentStart === localEnd - localStart
  );
}

function textSpanIssues(fields: ReasoningTextSpanFields): {
  readonly issues: readonly ReasoningEvidenceIssue[];
  readonly verified: readonly string[];
} {
  const issues: ReasoningEvidenceIssue[] = [];
  const verified: string[] = [];
  const missing: string[] = [];

  const artifactId = nonEmptyString(fields.artifactId);
  const quote = nonEmptyString(fields.quote);
  const quoteSha256 = nonEmptyString(fields.quoteSha256);

  if (!artifactId) missing.push("artifactId");
  if (!quote) missing.push("quote");
  for (const name of ["localStart", "localEnd", "documentStart", "documentEnd"] as const) {
    if (fields[name] === undefined) missing.push(name);
  }
  if (!quoteSha256) missing.push("quoteSha256");

  if (missing.length > 0) {
    issues.push(
      issue(
        "missing_text_span_fields",
        "provenance",
        `Text-span provenance is missing: ${missing.join(", ")}.`,
        { missing },
      ),
    );
  }

  if (artifactId) verified.push("evidence.artifactId");

  if (quote) verified.push("evidence.quote");

  if (offsetsAreValid(fields)) {
    verified.push("evidence.localStart", "evidence.localEnd");
    verified.push("evidence.documentStart", "evidence.documentEnd");
  } else if (
    fields.localStart !== undefined ||
    fields.localEnd !== undefined ||
    fields.documentStart !== undefined ||
    fields.documentEnd !== undefined
  ) {
    issues.push(
      issue(
        "invalid_text_span_offsets",
        "provenance",
        "Text-span offsets must be integers with localStart < localEnd, documentStart < documentEnd, and equal local/document lengths.",
        {
          missing: ["localStart", "localEnd", "documentStart", "documentEnd"],
        },
      ),
    );
  }

  if (quoteSha256) {
    if (!SHA256_HEX.test(quoteSha256)) {
      issues.push(
        issue(
          "invalid_quote_sha256",
          "provenance",
          `Quote hash ${quoteSha256} is not a lowercase SHA-256 hex digest.`,
          { missing: ["quoteSha256"] },
        ),
      );
    } else if (quote && sha256(quote) !== quoteSha256) {
      issues.push(
        issue("quote_sha256_mismatch", "provenance", "Quote hash does not match the exact quote.", {
          missing: ["quoteSha256"],
        }),
      );
    } else if (quote) {
      verified.push("evidence.quoteSha256");
    }
  }

  return { issues, verified };
}

/**
 * Validate one evidence claim against G-01 and R-08.
 *
 * All failing checks are returned; the validator never drops an evidence
 * item because one field is missing. The original input is kept unchanged in
 * the result for source traceability.
 */
export function validateReasoningEvidence(
  input: ReasoningEvidenceInput,
): ReasoningEvidenceValidation {
  if (input.kind === "registry_fact") {
    const graph = input.graph;
    const publication = publicationIssues(graph.nodes, graph.edges);
    const structural = validateGraphBatch(structuralBatch(graph)).errors.map((error) =>
      issue(
        error.code,
        "identity",
        error.message,
        error.subject === undefined ? {} : { subject: error.subject },
      ),
    );
    const build = buildIdentityIssues(input.build);
    const chain = registryChainIssues(input);
    const issues = [...publication, ...structural, ...build.issues, ...chain.issues];

    return {
      valid: issues.length === 0,
      kind: input.kind,
      issues,
      publication: {
        nodesChecked: graph.nodes.length,
        edgesChecked: graph.edges.length,
        attachmentChecked: false,
        valid: publication.length === 0,
      },
      verified: [...build.verified, ...chain.verified],
      input,
    };
  }

  if (input.kind === "text_span") {
    const publication = attachmentPublicationIssues(input.attachment);
    const span = textSpanIssues(input.evidence);
    const issues = [...publication, ...span.issues];

    return {
      valid: issues.length === 0,
      kind: input.kind,
      issues,
      publication: {
        nodesChecked: 0,
        edgesChecked: 0,
        attachmentChecked: input.attachment !== undefined,
        valid: publication.length === 0,
      },
      verified: span.verified,
      input,
    };
  }

  /**
   * Runtime guard for callers that bypass the TypeScript union. No new
   * provenance kind is accepted.
   */
  return {
    valid: false,
    kind: (input as { readonly kind: ReasoningEvidenceKind }).kind,
    issues: [
      issue(
        "unsupported_evidence_kind",
        "provenance",
        `Evidence kind ${String((input as { readonly kind: unknown }).kind)} is not an approved R-08 provenance kind.`,
        { missing: ["kind"] },
      ),
    ],
    publication: {
      nodesChecked: 0,
      edgesChecked: 0,
      attachmentChecked: false,
      valid: false,
    },
    verified: [],
    input,
  };
}
