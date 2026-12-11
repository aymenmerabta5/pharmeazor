/**
 * Closed-template multi-hop chains over the published `kg-v1` graph.
 *
 * A chain is a fixed sequence of directed, typed traversals that answers a
 * question no single bounded path read expresses: "which other dossiers share
 * an active substance with this one", "which products share a therapeutic class
 * with this dossier's products", "who holds the authorisation of this dossier's
 * products".
 *
 * Two deliberate constraints separate this module from a free graph query:
 *
 * 1. The plan is chosen from a closed template list. There is no model-written
 *    Cypher, no free intent string and no open-ended traversal.
 * 2. Execution is a bounded beam. Every step reads at most `expansionLimit`
 *    neighbours, carries at most `beamWidth` candidates forward, spends at most
 *    `maxNodesRead` records, and never reports a total when it truncated.
 *
 * The module is pure: it owns templates, planning, beam control and metrics. A
 * `ChainStepReader` supplies published graph records; the Neo4j implementation
 * lives in `packages/api/src/adapters/retrieval/graph-chain.ts`.
 *
 * The user-facing evidence bundle still caps at two hops
 * (`MAX_BUNDLE_HOPS` in the graph-reasoning adapter). `CHAIN_USER_FACING_DEPTH`
 * records that cap here so a plan can say, honestly, that it exceeds the
 * current user-facing surface.
 */

import { isPublishedGraphRecord } from "../kg/population/graph-publication";
import {
  GRAPH_EDGE_ENDPOINTS,
  GRAPH_ID_PREFIX,
  GRAPH_SCHEMA_VERSION,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
} from "../kg/graph";
import {
  REASONING_MAX_DEPTH,
  REASONING_PROVENANCE_ONLY_EDGE_TYPES,
  REASONING_REVERSE_EDGE_TYPES,
  validateReasoningPath,
  type ReasoningGraphPath,
  type ReasoningPathDirection,
} from "./path-validation";

export const CHAIN_TEMPLATE_VERSION = "reasoning-chain-v1" as const;

/** The user-facing evidence surface currently stops at two hops. */
export const CHAIN_USER_FACING_DEPTH = 2;

/** Beam defaults. These are read budgets, not graph policy. */
export const DEFAULT_CHAIN_BEAM_WIDTH = 512;
export const MAX_CHAIN_BEAM_WIDTH = 2_048;
export const DEFAULT_CHAIN_EXPANSION_LIMIT = 2_000;
export const MAX_CHAIN_EXPANSION_LIMIT = 10_000;
export const DEFAULT_CHAIN_NODE_BUDGET = 20_000;
export const MAX_CHAIN_NODE_BUDGET = 100_000;

export const CHAIN_INTENTS = [
  "other_dossiers_sharing_substance",
  "other_products_sharing_substance",
  "products_sharing_therapeutic_class",
  "authorization_holders_of_dossier",
] as const;

export type ChainIntent = (typeof CHAIN_INTENTS)[number];

export interface ChainStepTemplate {
  readonly edgeType: GraphEdgeType;
  readonly direction: ReasoningPathDirection;
  readonly toLabel: GraphNodeLabel;
  readonly description: string;
}

export interface ChainTemplate {
  readonly id: string;
  readonly intent: ChainIntent;
  readonly title: string;
  readonly startLabel: GraphNodeLabel;
  readonly targetLabel: GraphNodeLabel;
  /** Drop the starting node from the final target set. */
  readonly excludeSeed: boolean;
  /**
   * Drop the nodes reached by the first step from the final target set. The
   * class template uses it to mean "other products than the dossier's own".
   */
  readonly excludeFirstStepNodes: boolean;
  readonly steps: readonly ChainStepTemplate[];
}

const CHAIN_TEMPLATES: readonly ChainTemplate[] = [
  {
    id: "chain:other-dossiers-sharing-substance",
    intent: "other_dossiers_sharing_substance",
    title: "Other dossiers sharing an active substance",
    startLabel: "MedicineGroup",
    targetLabel: "MedicineGroup",
    excludeSeed: true,
    excludeFirstStepNodes: false,
    steps: [
      {
        edgeType: "HAS_PRODUCT",
        direction: "forward",
        toLabel: "MedicinalProduct",
        description: "dossier products",
      },
      {
        edgeType: "CONTAINS_SUBSTANCE",
        direction: "forward",
        toLabel: "Substance",
        description: "active substances of those products",
      },
      {
        edgeType: "CONTAINS_SUBSTANCE",
        direction: "reverse",
        toLabel: "MedicinalProduct",
        description: "products containing those substances",
      },
      {
        edgeType: "HAS_PRODUCT",
        direction: "reverse",
        toLabel: "MedicineGroup",
        description: "dossiers owning those products",
      },
    ],
  },
  {
    id: "chain:other-products-sharing-substance",
    intent: "other_products_sharing_substance",
    title: "Other products sharing an active substance",
    startLabel: "MedicineGroup",
    targetLabel: "MedicinalProduct",
    excludeSeed: false,
    excludeFirstStepNodes: true,
    steps: [
      {
        edgeType: "HAS_PRODUCT",
        direction: "forward",
        toLabel: "MedicinalProduct",
        description: "dossier products",
      },
      {
        edgeType: "CONTAINS_SUBSTANCE",
        direction: "forward",
        toLabel: "Substance",
        description: "active substances of those products",
      },
      {
        edgeType: "CONTAINS_SUBSTANCE",
        direction: "reverse",
        toLabel: "MedicinalProduct",
        description: "other products containing those substances",
      },
    ],
  },
  {
    id: "chain:products-sharing-therapeutic-class",
    intent: "products_sharing_therapeutic_class",
    title: "Other products sharing a therapeutic class",
    startLabel: "MedicineGroup",
    targetLabel: "MedicinalProduct",
    excludeSeed: false,
    excludeFirstStepNodes: true,
    steps: [
      {
        edgeType: "HAS_PRODUCT",
        direction: "forward",
        toLabel: "MedicinalProduct",
        description: "dossier products",
      },
      {
        edgeType: "CLASSIFIED_AS",
        direction: "forward",
        toLabel: "TherapeuticClass",
        description: "therapeutic classes of those products",
      },
      {
        edgeType: "CLASSIFIED_AS",
        direction: "reverse",
        toLabel: "MedicinalProduct",
        description: "other products in those classes",
      },
    ],
  },
  {
    id: "chain:authorization-holders-of-dossier",
    intent: "authorization_holders_of_dossier",
    title: "Authorisation holders of a dossier's products",
    startLabel: "MedicineGroup",
    targetLabel: "Organization",
    excludeSeed: false,
    excludeFirstStepNodes: false,
    steps: [
      {
        edgeType: "HAS_PRODUCT",
        direction: "forward",
        toLabel: "MedicinalProduct",
        description: "dossier products",
      },
      {
        edgeType: "AUTHORIZATION_HOLDER",
        direction: "forward",
        toLabel: "Organization",
        description: "marketing-authorisation holders",
      },
    ],
  },
];

export function chainTemplates(): readonly ChainTemplate[] {
  return CHAIN_TEMPLATES;
}

export interface ChainTemplateValidation {
  readonly ok: boolean;
  readonly issues: readonly string[];
}

/**
 * Proves the closed list obeys the adopted traversal policy. A template that
 * fails this check is a code defect, never a runtime input.
 */
export function validateChainTemplates(
  templates: readonly ChainTemplate[] = CHAIN_TEMPLATES,
): ChainTemplateValidation {
  const issues: string[] = [];
  const intents = new Set<string>();
  const ids = new Set<string>();

  for (const template of templates) {
    if (ids.has(template.id)) issues.push(`Duplicate template id ${template.id}`);
    ids.add(template.id);
    if (intents.has(template.intent)) issues.push(`Duplicate chain intent ${template.intent}`);
    intents.add(template.intent);

    if (!(CHAIN_INTENTS as readonly string[]).includes(template.intent)) {
      issues.push(`Template ${template.id} uses unknown intent ${template.intent}`);
    }
    if (template.steps.length === 0) {
      issues.push(`Template ${template.id} has no steps`);
    }
    if (template.steps.length > REASONING_MAX_DEPTH) {
      issues.push(
        `Template ${template.id} has ${template.steps.length} steps, above the approved maximum ${REASONING_MAX_DEPTH}`,
      );
    }

    let current = template.startLabel;
    for (const [index, step] of template.steps.entries()) {
      const endpoints = GRAPH_EDGE_ENDPOINTS[step.edgeType];
      const expectedFrom = step.direction === "forward" ? current : step.toLabel;
      const expectedTo = step.direction === "forward" ? step.toLabel : current;

      if (!endpoints.from.includes(expectedFrom) || !endpoints.to.includes(expectedTo)) {
        issues.push(
          `Template ${template.id} step ${index} (${step.edgeType} ${step.direction}) does not connect ${expectedFrom} -> ${expectedTo}`,
        );
      }
      if (step.direction === "reverse" && !REASONING_REVERSE_EDGE_TYPES.includes(step.edgeType)) {
        issues.push(
          `Template ${template.id} step ${index} reverses ${step.edgeType}, which is not an approved reverse pattern`,
        );
      }
      if (
        REASONING_PROVENANCE_ONLY_EDGE_TYPES.includes(step.edgeType) &&
        index !== template.steps.length - 1
      ) {
        issues.push(
          `Template ${template.id} step ${index} uses provenance-only ${step.edgeType} before the terminal step`,
        );
      }
      current = step.toLabel;
    }

    if (current !== template.targetLabel) {
      issues.push(
        `Template ${template.id} ends at ${current} but declares target ${template.targetLabel}`,
      );
    }
    if (!GRAPH_ID_PREFIX[template.startLabel]) {
      issues.push(`Template ${template.id} has no id prefix for ${template.startLabel}`);
    }
    if (template.excludeFirstStepNodes && template.steps[0]?.toLabel !== "MedicinalProduct") {
      issues.push(`Template ${template.id} excludes first-step nodes without a product first step`);
    }
  }

  return { ok: issues.length === 0, issues };
}

export interface ChainPlan {
  readonly planId: string;
  readonly templateId: string;
  readonly intent: ChainIntent;
  readonly title: string;
  readonly startId: string;
  readonly startLabel: GraphNodeLabel;
  readonly targetLabel: GraphNodeLabel;
  readonly steps: readonly ChainStepTemplate[];
  readonly depth: number;
  readonly maxDepth: number;
  readonly userFacingDepth: number;
  /** True when the plan needs more hops than the user-facing surface allows. */
  readonly exceedsUserFacingDepth: boolean;
  readonly templateVersion: string;
  readonly schemaVersion: string;
}

export type ChainPlanFailureCode = "unknown_intent" | "invalid_start_id" | "invalid_template";

export type ChainPlanResult =
  | { readonly ok: true; readonly plan: ChainPlan }
  | {
      readonly ok: false;
      readonly code: ChainPlanFailureCode;
      readonly message: string;
      readonly allowedIntents?: readonly ChainIntent[];
    };

export interface ChainPlanRequest {
  readonly intent: string;
  readonly startId: string;
}

export function planReasoningChain(request: ChainPlanRequest): ChainPlanResult {
  const template = CHAIN_TEMPLATES.find((entry) => entry.intent === request.intent);
  if (!template) {
    return {
      ok: false,
      code: "unknown_intent",
      message: `Unknown chain intent ${JSON.stringify(request.intent)}; the planner only accepts the closed template list.`,
      allowedIntents: CHAIN_INTENTS,
    };
  }

  const validation = validateChainTemplates([template]);
  if (!validation.ok) {
    return {
      ok: false,
      code: "invalid_template",
      message: validation.issues.join("; "),
    };
  }

  const startId = request.startId.trim();
  const prefix = GRAPH_ID_PREFIX[template.startLabel];
  if (!startId.startsWith(prefix) || startId.length === prefix.length) {
    return {
      ok: false,
      code: "invalid_start_id",
      message: `Chain ${template.id} starts at a ${template.startLabel}; expected an id with prefix ${prefix}.`,
    };
  }

  return {
    ok: true,
    plan: {
      planId: `${template.id}@${CHAIN_TEMPLATE_VERSION}:${startId}`,
      templateId: template.id,
      intent: template.intent,
      title: template.title,
      startId,
      startLabel: template.startLabel,
      targetLabel: template.targetLabel,
      steps: template.steps,
      depth: template.steps.length,
      maxDepth: REASONING_MAX_DEPTH,
      userFacingDepth: CHAIN_USER_FACING_DEPTH,
      exceedsUserFacingDepth: template.steps.length > CHAIN_USER_FACING_DEPTH,
      templateVersion: CHAIN_TEMPLATE_VERSION,
      schemaVersion: GRAPH_SCHEMA_VERSION,
    },
  };
}

// ---------------------------------------------------------------------------
// Step reader port and bounded beam executor
// ---------------------------------------------------------------------------

export interface ChainStepExpansionRequest {
  readonly fromIds: readonly string[];
  readonly edgeType: GraphEdgeType;
  readonly direction: ReasoningPathDirection;
  readonly toLabel: GraphNodeLabel;
  /** Maximum edges to return; a reader may return `truncated` instead of a total. */
  readonly limit: number;
}

export interface ChainStepEdge {
  /**
   * The published edge as the reader returns it. Endpoint labels are filled in
   * by the executor from the two path nodes, because a step expansion knows the
   * neighbour but not which path it will be attached to.
   */
  readonly edge: Omit<GraphEdge, "fromLabel" | "toLabel">;
  readonly node: GraphNode;
}

export interface ChainStepExpansion {
  readonly edges: readonly ChainStepEdge[];
  /** True when the reader hit the limit and more neighbours may exist. */
  readonly truncated: boolean;
}

export interface ChainStepReader {
  /** Load one published node by canonical id, or null when absent. */
  readNode(id: string): Promise<GraphNode | null>;
  expand(request: ChainStepExpansionRequest): Promise<ChainStepExpansion>;
}

export interface ChainExecutionBudget {
  readonly beamWidth?: number;
  readonly expansionLimit?: number;
  readonly maxNodesRead?: number;
}

export interface NormalizedChainBudget {
  readonly beamWidth: number;
  readonly expansionLimit: number;
  readonly maxNodesRead: number;
}

export function normalizeChainBudget(budget: ChainExecutionBudget = {}): NormalizedChainBudget {
  const beamWidth = budget.beamWidth ?? DEFAULT_CHAIN_BEAM_WIDTH;
  const expansionLimit = budget.expansionLimit ?? DEFAULT_CHAIN_EXPANSION_LIMIT;
  const maxNodesRead = budget.maxNodesRead ?? DEFAULT_CHAIN_NODE_BUDGET;

  if (!Number.isInteger(beamWidth) || beamWidth < 1 || beamWidth > MAX_CHAIN_BEAM_WIDTH) {
    throw new Error(`Chain beamWidth must be an integer between 1 and ${MAX_CHAIN_BEAM_WIDTH}`);
  }
  if (
    !Number.isInteger(expansionLimit) ||
    expansionLimit < 1 ||
    expansionLimit > MAX_CHAIN_EXPANSION_LIMIT
  ) {
    throw new Error(
      `Chain expansionLimit must be an integer between 1 and ${MAX_CHAIN_EXPANSION_LIMIT}`,
    );
  }
  if (!Number.isInteger(maxNodesRead) || maxNodesRead < 1 || maxNodesRead > MAX_CHAIN_NODE_BUDGET) {
    throw new Error(`Chain maxNodesRead must be an integer between 1 and ${MAX_CHAIN_NODE_BUDGET}`);
  }
  return { beamWidth, expansionLimit, maxNodesRead };
}

export type ChainStopReason =
  | "completed"
  | "start_not_found"
  | "expansion_empty"
  | "node_budget"
  | "reader_error";

export type ChainReasonCode =
  | "start_not_found"
  | "expansion_truncated"
  | "beam_width_trimmed"
  | "node_budget_exceeded"
  | "invalid_expansion"
  | "invalid_path"
  | "reader_failure";

export interface ChainStepDiagnostics {
  readonly index: number;
  readonly edgeType: GraphEdgeType;
  readonly direction: ReasoningPathDirection;
  readonly fromCount: number;
  readonly expanded: number;
  readonly kept: number;
  readonly dropped: number;
  readonly truncated: boolean;
}

export interface ChainExecutionDiagnostics {
  readonly steps: readonly ChainStepDiagnostics[];
  readonly nodesRead: number;
  readonly rejectedExpansions: number;
  readonly repeatedNodes: number;
  readonly invalidPaths: number;
  readonly truncated: boolean;
  readonly stopReason: ChainStopReason;
  readonly reasonCodes: readonly ChainReasonCode[];
  readonly budget: NormalizedChainBudget;
  /** Present only when the reader threw; the code is `reader_failure`. */
  readonly errorMessage?: string;
}

export interface ChainTarget {
  readonly node: GraphNode;
  readonly path: ReasoningGraphPath;
  /** Number of distinct parents in the previous step that reached this node. */
  readonly support: number;
}

export interface ChainExecutionResult {
  readonly plan: ChainPlan;
  readonly targets: readonly ChainTarget[];
  /** Exact target count when complete; null whenever anything was truncated. */
  readonly total: number | null;
  readonly truncated: boolean;
  readonly diagnostics: ChainExecutionDiagnostics;
}

interface FrontierEntry {
  readonly path: ReasoningGraphPath;
  readonly support: number;
}

function chainPathKey(path: ReasoningGraphPath): string {
  const nodes = path.nodes.map((node) => node.id).join("\u0000");
  const edges = path.edges
    .map((edge) => `${edge.type}\u0000${edge.from}\u0000${edge.to}`)
    .join("\u0001");
  return `${nodes}\u0002${edges}`;
}

function lastNode(entry: FrontierEntry): GraphNode {
  const node = entry.path.nodes.at(-1);
  if (!node) throw new Error("A chain frontier entry has no node");
  return node;
}

function expansionConnects(
  entry: FrontierEntry,
  step: ChainStepTemplate,
  candidate: ChainStepEdge,
): boolean {
  const node = lastNode(entry);
  const { edge } = candidate;
  if (edge.type !== step.edgeType) return false;
  if (candidate.node.label !== step.toLabel) return false;
  if (step.direction === "forward") {
    return edge.from === node.id && edge.to === candidate.node.id;
  }
  return edge.to === node.id && edge.from === candidate.node.id;
}

function compareTargets(left: ChainTarget, right: ChainTarget): number {
  if (left.support !== right.support) return right.support - left.support;
  return compareText(chainPathKey(left.path), chainPathKey(right.path));
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export async function executeReasoningChain(
  plan: ChainPlan,
  reader: ChainStepReader,
  budgetInput: ChainExecutionBudget = {},
): Promise<ChainExecutionResult> {
  const budget = normalizeChainBudget(budgetInput);
  const seenReasonCodes = new Set<ChainReasonCode>();
  let truncated = false;
  let nodesRead = 0;
  let rejectedExpansions = 0;
  let repeatedNodes = 0;
  let invalidPaths = 0;
  let stopReason: ChainStopReason = "completed";
  let readerErrorMessage: string | undefined;

  const stepDiagnostics: ChainStepDiagnostics[] = [];

  let startNode: GraphNode | null;
  try {
    startNode = await reader.readNode(plan.startId);
  } catch (error) {
    return {
      plan,
      targets: [],
      total: null,
      truncated: true,
      diagnostics: {
        steps: [],
        nodesRead: 0,
        rejectedExpansions: 0,
        repeatedNodes: 0,
        invalidPaths: 0,
        truncated: true,
        stopReason: "reader_error",
        reasonCodes: ["reader_failure"],
        budget,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    };
  }
  if (
    !startNode ||
    startNode.label !== plan.startLabel ||
    !isPublishedGraphRecord(startNode.properties)
  ) {
    seenReasonCodes.add("start_not_found");
    return {
      plan,
      targets: [],
      total: 0,
      truncated: false,
      diagnostics: {
        steps: [],
        nodesRead: 0,
        rejectedExpansions: 0,
        repeatedNodes: 0,
        invalidPaths: 0,
        truncated: false,
        stopReason: "start_not_found",
        reasonCodes: [...seenReasonCodes],
        budget,
      },
    };
  }

  let frontier: readonly FrontierEntry[] = [
    { path: { nodes: [startNode], edges: [] }, support: 1 },
  ];
  let firstStepIds: ReadonlySet<string> | null = null;

  for (const [index, step] of plan.steps.entries()) {
    if (nodesRead >= budget.maxNodesRead) {
      stopReason = "node_budget";
      truncated = true;
      seenReasonCodes.add("node_budget_exceeded");
      break;
    }

    const fromIds = [...new Set(frontier.map((entry) => lastNode(entry).id))].sort(compareText);
    const remaining = budget.maxNodesRead - nodesRead;
    const limit = Math.min(budget.expansionLimit, remaining);

    let expansion: ChainStepExpansion;
    try {
      expansion = await reader.expand({
        fromIds,
        edgeType: step.edgeType,
        direction: step.direction,
        toLabel: step.toLabel,
        limit,
      });
    } catch (error) {
      stopReason = "reader_error";
      truncated = true;
      seenReasonCodes.add("reader_failure");
      stepDiagnostics.push({
        index,
        edgeType: step.edgeType,
        direction: step.direction,
        fromCount: fromIds.length,
        expanded: 0,
        kept: 0,
        dropped: 0,
        truncated: true,
      });
      readerErrorMessage = error instanceof Error ? error.message : String(error);
      break;
    }

    const ordered = [...expansion.edges].sort((left, right) => {
      const nodeOrder = compareText(left.node.id, right.node.id);
      if (nodeOrder !== 0) return nodeOrder;
      return compareText(
        `${left.edge.type}:${left.edge.from}>${left.edge.to}`,
        `${right.edge.type}:${right.edge.from}>${right.edge.to}`,
      );
    });
    const affordable = Math.max(0, Math.min(ordered.length, remaining));
    const acceptedExpansion = ordered.slice(0, affordable);
    if (affordable < ordered.length || expansion.truncated) {
      truncated = true;
      seenReasonCodes.add("expansion_truncated");
    }
    nodesRead += acceptedExpansion.length;

    const frontierByNode = new Map(frontier.map((entry) => [lastNode(entry).id, entry]));
    const bestByNode = new Map<
      string,
      { readonly entry: FrontierEntry; readonly key: string; readonly parents: Set<string> }
    >();

    for (const candidate of acceptedExpansion) {
      const parentId = step.direction === "forward" ? candidate.edge.from : candidate.edge.to;
      const parent = frontierByNode.get(parentId);
      if (!parent) {
        rejectedExpansions += 1;
        seenReasonCodes.add("invalid_expansion");
        continue;
      }
      if (!expansionConnects(parent, step, candidate)) {
        rejectedExpansions += 1;
        seenReasonCodes.add("invalid_expansion");
        continue;
      }
      if (!isPublishedGraphRecord(candidate.node.properties)) {
        rejectedExpansions += 1;
        seenReasonCodes.add("invalid_expansion");
        continue;
      }
      if (parent.path.nodes.some((node) => node.id === candidate.node.id)) {
        repeatedNodes += 1;
        continue;
      }

      const parentNode = lastNode(parent);
      const edge: GraphEdge = {
        ...candidate.edge,
        fromLabel: step.direction === "forward" ? parentNode.label : candidate.node.label,
        toLabel: step.direction === "forward" ? candidate.node.label : parentNode.label,
      };
      const path: ReasoningGraphPath = {
        nodes: [...parent.path.nodes, candidate.node],
        edges: [...parent.path.edges, edge],
      };
      const key = chainPathKey(path);
      const current = bestByNode.get(candidate.node.id);
      if (!current) {
        bestByNode.set(candidate.node.id, {
          entry: { path, support: 1 },
          key,
          parents: new Set([parentId]),
        });
        continue;
      }
      current.parents.add(parentId);
      if (key < current.key) {
        bestByNode.set(candidate.node.id, {
          entry: { path, support: 1 },
          key,
          parents: current.parents,
        });
      }
    }

    if (bestByNode.size === 0) {
      stepDiagnostics.push({
        index,
        edgeType: step.edgeType,
        direction: step.direction,
        fromCount: fromIds.length,
        expanded: acceptedExpansion.length,
        kept: 0,
        dropped: 0,
        truncated: expansion.truncated,
      });
      frontier = [];
      if (rejectedExpansions > 0) {
        // The reader returned candidates that could not be attached or were not
        // published: the closure is unknown, never an exact zero.
        truncated = true;
        seenReasonCodes.add("invalid_expansion");
      }
      if (truncated || expansion.truncated) {
        stopReason = "expansion_empty";
      }
      break;
    }

    if (index === 0) {
      firstStepIds = new Set(bestByNode.keys());
    }

    const candidates: FrontierEntry[] = [...bestByNode.values()]
      .map((value) => ({
        path: value.entry.path,
        support: value.parents.size,
      }))
      .sort((left, right) => {
        if (left.support !== right.support) return right.support - left.support;
        return compareText(chainPathKey(left.path), chainPathKey(right.path));
      });

    const isFinalStep = index === plan.steps.length - 1;
    if (isFinalStep) {
      frontier = candidates;
      stepDiagnostics.push({
        index,
        edgeType: step.edgeType,
        direction: step.direction,
        fromCount: fromIds.length,
        expanded: acceptedExpansion.length,
        kept: candidates.length,
        dropped: 0,
        truncated: expansion.truncated,
      });
      continue;
    }

    const kept = candidates.slice(0, budget.beamWidth);
    const dropped = candidates.length - kept.length;
    if (dropped > 0) {
      truncated = true;
      seenReasonCodes.add("beam_width_trimmed");
    }
    frontier = kept;
    stepDiagnostics.push({
      index,
      edgeType: step.edgeType,
      direction: step.direction,
      fromCount: fromIds.length,
      expanded: acceptedExpansion.length,
      kept: kept.length,
      dropped,
      truncated: expansion.truncated,
    });
  }

  const targets: ChainTarget[] = [];
  if (stopReason === "completed" && frontier.length > 0) {
    for (const entry of frontier) {
      const node = lastNode(entry);
      if (plan.steps.length > 0 && entry.path.edges.length !== plan.steps.length) continue;
      const template = CHAIN_TEMPLATES.find((value) => value.id === plan.templateId);
      if (template?.excludeSeed && node.id === plan.startId) continue;
      if (template?.excludeFirstStepNodes && firstStepIds?.has(node.id)) continue;

      const validation = validateReasoningPath(entry.path);
      if (!validation.valid) {
        invalidPaths += 1;
        seenReasonCodes.add("invalid_path");
        truncated = true;
        continue;
      }
      targets.push({ node, path: entry.path, support: entry.support });
    }
    targets.sort(compareTargets);
  }

  if (rejectedExpansions > 0) {
    // A rejected candidate is a reader defect: a target set produced around it
    // is not provably complete, even when the beam finished.
    truncated = true;
    seenReasonCodes.add("invalid_expansion");
  }

  const complete = stopReason === "completed" && !truncated;
  return {
    plan,
    targets,
    total: complete ? targets.length : null,
    truncated: !complete,
    diagnostics: {
      steps: stepDiagnostics,
      nodesRead,
      rejectedExpansions,
      repeatedNodes,
      invalidPaths,
      truncated: !complete,
      stopReason,
      reasonCodes: [...seenReasonCodes],
      budget,
      ...(readerErrorMessage === undefined ? {} : { errorMessage: readerErrorMessage }),
    },
  };
}

// ---------------------------------------------------------------------------
// Gold-target metrics
// ---------------------------------------------------------------------------

export interface ChainGoldScenario {
  readonly chainId: string;
  readonly intent: ChainIntent;
  readonly startId: string;
  readonly expectedDepth: number;
  readonly expectedTargets: readonly string[];
}

export interface ChainScenarioEvaluation {
  readonly chainId: string;
  readonly intent: ChainIntent;
  readonly startId: string;
  readonly depth: number;
  readonly predicted: readonly string[];
  readonly gold: readonly string[];
  readonly truePositives: readonly string[];
  readonly falsePositives: readonly string[];
  readonly falseNegatives: readonly string[];
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly exactMatch: boolean;
  readonly traversalCompleted: boolean;
  readonly pathDepthCorrect: boolean;
  readonly truncated: boolean;
  readonly total: number | null;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

export function evaluateChainExecution(
  result: ChainExecutionResult,
  gold: ChainGoldScenario,
): ChainScenarioEvaluation {
  const predicted = result.targets.map((target) => target.node.id);
  const predictedSet = new Set(predicted);
  const goldSet = new Set(gold.expectedTargets);
  const truePositives = [...predictedSet].filter((id) => goldSet.has(id)).sort(compareText);
  const falsePositives = [...predictedSet].filter((id) => !goldSet.has(id)).sort(compareText);
  const falseNegatives = [...goldSet].filter((id) => !predictedSet.has(id)).sort(compareText);

  const precision =
    predicted.length === 0
      ? gold.expectedTargets.length === 0
        ? 1
        : 0
      : ratio(truePositives.length, predicted.length);
  const recall =
    gold.expectedTargets.length === 0
      ? predicted.length === 0
        ? 1
        : 0
      : ratio(truePositives.length, gold.expectedTargets.length);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    chainId: gold.chainId,
    intent: gold.intent,
    startId: gold.startId,
    depth: result.plan.depth,
    predicted,
    gold: [...gold.expectedTargets],
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    f1,
    exactMatch:
      predictedSet.size === goldSet.size && [...goldSet].every((id) => predictedSet.has(id)),
    traversalCompleted: result.diagnostics.stopReason === "completed" && !result.truncated,
    pathDepthCorrect: result.targets.every(
      (target) => target.path.edges.length === gold.expectedDepth,
    ),
    truncated: result.truncated,
    total: result.total,
  };
}

export interface ChainEvaluationSummary {
  readonly scenarios: number;
  readonly exactMatches: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly microPrecision: number;
  readonly microRecall: number;
  readonly microF1: number;
  readonly truncatedScenarios: number;
  readonly traversalCompletedScenarios: number;
  readonly pathDepthCorrectScenarios: number;
}

export function summarizeChainEvaluations(
  evaluations: readonly ChainScenarioEvaluation[],
): ChainEvaluationSummary {
  const truePositives = evaluations.reduce((sum, entry) => sum + entry.truePositives.length, 0);
  const falsePositives = evaluations.reduce((sum, entry) => sum + entry.falsePositives.length, 0);
  const falseNegatives = evaluations.reduce((sum, entry) => sum + entry.falseNegatives.length, 0);
  const microPrecision =
    truePositives + falsePositives === 0
      ? evaluations.length > 0 && falseNegatives === 0
        ? 1
        : 0
      : truePositives / (truePositives + falsePositives);
  const microRecall =
    truePositives + falseNegatives === 0
      ? evaluations.length > 0 && falsePositives === 0
        ? 1
        : 0
      : truePositives / (truePositives + falseNegatives);
  const microF1 =
    microPrecision + microRecall === 0
      ? 0
      : (2 * microPrecision * microRecall) / (microPrecision + microRecall);

  return {
    scenarios: evaluations.length,
    exactMatches: evaluations.filter((entry) => entry.exactMatch).length,
    truePositives,
    falsePositives,
    falseNegatives,
    microPrecision,
    microRecall,
    microF1,
    truncatedScenarios: evaluations.filter((entry) => entry.truncated).length,
    traversalCompletedScenarios: evaluations.filter((entry) => entry.traversalCompleted).length,
    pathDepthCorrectScenarios: evaluations.filter((entry) => entry.pathDepthCorrect).length,
  };
}
