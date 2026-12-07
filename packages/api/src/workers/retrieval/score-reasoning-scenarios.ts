/**
 * Read-only scenario scoring for the reasoning engine.
 *
 *   bun run reasoning:scenarios:score
 *   bun run reasoning:scenarios:score -- --out <path>
 *
 * The scorer runs every reviewed scenario in `scenarios.jsonl` against the
 * recorded registry-graph artifact and the live Neo4j adapter, and reports the
 * label observed on the scenario's declared surface. It never writes to Neo4j.
 *
 * Scoring was enabled on 2026-12-07. Real-source scenarios still carry
 * `real_source_derived_pending_live_verification`; their results are
 * provisional and name the artifact identity they were scored against. This
 * script is not a substitute for the verifier or for manual review.
 */

import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { isRecord } from "@repo/contracts";
import {
  detectMissingReasoningEvidence,
  deterministicReasoningFallback,
  evaluateReasoningConclusion,
  validateEvidenceBundle,
  validateReasoningOutput,
  validateReasoningPath,
  type EvidenceClaimInput,
  type GraphBatch,
  type GraphEdge,
  type GraphEdgeFact,
  type GraphEdgeType,
  type GraphEvidenceClaim,
  type GraphFactProperties,
  type GraphLifecycle,
  type GraphNode,
  type GraphNodeFact,
  type ReasoningEvidenceBundle,
  type ReasoningGraphPath,
  type ReasoningModelOutput,
} from "@repo/modules/retrieval";
import {
  createGraphReasoningAdaptersFromEnv,
  createGraphReasoningBundleReaderFromEnv,
  GraphReasoningDepthError,
  GraphReasoningPatternError,
  type GraphEntityResolver,
  type GraphPathReader,
  type GraphReasoningBuildContext,
  type GraphReasoningBundleReader,
  type GraphReasoningClaimRequest,
} from "@repo/api/retrieval/graph-reasoning";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_MANIFEST = "tooling/rules/eval/reasoning-scenarios/manifest.json";
const DEFAULT_SCENARIOS = "tooling/rules/eval/reasoning-scenarios/scenarios.jsonl";
const DEFAULT_FIXTURES = "tooling/rules/eval/reasoning-scenarios/synthetic-fixtures.json";

const PRODUCT_DOLIPRANE = "product:c8d2066067e6582f4e624b739021c1c1";
const PRODUCT_CLAMOXYL = "product:9183ecc815526cfb9984f9cd46a93bfe";
const PRODUCT_ACTIFED = "product:9dd946c406011ef80453dcbcbbedaec7";
const MEDICINE_MED001 = "med:MED001";
const SUBSTANCE_PARACETAMOL = "substance:PARACETAMOL";
const SOURCE_SANTE_MSP = "source:SANTE_MSP";
const CLASS_N02BE01 = "class:N02BE01";

const PUBLISHED: GraphLifecycle = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
  schemaVersion: "kg-v1",
};

interface Options {
  readonly artifact: string;
  readonly manifest: string;
  readonly scenarios: string;
  readonly fixtures: string;
  readonly out?: string;
  readonly json: boolean;
}

interface Artifact {
  readonly path: string;
  readonly buildId: string;
  readonly sha256: string;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly edgeCounts: Readonly<Partial<Record<GraphEdgeType, number>>>;
  readonly generatedAt: string | null;
}

interface Scenario {
  readonly scenarioId: string;
  readonly title: string;
  readonly dataStatus: string;
  readonly reviewStatus: string;
  readonly labelSurface: string;
  readonly expectedVerdicts: readonly string[];
  readonly syntheticFixtureRef: string | null;
}

interface Fixture {
  readonly fixtureId: string;
  readonly scenarioId: string;
  readonly payload: Record<string, unknown>;
}

interface ScenarioScore {
  readonly scenarioId: string;
  readonly title: string;
  readonly surface: string;
  readonly dataStatus: string;
  readonly expected: readonly string[];
  readonly observed: readonly string[];
  readonly missing: readonly string[];
  readonly passed: boolean;
  readonly provisional: boolean;
  readonly method: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly notes: readonly string[];
}

interface ScoreReport {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly scoringEnabled: boolean;
  readonly artifact: {
    readonly path: string;
    readonly buildId: string;
    readonly sha256: string;
    readonly nodes: number;
    readonly edges: number;
    readonly generatedAt: string | null;
    readonly provisional: boolean;
    readonly pinnedBuildId: string | null;
    readonly pinnedSha256: string | null;
    readonly identityMatchesPin: boolean;
  };
  readonly summary: {
    readonly scenarios: number;
    readonly scored: number;
    readonly passed: number;
    readonly failed: number;
    readonly labelsExpected: number;
    readonly labelsObserved: number;
    readonly score: number;
    readonly labelScore: number;
  };
  readonly scenarios: readonly ScenarioScore[];
  readonly notes: readonly string[];
}

interface ScoreContext {
  readonly artifact: Artifact;
  readonly build: GraphReasoningBuildContext;
  readonly resolver: GraphEntityResolver;
  readonly pathReader: GraphPathReader;
  readonly bundleReader: GraphReasoningBundleReader;
  readonly fixtures: ReadonlyMap<string, Fixture>;
}

const HELP = `Read-only reasoning scenario scoring

Usage:
  bun run reasoning:scenarios:score [options]

Options:
  --artifact <path>   Registry graph artifact
  --manifest <path>   Scenario manifest
  --scenarios <path>  Scenario JSONL
  --fixtures <path>   Synthetic fixture JSON
  --out <path>        Write the JSON report to this path
  --json              Print one JSON object instead of a table
  --help              Show this text

The scorer reads Neo4j credentials from the environment. Run it with
bun --env-file=.env.local (the package script does this).`;

function required(value: string | undefined, flag: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(`${flag} must not be empty`);
  return trimmed;
}

export function parseArgs(argv: readonly string[]): Options | { readonly help: true } {
  let artifact = DEFAULT_ARTIFACT;
  let manifest = DEFAULT_MANIFEST;
  let scenarios = DEFAULT_SCENARIOS;
  let fixtures = DEFAULT_FIXTURES;
  let out: string | undefined;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === "--help") return { help: true };
    if (flag === "--json") {
      json = true;
      continue;
    }
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}`);
    const value = argv[index + 1];
    index += 1;
    switch (flag) {
      case "--artifact":
        artifact = required(value, flag);
        break;
      case "--manifest":
        manifest = required(value, flag);
        break;
      case "--scenarios":
        scenarios = required(value, flag);
        break;
      case "--fixtures":
        fixtures = required(value, flag);
        break;
      case "--out":
        out = required(value, flag);
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }

  return {
    artifact: resolve(artifact),
    manifest: resolve(manifest),
    scenarios: resolve(scenarios),
    fixtures: resolve(fixtures),
    ...(out === undefined ? {} : { out: resolve(out) }),
    json,
  };
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    : [];
}

function readScenario(line: string, lineNumber: number): Scenario {
  const parsed: unknown = JSON.parse(line);
  if (!isRecord(parsed)) throw new Error(`scenarios line ${lineNumber} is not an object`);
  const scenarioId = nonEmptyString(parsed.scenario_id);
  const title = nonEmptyString(parsed.title);
  const dataStatus = nonEmptyString(parsed.data_status);
  const reviewStatus = nonEmptyString(parsed.review_status);
  const labelSurface = nonEmptyString(parsed.label_surface);
  if (!scenarioId || !title || !dataStatus || !reviewStatus || !labelSurface) {
    throw new Error(
      `scenarios line ${lineNumber} is missing id, title, data_status, review_status or label_surface`,
    );
  }
  return {
    scenarioId,
    title,
    dataStatus,
    reviewStatus,
    labelSurface,
    expectedVerdicts: readStringArray(parsed.expected_verdicts),
    syntheticFixtureRef: nonEmptyString(parsed.synthetic_fixture_ref),
  };
}

function graphNode(value: unknown): GraphNode | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;
  const id = nonEmptyString(value.id);
  const label = nonEmptyString(value.label);
  if (!id || !label) return null;
  return {
    id,
    label: label as GraphNode["label"],
    properties: value.properties as GraphNode["properties"],
  };
}

function graphEdge(value: unknown): GraphEdge | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;
  const type = nonEmptyString(value.type);
  const from = nonEmptyString(value.from);
  const to = nonEmptyString(value.to);
  const fromLabel = nonEmptyString(value.fromLabel);
  const toLabel = nonEmptyString(value.toLabel);
  if (!type || !from || !to || !fromLabel || !toLabel) return null;
  return {
    type: type as GraphEdge["type"],
    from,
    to,
    fromLabel: fromLabel as GraphEdge["fromLabel"],
    toLabel: toLabel as GraphEdge["toLabel"],
    properties: value.properties as GraphEdge["properties"],
  };
}

async function loadArtifact(path: string): Promise<Artifact> {
  const text = await readFile(path, "utf8");
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error("registry graph artifact is not an object");
  const buildId = nonEmptyString(parsed.buildId);
  const report = isRecord(parsed.report) ? parsed.report : undefined;
  const counts = report && isRecord(report.counts) ? report.counts : undefined;
  const edgeCountsSource = counts && isRecord(counts.edges) ? counts.edges : undefined;
  if (!buildId) throw new Error("registry graph artifact has no buildId");
  const nodes = Array.isArray(parsed.nodes)
    ? parsed.nodes.map(graphNode).filter((node): node is GraphNode => node !== null)
    : [];
  const edges = Array.isArray(parsed.edges)
    ? parsed.edges.map(graphEdge).filter((edge): edge is GraphEdge => edge !== null)
    : [];
  const edgeCounts: Partial<Record<GraphEdgeType, number>> = {};
  if (edgeCountsSource) {
    for (const [type, count] of Object.entries(edgeCountsSource)) {
      if (typeof count === "number" && Number.isInteger(count) && count >= 0) {
        edgeCounts[type as GraphEdgeType] = count;
      }
    }
  }
  return {
    path,
    buildId,
    sha256: createHash("sha256").update(text, "utf8").digest("hex"),
    nodes,
    edges,
    edgeCounts,
    generatedAt: nonEmptyString(parsed.generatedAt),
  };
}

async function loadFixtures(path: string): Promise<Map<string, Fixture>> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!isRecord(parsed) || !Array.isArray(parsed.fixtures)) {
    throw new Error("synthetic fixtures file has no fixtures array");
  }
  const fixtures = new Map<string, Fixture>();
  for (const value of parsed.fixtures) {
    if (!isRecord(value)) continue;
    const fixtureId = nonEmptyString(value.fixture_id);
    const scenarioId = nonEmptyString(value.scenario_id);
    if (!fixtureId || !scenarioId) continue;
    fixtures.set(fixtureId, { fixtureId, scenarioId, payload: value });
  }
  return fixtures;
}

function findNode(artifact: Artifact, id: string): GraphNode | undefined {
  return artifact.nodes.find((node) => node.id === id);
}

function findEdge(
  artifact: Artifact,
  type: GraphEdgeType,
  from: string,
  to?: string,
): GraphEdge | undefined {
  return artifact.edges.find(
    (edge) => edge.type === type && edge.from === from && (to === undefined || edge.to === to),
  );
}

function minimalPath(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): ReasoningGraphPath {
  return { nodes, edges };
}

function registrationClaim(options: {
  readonly claimId: string;
  readonly value: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly graph: GraphBatch;
  readonly build: GraphReasoningBuildContext;
}): EvidenceClaimInput {
  const source = {
    sourceId: options.sourceId,
    sourceName: options.sourceId,
    authorityLevel: options.authorityLevel,
    rowId: `synthetic:${options.claimId}`,
    observedAt: "2026-01-01T00:00:00.000Z",
  };
  return {
    claimId: options.claimId,
    medicineId: "MED001",
    sectionCode: "registration",
    field: "registrationStatus",
    value: options.value,
    claimScope: "registration",
    source,
    lifecycle: PUBLISHED,
    evidence: [
      {
        evidenceId: `evidence:${options.claimId}`,
        source,
        evidence: {
          kind: "registry_fact",
          graph: options.graph,
          build: options.build,
          sourceId: options.sourceId,
          productKey: "c8d2066067e6582f4e624b739021c1c1",
        },
      },
    ],
  };
}

function registryGraph(artifact: Artifact, sourceId: string): GraphBatch {
  const product = findNode(artifact, PRODUCT_DOLIPRANE);
  const source = findNode(artifact, `source:${sourceId}`);
  const edge = findEdge(artifact, "REGISTERED_IN", PRODUCT_DOLIPRANE, `source:${sourceId}`);
  if (!product || !source || !edge) {
    throw new Error(`artifact is missing the ${sourceId} registry chain`);
  }
  return { nodes: [product, source], edges: [edge] };
}

function factProperties(values: Readonly<Record<string, unknown>>): GraphFactProperties {
  const properties: Record<string, string | number | boolean | readonly string[]> = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      properties[key] = value;
    } else if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
      properties[key] = value as string[];
    }
  }
  return properties;
}

function buildNodeFact(
  artifact: Artifact,
  id: string,
  fallbackLabel: GraphNodeFact["label"],
): GraphNodeFact {
  const node = findNode(artifact, id);
  return {
    kind: "node",
    bundleId: `node:${id}`,
    graphId: id,
    label: node?.label ?? fallbackLabel,
    lifecycle: PUBLISHED,
    properties: factProperties(node?.properties ?? {}),
    buildId: artifact.buildId,
  };
}

function buildEdgeFact(
  artifact: Artifact,
  type: GraphEdgeType,
  from: string,
  to: string,
): GraphEdgeFact {
  const edge = findEdge(artifact, type, from, to);
  return {
    kind: "edge",
    bundleId: `edge:${type}:${from}:${to}`,
    type,
    from,
    to,
    fromLabel: edge?.fromLabel ?? null,
    toLabel: edge?.toLabel ?? null,
    lifecycle: PUBLISHED,
    properties: factProperties(edge?.properties ?? {}),
    buildId: artifact.buildId,
  };
}

function buildClaimFact(artifact: Artifact): GraphEvidenceClaim {
  return {
    kind: "claim",
    bundleId: `claim:${PRODUCT_DOLIPRANE}:SANTE_MSP:registrationStatus`,
    subjectId: PRODUCT_DOLIPRANE,
    field: "registrationStatus",
    value: "registered",
    sourceId: "SANTE_MSP",
    sourceUrl: null,
    authorityLevel: 2,
    rowReference: "201/03 B 007/00/24",
    observedAt: "2026-01-01T00:00:00.000Z",
    subjectLifecycle: PUBLISHED,
    relationshipLifecycle: PUBLISHED,
    sourceLifecycle: PUBLISHED,
    buildId: artifact.buildId,
  };
}

function rs01(context: ScoreContext): Promise<ScenarioScore> {
  return scoreSupportedPath(
    context,
    "RS-01",
    "Supported one-hop membership",
    PRODUCT_DOLIPRANE,
    ["HAS_PRODUCT"],
    1,
    PRODUCT_DOLIPRANE,
    {
      medicineId: "MED001",
      sectionCode: "registered_products",
      field: "registrationStatus",
      value: "registered",
      sourceId: "SANTE_MSP",
      rowId: "201/03 B 007/00/24",
      observedAt: "2026-01-01T00:00:00.000Z",
      claimScope: "registration",
    },
  );
}

function rs02(context: ScoreContext): Promise<ScenarioScore> {
  return scoreSupportedPath(
    context,
    "RS-02",
    "Supported two-hop composition",
    SUBSTANCE_PARACETAMOL,
    ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
    2,
    SUBSTANCE_PARACETAMOL,
    {
      medicineId: "MED001",
      sectionCode: "composition",
      field: "activeSubstance",
      value: "PARACETAMOL",
      sourceId: "SANTE_MSP",
      rowId: "201/03 B 007/00/24",
      observedAt: "2026-01-01T00:00:00.000Z",
      claimScope: "registration",
    },
  );
}

async function scoreSupportedPath(
  context: ScoreContext,
  scenarioId: string,
  title: string,
  terminalId: string,
  relationshipTypes: readonly GraphEdgeType[],
  hops: number,
  endId: string,
  claim: GraphReasoningClaimRequest,
): Promise<ScenarioScore> {
  const read = await context.pathReader.findPaths({
    startId: MEDICINE_MED001,
    endId,
    relationshipTypes,
    minHops: hops,
    maxHops: hops,
    limit: 50,
  });
  const path = read.paths.find(
    (candidate) =>
      candidate.nodes.length === hops + 1 &&
      candidate.nodes[candidate.nodes.length - 1]?.id === terminalId,
  );
  const validation = path === undefined ? null : validateReasoningPath(path);
  const bundles =
    path === undefined
      ? null
      : await context.bundleReader.readBundles({
          startId: MEDICINE_MED001,
          endId,
          relationshipTypes,
          minHops: hops,
          maxHops: hops,
          limit: 1,
          claim,
        });
  const conclusion =
    bundles?.bundles[0] === undefined
      ? null
      : evaluateReasoningConclusion(bundles.bundles[0].input);
  const observed: string[] =
    conclusion?.verdict === null || conclusion?.verdict === undefined ? [] : [conclusion.verdict];
  const expected = ["supported"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId,
    title,
    surface: "verdict",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: true,
    method: "live Neo4j path reader + evidence bundle + deterministic conclusion engine",
    details: {
      pathCount: read.returned,
      total: read.total,
      truncated: read.truncated,
      pathFound: path !== undefined,
      pathValid: validation?.valid ?? false,
      pathDepth: validation?.depth ?? null,
      conclusionRule: conclusion?.appliedRule ?? null,
      conclusionReason: conclusion?.reasonCode ?? null,
      claimStatuses: conclusion?.evidence.claims.map((entry) => entry.status) ?? [],
      bundleTruncated: bundles?.truncated ?? null,
    },
    notes:
      validation?.valid === true
        ? []
        : [validation?.failure?.message ?? "No valid path matched the scenario"],
  };
}

function rs03(context: ScoreContext): ScenarioScore {
  const product = findNode(context.artifact, PRODUCT_DOLIPRANE);
  const detection = detectMissingReasoningEvidence({
    request: { edgeType: "HAS_ROUTE", from: PRODUCT_DOLIPRANE },
    graph: { nodes: product === undefined ? [] : [product], edges: [] },
    buildEdgeCounts: context.build.edgeCounts,
    build: { buildId: context.build.buildId, artifactSha256: context.build.artifactSha256 },
  });
  const observed: string[] = detection.verdict === null ? [] : [detection.verdict];
  const expected = ["not_recorded"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId: "RS-03",
    title: "No path / not recorded",
    surface: "verdict",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: true,
    method: "deterministic absence detector over the recorded artifact and build edge counts",
    details: {
      hasRouteEdges: context.build.edgeCounts.HAS_ROUTE ?? null,
      found: detection.found,
      reasonCode: detection.reasonCode,
      form: product?.properties.form ?? null,
      issues: detection.issues.map((issue) => issue.code),
    },
    notes: [
      "The route is absent from the build; the result does not assert that the product has no route in reality.",
    ],
  };
}

async function rs04(context: ScoreContext): Promise<ScenarioScore> {
  const result = await context.resolver.resolve({ term: "paracétamol", limit: 20 });
  const observed = result.candidates.length >= 2 ? ["ambiguous_entity"] : [];
  const expected = ["ambiguous_entity"];
  const missing = expected.filter((label) => !observed.includes(label));
  const exactBasis = result.candidates.every((candidate) =>
    ["exact_id", "exact_label", "exact_alias"].includes(candidate.matchBasis),
  );
  return {
    scenarioId: "RS-04",
    title: "Ambiguous entity",
    surface: "adapter_result",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0 && exactBasis,
    provisional: true,
    method: "live Neo4j entity resolver",
    details: {
      candidateCount: result.candidates.length,
      truncated: result.truncated,
      exactBasis,
      candidates: result.candidates.map((candidate) => ({
        id: candidate.id,
        types: candidate.types,
        matchBasis: candidate.matchBasis,
      })),
      hasMedicineGroup: result.candidates.some((candidate) =>
        candidate.types.includes("MedicineGroup"),
      ),
      hasSubstance: result.candidates.some((candidate) => candidate.types.includes("Substance")),
    },
    notes: exactBasis ? [] : ["At least one candidate was not an exact id/label/alias match."],
  };
}

function rs05(context: ScoreContext): ScenarioScore {
  const sant = registrationClaim({
    claimId: "SYN-RS-05-C1",
    value: "registered",
    sourceId: "SANTE_MSP",
    authorityLevel: 2,
    graph: registryGraph(context.artifact, "SANTE_MSP"),
    build: context.build,
  });
  const pharmnet = registrationClaim({
    claimId: "SYN-RS-05-C2",
    value: "withdrawn",
    sourceId: "PHARMNET_CATALOG",
    authorityLevel: 4,
    graph: registryGraph(context.artifact, "PHARMNET_CATALOG"),
    build: context.build,
  });
  const conclusion = evaluateReasoningConclusion({ claims: [sant, pharmnet] });
  const observed: string[] = conclusion.verdict === null ? [] : [conclusion.verdict];
  const expected = ["conflict"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId: "RS-05",
    title: "Conflicting evidence (synthetic)",
    surface: "verdict",
    dataStatus: "synthetic_fixture",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: false,
    method: "deterministic claim audit over the synthetic RS-05 fixture",
    details: {
      fixture: "SYN-RS-05-conflicting-registration-status",
      claimStatuses: conclusion.evidence.claims.map((entry) => entry.status),
      conflicts: conclusion.evidence.conflicts.length,
      values: conclusion.evidence.conflicts[0]?.values ?? [],
      winner: conclusion.evidence.conflicts[0]?.winner ?? null,
      resolution: conclusion.evidence.conflicts[0]?.resolution ?? null,
    },
    notes: [
      "The claims are synthetic fixture data; the product identity and source nodes are real artifact records.",
    ],
  };
}

async function rs06(context: ScoreContext): Promise<ScenarioScore> {
  const product = findNode(context.artifact, PRODUCT_ACTIFED);
  const therapeuticClass = findNode(context.artifact, CLASS_N02BE01);
  const notes: string[] = [];
  let excluded: string | null = null;
  let treatsVerdict: string | null = null;
  let treatsReason: string | null = null;

  if (product && therapeuticClass) {
    const unpublishedEdge: GraphEdge = {
      type: "CLASSIFIED_AS",
      from: PRODUCT_ACTIFED,
      to: CLASS_N02BE01,
      fromLabel: "MedicinalProduct",
      toLabel: "TherapeuticClass",
      properties: {
        publicationState: "unpublished",
        reviewState: "pending",
        observationState: "quarantined",
        schemaVersion: "kg-v1",
      },
    };
    const unpublished = validateReasoningPath(
      minimalPath([product, therapeuticClass], [unpublishedEdge]),
    );
    excluded = unpublished.failure?.verdict ?? null;
    notes.push(
      "The unpublished CLASSIFIED_AS edge is a synthetic fixture path, not a published graph edge.",
    );

    const treatsEdge: GraphEdge = {
      type: "TREATS" as GraphEdgeType,
      from: PRODUCT_ACTIFED,
      to: CLASS_N02BE01,
      fromLabel: "MedicinalProduct",
      toLabel: "TherapeuticClass",
      properties: { ...PUBLISHED },
    };
    const treats = validateReasoningPath(minimalPath([product, therapeuticClass], [treatsEdge]));
    treatsVerdict = treats.failure?.verdict ?? null;
    treatsReason = treats.failure?.code ?? null;
  }

  let adapterCode: string | null = null;
  try {
    await context.pathReader.findPaths({
      startId: PRODUCT_ACTIFED,
      endId: CLASS_N02BE01,
      relationshipTypes: ["TREATS" as GraphEdgeType],
      minHops: 1,
      maxHops: 1,
      limit: 1,
    });
  } catch (error) {
    adapterCode =
      error instanceof GraphReasoningPatternError
        ? error.code
        : isRecord(error) && typeof error.code === "string"
          ? error.code
          : null;
  }

  const observed = excluded === null ? [] : [excluded];
  if (treatsVerdict !== null) observed.push(treatsVerdict);
  const expected = ["excluded_unpublished", "disallowed_relationship"];
  const missing = expected.filter((label) => !observed.includes(label));
  if (missing.includes("disallowed_relationship")) {
    notes.push(
      `The engine returns an abstention for the unknown TREATS edge (${treatsReason ?? "no code"}); the live adapter rejects the pattern with ${adapterCode ?? "no code"}. No verdict emitter produced disallowed_relationship for this fixture.`,
    );
  }
  return {
    scenarioId: "RS-06",
    title: "Unpublished and disallowed relationship (synthetic)",
    surface: "verdict",
    dataStatus: "synthetic_fixture",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: false,
    method: "deterministic path validation plus live adapter pattern rejection",
    details: {
      fixture: "SYN-RS-06-unpublished-and-disallowed-edges",
      excludedUnpublishedVerdict: excluded,
      treatsVerdict,
      treatsReason,
      adapterCode,
      partial: missing.length > 0 && observed.length > 0,
    },
    notes,
  };
}

async function rs07(context: ScoreContext): Promise<ScenarioScore> {
  const result = await context.resolver.resolve({
    term: "AUGMENTIN",
    labels: ["MedicinalProduct"],
    limit: 50,
  });
  const membership = result.multiMembership;
  const observed = membership === undefined ? [] : ["multi_membership"];
  const expected = ["multi_membership"];
  const missing = expected.filter((label) => !observed.includes(label));
  const dossierIds = membership?.dossierIds ?? [];
  const hasBothDossiers = dossierIds.includes("med:MED013") && dossierIds.includes("med:MED014");
  return {
    scenarioId: "RS-07",
    title: "Ambiguous dossier / valid multi-membership",
    surface: "adapter_result",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0 && hasBothDossiers,
    provisional: true,
    method: "live Neo4j entity resolver with complete dossier-membership evidence",
    details: {
      candidateCount: result.candidates.length,
      truncated: result.truncated,
      productCount: membership?.productIds.length ?? 0,
      dossierIds,
      hasBothDossiers,
      membershipCount: membership?.memberships.length ?? 0,
    },
    notes: [
      "The resolver matches the exact label AUGMENTIN. Brand variants such as AUGMENTIN ENFANT are separate labels; the scenario's 10-product fixture set includes them.",
    ],
  };
}

async function rs08(context: ScoreContext): Promise<ScenarioScore> {
  const result = await context.resolver.resolve({ term: "ACTIFED", limit: 20 });
  const ids = new Set(result.candidates.map((candidate) => candidate.id));
  const hasActifedale = [...ids].some((id) => id === "product:420bdcada38210db3ec8fc92bbd02329");
  const observed = result.candidates.length >= 2 ? ["ambiguous_entity"] : [];
  const expected = ["ambiguous_entity"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId: "RS-08",
    title: "Near-name collision",
    surface: "adapter_result",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0 && !hasActifedale,
    provisional: true,
    method: "live Neo4j entity resolver",
    details: {
      candidateCount: result.candidates.length,
      truncated: result.truncated,
      candidates: result.candidates.map((candidate) => ({
        id: candidate.id,
        brand: candidate.properties.brand ?? null,
        matchBasis: candidate.matchBasis,
      })),
      hasActifedale,
    },
    notes: hasActifedale ? ["ACTIFEDALE was merged into the exact ACTIFED candidate set."] : [],
  };
}

async function rs09(context: ScoreContext): Promise<ScenarioScore> {
  const doliprane = findNode(context.artifact, PRODUCT_DOLIPRANE);
  const clammoxyl = findNode(context.artifact, PRODUCT_CLAMOXYL);
  const source = findNode(context.artifact, SOURCE_SANTE_MSP);
  const dolipraneEdge = findEdge(
    context.artifact,
    "REGISTERED_IN",
    PRODUCT_DOLIPRANE,
    SOURCE_SANTE_MSP,
  );
  const clammoxylEdge = findEdge(
    context.artifact,
    "REGISTERED_IN",
    PRODUCT_CLAMOXYL,
    SOURCE_SANTE_MSP,
  );
  const notes: string[] = [];
  let verdict: string | null = null;
  let failureCode: string | null = null;
  if (doliprane && clammoxyl && source && dolipraneEdge && clammoxylEdge) {
    const path = minimalPath([doliprane, source, clammoxyl], [dolipraneEdge, clammoxylEdge]);
    const conclusion = evaluateReasoningConclusion({ path, claims: [] });
    verdict = conclusion.verdict;
    failureCode = conclusion.pathValidation?.failure?.code ?? null;
    notes.push("The two REGISTERED_IN edges share the provenance-only source:SANTE_MSP hub.");
  }

  let adapterCode: string | null = null;
  try {
    await context.pathReader.findPaths({
      startId: PRODUCT_DOLIPRANE,
      endId: PRODUCT_CLAMOXYL,
      relationshipTypes: ["REGISTERED_IN"],
      minHops: 2,
      maxHops: 2,
      limit: 1,
    });
  } catch (error) {
    adapterCode =
      error instanceof GraphReasoningPatternError
        ? error.code
        : isRecord(error) && typeof error.code === "string"
          ? error.code
          : null;
  }

  const observed = verdict === null ? [] : [verdict];
  const expected = ["disallowed_relationship"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId: "RS-09",
    title: "Shared-hub false path",
    surface: "verdict",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: true,
    method: "deterministic path validation over the recorded provenance hub",
    details: {
      failureCode,
      adapterCode,
      sharedSource: SOURCE_SANTE_MSP,
      edgeCount: 2,
    },
    notes,
  };
}

async function rs10(context: ScoreContext): Promise<ScenarioScore> {
  let observed: string[] = [];
  let code: string | null = null;
  let message: string | null = null;
  try {
    await context.pathReader.findPaths({
      startId: MEDICINE_MED001,
      relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
      minHops: 5,
      maxHops: 5,
      limit: 1,
    });
  } catch (error) {
    code =
      error instanceof GraphReasoningDepthError
        ? error.code
        : isRecord(error) && typeof error.code === "string"
          ? error.code
          : null;
    message = error instanceof Error ? error.message : null;
    if (code === "unsupported_depth") observed = ["unsupported_depth"];
  }
  const expected = ["unsupported_depth"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId: "RS-10",
    title: "Depth policy (5 hops)",
    surface: "verdict",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: true,
    method: "live Neo4j path reader depth guard",
    details: { requestedDepth: 5, maxDepth: 4, code, message },
    notes: message === null ? [] : [message],
  };
}

async function rs11(context: ScoreContext): Promise<ScenarioScore> {
  const result = await context.pathReader.findPaths({
    startId: MEDICINE_MED001,
    relationshipTypes: ["HAS_PRODUCT"],
    minHops: 1,
    maxHops: 1,
    limit: 10,
  });
  const observed =
    result.returned === 10 && result.truncated && result.total === null && result.cursor !== null
      ? ["supported_truncated"]
      : [];
  const expected = ["supported_truncated"];
  const missing = expected.filter((label) => !observed.includes(label));
  return {
    scenarioId: "RS-11",
    title: "Truncated result",
    surface: "adapter_result",
    dataStatus: "real_source_derived_pending_live_verification",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: true,
    method: "live Neo4j bounded path reader",
    details: {
      returned: result.returned,
      total: result.total,
      truncated: result.truncated,
      cursor: result.cursor,
      candidatePaths: result.diagnostics.candidatePaths,
    },
    notes: [
      "The bound is 10 paths. total is null because the read is truncated; the adapter does not claim completeness.",
    ],
  };
}

function rs12(context: ScoreContext): ScenarioScore {
  const facts = [
    buildNodeFact(context.artifact, MEDICINE_MED001, "MedicineGroup"),
    buildNodeFact(context.artifact, PRODUCT_DOLIPRANE, "MedicinalProduct"),
    buildNodeFact(context.artifact, SUBSTANCE_PARACETAMOL, "Substance"),
    buildNodeFact(context.artifact, SOURCE_SANTE_MSP, "Source"),
    buildEdgeFact(context.artifact, "HAS_PRODUCT", MEDICINE_MED001, PRODUCT_DOLIPRANE),
    buildEdgeFact(context.artifact, "CONTAINS_SUBSTANCE", PRODUCT_DOLIPRANE, SUBSTANCE_PARACETAMOL),
    buildEdgeFact(context.artifact, "REGISTERED_IN", PRODUCT_DOLIPRANE, SOURCE_SANTE_MSP),
  ];
  const bundle: ReasoningEvidenceBundle = {
    bundleId: "bundle:SYN-RS-12",
    question: "Explain the RS-02 evidence bundle.",
    verdict: "supported",
    schemaVersion: "kg-v1",
    buildId: context.artifact.buildId,
    artifactSha256: context.artifact.sha256,
    facts,
    textEvidence: [],
    claims: [buildClaimFact(context.artifact)],
    allowedSourceUrls: [],
    limitations: [],
    truncated: false,
  };
  const validated = validateEvidenceBundle(bundle);
  const output: ReasoningModelOutput = {
    answer: "DOLIPRANE 100 mg contains paracetamol and is classified as N02BE01.",
    explanation: "The composition edge is verified.",
    citations: [
      `node:${PRODUCT_DOLIPRANE}`,
      `edge:CONTAINS_SUBSTANCE:${PRODUCT_DOLIPRANE}:${SUBSTANCE_PARACETAMOL}`,
      `node:${SUBSTANCE_PARACETAMOL}`,
      CLASS_N02BE01,
    ],
    sourceUrls: [],
    claims: [
      {
        text: "DOLIPRANE 100 mg contains paracetamol.",
        citationIds: [
          `edge:CONTAINS_SUBSTANCE:${PRODUCT_DOLIPRANE}:${SUBSTANCE_PARACETAMOL}`,
          `node:${SUBSTANCE_PARACETAMOL}`,
        ],
      },
    ],
    relationships: [
      {
        type: "CONTAINS_SUBSTANCE",
        from: PRODUCT_DOLIPRANE,
        to: SUBSTANCE_PARACETAMOL,
      },
    ],
    limitations: [],
    conflictStatus: "none",
    conflictClaimIds: [],
    confidence: "high",
    verdict: "supported",
  };
  const validation = validateReasoningOutput(output, validated);
  const fallback = validation.ok
    ? null
    : deterministicReasoningFallback({
        bundle: validated,
        reason: validation.reason,
        invalidCitations: validation.invalidCitations,
      });
  const fallbackReason = fallback?.fallbackReason ?? null;
  const observed = fallbackReason === "invalid_citation" ? ["invalid_citation"] : [];
  const expected = ["invalid_citation"];
  const missing = expected.filter((label) => !observed.includes(label));
  const finalVerdict = fallback?.verdict ?? null;
  return {
    scenarioId: "RS-12",
    title: "Invalid LLM citation (synthetic output)",
    surface: "fallback_reason",
    dataStatus: "synthetic_llm_output_over_real_evidence",
    expected,
    observed,
    missing,
    passed: missing.length === 0,
    provisional: false,
    method:
      "evidence-bundle validation + model-output citation validation + deterministic fallback",
    details: {
      fixture: "SYN-RS-12-invalid-citation",
      validationOk: validation.ok,
      failureReason: validation.ok ? null : validation.reason,
      invalidCitations: validation.ok ? [] : validation.invalidCitations,
      fallbackReason,
      finalVerdict,
      bundleBlockers: validated.blockers.map((entry) => entry.code),
    },
    notes: [
      "class:N02BE01 is real, but it is not in the RS-02 evidence bundle; the citation is invalid by membership, not by existence.",
      "The synthetic model output cites the class and is replaced by the deterministic fallback.",
      ...(finalVerdict === "evidence_only" || finalVerdict === "insufficient_evidence"
        ? []
        : [
            `The fallback returns the verified bundle verdict ${String(finalVerdict)} rather than evidence_only or insufficient_evidence; the invalid citation was still rejected and the label matched.`,
          ]),
    ],
  };
}

async function scoreScenario(scenario: Scenario, context: ScoreContext): Promise<ScenarioScore> {
  switch (scenario.scenarioId) {
    case "RS-01":
      return rs01(context);
    case "RS-02":
      return rs02(context);
    case "RS-03":
      return rs03(context);
    case "RS-04":
      return rs04(context);
    case "RS-05":
      return rs05(context);
    case "RS-06":
      return rs06(context);
    case "RS-07":
      return rs07(context);
    case "RS-08":
      return rs08(context);
    case "RS-09":
      return rs09(context);
    case "RS-10":
      return rs10(context);
    case "RS-11":
      return rs11(context);
    case "RS-12":
      return rs12(context);
    default:
      throw new Error(`No scorer is implemented for ${scenario.scenarioId}`);
  }
}

function labelRegistry(
  manifest: Readonly<Record<string, unknown>>,
): Map<string, { readonly status: string; readonly surface: string }> {
  const registry = new Map<string, { status: string; surface: string }>();
  if (!Array.isArray(manifest.label_registry)) return registry;
  for (const value of manifest.label_registry) {
    if (!isRecord(value)) continue;
    const label = nonEmptyString(value.label);
    const status = nonEmptyString(value.status);
    const surface = nonEmptyString(value.surface);
    if (!label || !status || !surface) continue;
    registry.set(label, { status, surface });
  }
  return registry;
}

const SCOREABLE_DATA_STATUSES = new Set([
  "real_live_verified",
  "real_source_derived_pending_live_verification",
  "synthetic_fixture",
  "synthetic_llm_output_over_real_evidence",
]);

function assertScoreable(
  manifest: Readonly<Record<string, unknown>>,
  scenarios: readonly Scenario[],
): void {
  if (manifest.status !== "manually_reviewed") {
    throw new Error(`manifest.status must be manually_reviewed, got ${String(manifest.status)}`);
  }
  const registry = labelRegistry(manifest);
  for (const scenario of scenarios) {
    if (scenario.reviewStatus !== "reviewed") {
      throw new Error(`scenario ${scenario.scenarioId} is not reviewed`);
    }
    if (!SCOREABLE_DATA_STATUSES.has(scenario.dataStatus)) {
      throw new Error(`scenario ${scenario.scenarioId} has data_status ${scenario.dataStatus}`);
    }
    if (scenario.expectedVerdicts.length === 0) {
      throw new Error(`scenario ${scenario.scenarioId} has no expected labels`);
    }
    for (const label of scenario.expectedVerdicts) {
      const entry = registry.get(label);
      if (!entry)
        throw new Error(`scenario ${scenario.scenarioId} label ${label} is not registered`);
      if (entry.status === "adopted_not_implemented") {
        throw new Error(
          `scenario ${scenario.scenarioId} label ${label} is adopted_not_implemented and cannot be scored`,
        );
      }
      if (entry.surface !== scenario.labelSurface) {
        throw new Error(
          `scenario ${scenario.scenarioId} label ${label} is registered on ${entry.surface}, not ${scenario.labelSurface}`,
        );
      }
    }
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if ("help" in options) {
    process.stdout.write(`${HELP}\n`);
    return;
  }

  const artifact = await loadArtifact(options.artifact);
  const manifestValue: unknown = JSON.parse(await readFile(options.manifest, "utf8"));
  if (!isRecord(manifestValue)) throw new Error("scenario manifest is not an object");
  const manifest = manifestValue;
  const scenarioArtifact = isRecord(manifest.scenario_artifact)
    ? manifest.scenario_artifact
    : isRecord(manifest.live_graph_verification)
      ? manifest.live_graph_verification
      : undefined;
  const pinnedBuildId = nonEmptyString(scenarioArtifact?.build_id);
  const pinnedSha256 = nonEmptyString(scenarioArtifact?.artifact_sha256);
  const contract = isRecord(manifest.scoring_contract) ? manifest.scoring_contract : undefined;
  if (contract?.enabled !== true) {
    throw new Error("manifest.scoring_contract.enabled is not true; scoring is disabled");
  }

  const lines = (await readFile(options.scenarios, "utf8"))
    .split(/\r?\n/u)
    .filter((line) => line.trim().length > 0);
  const scenarios = lines.map((line, index) => readScenario(line, index + 1));
  assertScoreable(manifest, scenarios);
  const fixtures = await loadFixtures(options.fixtures);

  const build: GraphReasoningBuildContext = {
    buildId: artifact.buildId,
    artifactSha256: artifact.sha256,
    edgeCounts: artifact.edgeCounts,
  };
  const adapters = createGraphReasoningAdaptersFromEnv(process.env);
  const context: ScoreContext = {
    artifact,
    build,
    resolver: adapters.resolver,
    pathReader: adapters.pathReader,
    bundleReader: createGraphReasoningBundleReaderFromEnv(build, process.env),
    fixtures,
  };

  const scores: ScenarioScore[] = [];
  for (const scenario of scenarios) {
    try {
      scores.push(await scoreScenario(scenario, context));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      scores.push({
        scenarioId: scenario.scenarioId,
        title: scenario.title,
        surface: scenario.labelSurface,
        dataStatus: scenario.dataStatus,
        expected: scenario.expectedVerdicts,
        observed: [],
        missing: scenario.expectedVerdicts,
        passed: false,
        provisional: true,
        method: "not completed",
        details: {},
        notes: [`Scorer error: ${message}`],
      });
    }
  }

  const expectedLabels = scores.reduce((total, score) => total + score.expected.length, 0);
  const observedLabels = scores.reduce(
    (total, score) =>
      total + score.expected.filter((label) => score.observed.includes(label)).length,
    0,
  );
  const passed = scores.filter((score) => score.passed).length;
  const identityMatchesPin =
    pinnedBuildId !== null &&
    pinnedSha256 !== null &&
    pinnedBuildId === artifact.buildId &&
    pinnedSha256 === artifact.sha256;
  const report: ScoreReport = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    scoringEnabled: true,
    artifact: {
      path: artifact.path,
      buildId: artifact.buildId,
      sha256: artifact.sha256,
      nodes: artifact.nodes.length,
      edges: artifact.edges.length,
      generatedAt: artifact.generatedAt,
      provisional: !identityMatchesPin,
      pinnedBuildId,
      pinnedSha256,
      identityMatchesPin,
    },
    summary: {
      scenarios: scores.length,
      scored: scores.length,
      passed,
      failed: scores.length - passed,
      labelsExpected: expectedLabels,
      labelsObserved: observedLabels,
      score: scores.length === 0 ? 0 : passed / scores.length,
      labelScore: expectedLabels === 0 ? 0 : observedLabels / expectedLabels,
    },
    scenarios: scores,
    notes: [
      "This report is a provisional score against the named artifact when identityMatchesPin is false; it is not a live-verified baseline.",
      "The scorer is read-only: it writes only the optional JSON report and never mutates Neo4j or the artifact.",
    ],
  };

  const serialized = JSON.stringify(report, null, 2);
  if (options.out !== undefined) {
    await mkdir(dirname(options.out), { recursive: true });
    await writeFile(options.out, `${serialized}\n`, "utf8");
  }
  if (options.json) {
    process.stdout.write(`${serialized}\n`);
  } else {
    process.stdout.write(
      `reasoning scenarios: ${passed}/${scores.length} passed (${(report.summary.score * 100).toFixed(1)}%), ` +
        `labels ${observedLabels}/${expectedLabels}\n`,
    );
    for (const score of scores) {
      process.stdout.write(
        `${score.scenarioId}  ${score.passed ? "PASS" : "FAIL"}  ` +
          `expected=${score.expected.join(",")} observed=${score.observed.join(",") || "none"}` +
          `${score.missing.length > 0 ? ` missing=${score.missing.join(",")}` : ""}\n`,
      );
    }
    process.stdout.write(
      `artifact ${artifact.buildId.slice(0, 12)}... / ${artifact.sha256.slice(0, 12)}... ` +
        `(${artifact.nodes.length} nodes, ${artifact.edges.length} edges, ${identityMatchesPin ? "pinned" : "provisional"})\n`,
    );
  }
  if (passed !== scores.length) process.exitCode = 1;
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Reasoning scenario scoring failed: ${message}`);
    process.exitCode = 1;
  });
}
