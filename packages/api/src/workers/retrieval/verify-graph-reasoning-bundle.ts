/**
 * Read-only verification of the runtime evidence bundle against live Neo4j.
 *
 * It loads the registry-graph manifest for build identity and edge counts, reads
 * the live path plus REGISTERED_IN source chain, runs Person 1's claim audit and
 * deterministic conclusion engine, and prints the resulting verdict.
 */
import { readFile } from "node:fs/promises";

import {
  auditReasoningEvidenceClaims,
  evaluateReasoningConclusion,
  type GraphEdgeType,
} from "@repo/modules/retrieval";

import {
  type GraphReasoningBundleReadRequest,
  type GraphReasoningBundleReader,
  type GraphReasoningBuildContext,
  type GraphReasoningClaimRequest,
} from "../../adapters/retrieval/graph-reasoning";
import { createGraphReasoningBundleReaderFromEnv } from "../../composition/graph-reasoning";

export interface BundleVerificationOptions {
  readonly manifest: string;
  readonly startId: string;
  readonly endId?: string;
  readonly relationshipTypes: readonly GraphEdgeType[];
  readonly minHops: number;
  readonly maxHops: number;
  readonly limit: number;
  readonly claim: GraphReasoningClaimRequest;
  readonly absence?: {
    readonly edgeType: GraphEdgeType;
    readonly from: string;
    readonly to?: string;
  };
}

export interface VerifiedBundle {
  readonly pathKey: string;
  readonly verdict: string | null;
  readonly verdictId: string | null;
  readonly abstained: boolean;
  readonly appliedRule: string;
  readonly reasonCode: string | null;
  readonly pathValid: boolean;
  readonly claimStatuses: readonly string[];
  readonly claimCounts: ReturnType<typeof auditReasoningEvidenceClaims>["counts"];
  readonly conflicts: number;
  readonly blockedConflicts: number;
  readonly evidenceItems: unknown;
}

export interface BundleVerificationResult {
  readonly returned: number;
  readonly total: number | null;
  readonly truncated: boolean;
  readonly cursor: string | null;
  readonly build: GraphReasoningBuildContext;
  readonly bundles: readonly VerifiedBundle[];
}

const HELP = `Read-only live evidence-bundle verification

Usage:
  bun run retrieval:graph:reasoning:bundle -- \\
    --start-id <id> --relationship-types <types> \\
    --medicine-id <MED> --section-code <code> --field <field> --value <value> [options]

Options:
  --end-id <id>
  --min-hops <n>                 Default 1
  --max-hops <n>                 Default 4
  --limit <n>                    Default 20, maximum 50
  --manifest <path>              Default tooling/cleaning-lab/output/registry-graph/manifest.json
  --claim-source-id <id>
  --row-id <id>
  --observed-at <timestamp>
  --absence-edge <kg-v1 type>
  --absence-from <id>
  --absence-to <id>
  --help`;

const DEFAULT_MANIFEST = "tooling/cleaning-lab/output/registry-graph/manifest.json";

export function parseBundleVerificationArgs(
  argv: readonly string[],
): BundleVerificationOptions | { readonly help: true } {
  let manifest = DEFAULT_MANIFEST;
  let startId: string | undefined;
  let endId: string | undefined;
  let relationshipTypes: GraphEdgeType[] = [];
  let minHops = 1;
  let maxHops = 4;
  let limit = 20;
  let medicineId: string | undefined;
  let sectionCode: string | undefined;
  let field: string | undefined;
  let value: string | undefined;
  let claimId: string | undefined;
  let sourceId: string | undefined;
  let rowId: string | undefined;
  let observedAt: string | undefined;
  let absenceEdge: GraphEdgeType | undefined;
  let absenceFrom: string | undefined;
  let absenceTo: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === "--help") return { help: true };
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}`);
    const argument = argv[index + 1];
    if (argument === undefined || argument.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    index += 1;
    switch (flag) {
      case "--manifest":
        manifest = required(argument, flag);
        break;
      case "--start-id":
        startId = required(argument, flag);
        break;
      case "--end-id":
        endId = required(argument, flag);
        break;
      case "--relationship-types":
        relationshipTypes = splitList(argument, flag) as GraphEdgeType[];
        break;
      case "--min-hops":
        minHops = integer(argument, flag);
        break;
      case "--max-hops":
        maxHops = integer(argument, flag);
        break;
      case "--limit":
        limit = integer(argument, flag);
        break;
      case "--claim-id":
        claimId = required(argument, flag);
        break;
      case "--medicine-id":
        medicineId = required(argument, flag);
        break;
      case "--section-code":
        sectionCode = required(argument, flag);
        break;
      case "--field":
        field = required(argument, flag);
        break;
      case "--value":
        value = required(argument, flag);
        break;
      case "--claim-source-id":
        sourceId = required(argument, flag);
        break;
      case "--row-id":
        rowId = required(argument, flag);
        break;
      case "--observed-at":
        observedAt = required(argument, flag);
        break;
      case "--absence-edge":
        absenceEdge = required(argument, flag) as GraphEdgeType;
        break;
      case "--absence-from":
        absenceFrom = required(argument, flag);
        break;
      case "--absence-to":
        absenceTo = required(argument, flag);
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }

  if (
    !startId ||
    relationshipTypes.length === 0 ||
    !medicineId ||
    !sectionCode ||
    !field ||
    !value
  ) {
    throw new Error(
      "Bundle verification requires start-id, relationship-types, medicine-id, section-code, field and value",
    );
  }
  if ((absenceEdge === undefined) !== (absenceFrom === undefined)) {
    throw new Error("--absence-edge and --absence-from must be provided together");
  }
  if (absenceTo !== undefined && absenceEdge === undefined) {
    throw new Error("--absence-to requires --absence-edge");
  }

  return {
    manifest,
    startId,
    ...(endId === undefined ? {} : { endId }),
    relationshipTypes,
    minHops,
    maxHops,
    limit,
    claim: {
      ...(claimId === undefined ? {} : { claimId }),
      medicineId,
      sectionCode,
      field,
      value,
      ...(sourceId === undefined ? {} : { sourceId }),
      ...(rowId === undefined ? {} : { rowId }),
      ...(observedAt === undefined ? {} : { observedAt }),
    },
    ...(absenceEdge === undefined || absenceFrom === undefined
      ? {}
      : {
          absence: {
            edgeType: absenceEdge,
            from: absenceFrom,
            ...(absenceTo === undefined ? {} : { to: absenceTo }),
          },
        }),
  };
}

export function graphBuildContextFromManifest(value: unknown): GraphReasoningBuildContext {
  if (!isRecord(value)) throw new Error("Registry manifest must be an object");
  const buildId = value.buildId;
  const artifactSha256 = value.artifactSha256;
  const counts = value.counts;
  if (typeof buildId !== "string" || !buildId.trim()) {
    throw new Error("Registry manifest has no buildId");
  }
  if (typeof artifactSha256 !== "string" || !artifactSha256.trim()) {
    throw new Error("Registry manifest has no artifactSha256");
  }
  if (!isRecord(counts) || !isRecord(counts.edges)) {
    throw new Error("Registry manifest has no counts.edges object");
  }
  const edgeCounts: Partial<Record<GraphEdgeType, number>> = {};
  for (const [type, count] of Object.entries(counts.edges)) {
    if (typeof count === "number" && Number.isInteger(count) && count >= 0) {
      edgeCounts[type as GraphEdgeType] = count;
    }
  }
  return { buildId, artifactSha256, edgeCounts };
}

export async function verifyGraphReasoningBundles(
  reader: GraphReasoningBundleReader,
  request: GraphReasoningBundleReadRequest,
  build: GraphReasoningBuildContext,
): Promise<BundleVerificationResult> {
  const result = await reader.readBundles(request);
  return {
    returned: result.returned,
    total: result.total,
    truncated: result.truncated,
    cursor: result.cursor,
    build,
    bundles: result.bundles.map((bundle): VerifiedBundle => {
      const audit = auditReasoningEvidenceClaims(bundle.input.claims);
      const conclusion = evaluateReasoningConclusion(bundle.input);
      return {
        pathKey: bundle.pathProvenance.pathKey,
        verdict: conclusion.verdict,
        verdictId: conclusion.verdictId,
        abstained: conclusion.abstained,
        appliedRule: conclusion.appliedRule,
        reasonCode: conclusion.reasonCode,
        pathValid: conclusion.pathValidation?.valid ?? false,
        claimStatuses: audit.claims.map((claim) => claim.status),
        claimCounts: audit.counts,
        conflicts: audit.conflicts.length,
        blockedConflicts: audit.blockedConflicts.length,
        evidenceItems: bundle.evidenceItems,
      };
    }),
  };
}

async function main(): Promise<void> {
  const parsed = parseBundleVerificationArgs(process.argv.slice(2));
  if ("help" in parsed) {
    process.stdout.write(`${HELP}\n`);
    return;
  }

  const manifest = graphBuildContextFromManifest(
    JSON.parse(await readFile(parsed.manifest, "utf8")),
  );
  const reader = createGraphReasoningBundleReaderFromEnv(manifest);
  const result = await verifyGraphReasoningBundles(
    reader,
    {
      startId: parsed.startId,
      ...(parsed.endId === undefined ? {} : { endId: parsed.endId }),
      relationshipTypes: parsed.relationshipTypes,
      minHops: parsed.minHops,
      maxHops: parsed.maxHops,
      limit: parsed.limit,
      claim: parsed.claim,
      ...(parsed.absence === undefined ? {} : { absence: parsed.absence }),
    },
    manifest,
  );

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (
    result.bundles.length === 0 ||
    result.bundles.every((bundle) => bundle.verdict !== "supported")
  ) {
    process.exitCode = 1;
  }
}

function required(value: string, flag: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${flag} must not be empty`);
  return trimmed;
}

function splitList(value: string, flag: string): string[] {
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) throw new Error(`${flag} must contain at least one value`);
  return entries;
}

function integer(value: string, flag: string): number {
  if (!/^\d+$/u.test(value)) throw new Error(`${flag} must be a non-negative integer`);
  return Number(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Graph reasoning bundle verification failed: ${message}`);
    process.exitCode = 1;
  });
}
