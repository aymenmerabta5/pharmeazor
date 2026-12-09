/**
 * Read-only verification of the reasoning scenario dataset against a registry
 * graph artifact.
 *
 *   bun run reasoning:scenarios:verify
 *   bun run reasoning:scenarios:verify -- --artifact <path>
 *   bun run reasoning:scenarios:verify -- --build-id <id> --sha256 <hash>
 *   bun run reasoning:scenarios:verify -- --provisional
 *
 * The verifier never writes. It checks that every real node, edge, property,
 * build fact, membership, and structure claim in scenarios.jsonl resolves on
 * the supplied artifact, that synthetic fixtures have not leaked into the
 * published graph, and that the manifest's scenario-artifact identity agrees
 * with the artifact. The latest live-probe identity is recorded separately.
 *
 * It refuses to compare facts against an artifact that is not the manifest's
 * pinned one unless `--provisional` is passed. A provisional result reports
 * `identity_matches_pinned: false` and is never a pass.
 *
 * It does not score answers, approve labels, or replace manual review.
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { REASONING_VERDICTS } from "@repo/contracts";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_SCENARIOS = "tooling/rules/eval/reasoning-scenarios/scenarios.jsonl";
const DEFAULT_MANIFEST = "tooling/rules/eval/reasoning-scenarios/manifest.json";
const DEFAULT_FIXTURES = "tooling/rules/eval/reasoning-scenarios/synthetic-fixtures.json";
/**
 * The source registry. `config.yaml` is canonical; this CSV is its derived
 * cache, and a scenario resolves its authority references against it.
 */
const DEFAULT_REGISTRY = "tooling/collection-lab/data/metadata/sources.csv";

/** A fact property written as `{ "fromSource": "<SOURCE_ID>" }`. */
const SOURCE_REFERENCE_KEY = "fromSource";

const REAL_STATUSES = new Set([
  "real_source_derived_pending_live_verification",
  "real_live_verified",
]);
const SYNTHETIC_STATUSES = new Set([
  "synthetic_fixture",
  "synthetic_llm_output_over_real_evidence",
]);

/** The surfaces a scenario label can be scored against. */
const LABEL_SURFACES = new Set([
  "verdict",
  "adapter_result",
  "fallback_reason",
  "pipeline_verdict",
]);

/** Registry statuses that mean an emitter exists for the label. */
const IMPLEMENTED_LABEL_STATUSES = new Set([
  "implemented",
  "implemented_adapter",
  "implemented_reason",
  "implemented_pipeline",
]);

const LABEL_STATUSES = new Set([...IMPLEMENTED_LABEL_STATUSES, "adopted_not_implemented"]);

const REASONING_VERDICT_SET = new Set<string>(REASONING_VERDICTS);

type JsonRecord = Record<string, unknown>;

interface Options {
  readonly artifact: string;
  readonly scenarios: string;
  readonly manifest: string;
  readonly fixtures: string;
  readonly registry: string;
  readonly buildId?: string;
  readonly sha256?: string;
  readonly provisional: boolean;
  readonly json: boolean;
  readonly help: boolean;
}

interface ArtifactNode {
  readonly id: string;
  readonly label: string;
  readonly properties: JsonRecord;
}

interface ArtifactEdge {
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly fromLabel?: string;
  readonly toLabel?: string;
  readonly properties: JsonRecord;
}

interface ArtifactWarning {
  readonly code: string;
  readonly message: string;
  readonly subject?: string;
}

interface ArtifactReport {
  readonly schemaVersion: string;
  readonly counts: {
    readonly nodes: JsonRecord;
    readonly edges: JsonRecord;
  };
  readonly warnings: readonly ArtifactWarning[];
  readonly warningCounts: JsonRecord;
}

interface LoadedArtifact {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly generatedAt?: string;
  readonly report: ArtifactReport;
  readonly nodes: readonly ArtifactNode[];
  readonly edges: readonly ArtifactEdge[];
  readonly nodeIndex: ReadonlyMap<string, ArtifactNode>;
  readonly edgeIndex: ReadonlyMap<string, readonly ArtifactEdge[]>;
  readonly sha256: string;
}

interface Scenario {
  readonly scenarioId: string;
  readonly dataStatus: string;
  readonly reviewStatus: string;
  readonly labelSurface: string;
  readonly expectedVerdicts: readonly string[];
  readonly preferredVerdict?: string;
  readonly alternateVerdicts: readonly string[];
  readonly synthetic: boolean;
  readonly syntheticFixtureRef?: string;
  readonly blockedBy: readonly string[];
  readonly verifiedFacts: readonly JsonRecord[];
  readonly raw: JsonRecord;
}

class Checker {
  readonly failures: string[] = [];
  readonly warnings: string[] = [];
  verifiedFacts = 0;
  verifiedProperties = 0;
  explicitPropertyComparisons = 0;
  skippedFacts = 0;

  fail(message: string): void {
    this.failures.push(message);
  }

  pass(): void {
    this.verifiedFacts += 1;
  }

  skip(message: string): void {
    this.skippedFacts += 1;
    this.warnings.push(message);
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stable).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function requireString(value: unknown, context: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${context} must be a non-empty string`);
  }
  return value;
}

function requireRecord(value: unknown, context: string): JsonRecord {
  if (!isRecord(value)) {
    throw new Error(`${context} must be an object`);
  }
  return value;
}

function requireArray(value: unknown, context: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${context} must be an array`);
  }
  return value;
}

function parseArgs(argv: readonly string[]): Options {
  const options = {
    artifact: DEFAULT_ARTIFACT,
    scenarios: DEFAULT_SCENARIOS,
    manifest: DEFAULT_MANIFEST,
    fixtures: DEFAULT_FIXTURES,
    registry: DEFAULT_REGISTRY,
    buildId: undefined as string | undefined,
    sha256: undefined as string | undefined,
    provisional: false,
    json: false,
    help: false,
  };

  function valueAt(index: number, flag: string): string {
    const value = argv[index];
    if (!value || value.startsWith("--")) {
      throw new Error(`${flag} requires a value`);
    }
    return value;
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--artifact") options.artifact = valueAt((index += 1), arg);
    else if (arg === "--scenarios") options.scenarios = valueAt((index += 1), arg);
    else if (arg === "--manifest") options.manifest = valueAt((index += 1), arg);
    else if (arg === "--fixtures") options.fixtures = valueAt((index += 1), arg);
    else if (arg === "--registry") options.registry = valueAt((index += 1), arg);
    else if (arg === "--build-id") options.buildId = valueAt((index += 1), arg);
    else if (arg === "--sha256") options.sha256 = valueAt((index += 1), arg);
    else if (arg === "--provisional") options.provisional = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }

  return options;
}

function usage(): string {
  return [
    "Verify the reasoning scenario dataset against a registry graph artifact.",
    "",
    "Usage:",
    "  bun run reasoning:scenarios:verify [options]",
    "",
    "Options:",
    `  --artifact <path>   registry-graph.json (default: ${DEFAULT_ARTIFACT})`,
    `  --scenarios <path>  scenarios.jsonl (default: ${DEFAULT_SCENARIOS})`,
    `  --manifest <path>   manifest.json (default: ${DEFAULT_MANIFEST})`,
    `  --fixtures <path>   synthetic-fixtures.json (default: ${DEFAULT_FIXTURES})`,
    `  --registry <path>   sources.csv for authority references (default: ${DEFAULT_REGISTRY})`,
    "  --build-id <id>     require this build id",
    "  --sha256 <hash>     require this artifact sha256",
    "  --provisional       compare facts against a non-pinned artifact; never a pass",
    "  --json              machine-readable output",
    "  --help              show this text",
    "",
    "The command writes nothing and exits non-zero on a mismatch.",
  ].join("\n");
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    throw new Error(
      `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function parseJson(text: string, context: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${context} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function loadArtifact(value: unknown, rawText: string): LoadedArtifact {
  const artifact = requireRecord(value, "artifact");
  const schemaVersion = requireString(artifact.schemaVersion, "artifact.schemaVersion");
  const declaredBuildId = requireString(artifact.buildId, "artifact.buildId");
  const report = requireRecord(artifact.report, "artifact.report");
  const counts = requireRecord(report.counts, "artifact.report.counts");
  const nodeCounts = requireRecord(counts.nodes, "artifact.report.counts.nodes");
  const edgeCounts = requireRecord(counts.edges, "artifact.report.counts.edges");
  const warnings = requireArray(report.warnings ?? [], "artifact.report.warnings").map(
    (warning, index) => {
      const record = requireRecord(warning, `artifact.report.warnings[${index}]`);
      return {
        code: requireString(record.code, `artifact.report.warnings[${index}].code`),
        message: typeof record.message === "string" ? record.message : "",
        subject: typeof record.subject === "string" ? record.subject : undefined,
      };
    },
  );

  const nodes = requireArray(artifact.nodes, "artifact.nodes").map((node, index) => {
    const record = requireRecord(node, `artifact.nodes[${index}]`);
    return {
      id: requireString(record.id, `artifact.nodes[${index}].id`),
      label: requireString(record.label, `artifact.nodes[${index}].label`),
      properties: requireRecord(record.properties, `artifact.nodes[${index}].properties`),
    };
  });

  const edges = requireArray(artifact.edges, "artifact.edges").map((edge, index) => {
    const record = requireRecord(edge, `artifact.edges[${index}]`);
    return {
      type: requireString(record.type, `artifact.edges[${index}].type`),
      from: requireString(record.from, `artifact.edges[${index}].from`),
      to: requireString(record.to, `artifact.edges[${index}].to`),
      fromLabel: typeof record.fromLabel === "string" ? record.fromLabel : undefined,
      toLabel: typeof record.toLabel === "string" ? record.toLabel : undefined,
      properties: requireRecord(record.properties, `artifact.edges[${index}].properties`),
    };
  });

  const canonical = JSON.stringify({ schemaVersion, nodes, edges });
  const computedBuildId = createHash("sha256").update(canonical, "utf8").digest("hex");
  if (computedBuildId !== declaredBuildId) {
    throw new Error(
      `artifact buildId mismatch: declared ${declaredBuildId}, computed ${computedBuildId}`,
    );
  }

  const sha256 = createHash("sha256").update(rawText, "utf8").digest("hex");
  const nodeIndex = new Map(nodes.map((node) => [node.id, node]));
  const edgeIndex = new Map<string, ArtifactEdge[]>();
  for (const edge of edges) {
    const key = edgeKey(edge.type, edge.from, edge.to);
    const existing = edgeIndex.get(key);
    if (existing) existing.push(edge);
    else edgeIndex.set(key, [edge]);
  }

  return {
    schemaVersion,
    buildId: declaredBuildId,
    generatedAt: typeof artifact.generatedAt === "string" ? artifact.generatedAt : undefined,
    report: {
      schemaVersion:
        typeof report.schemaVersion === "string" ? report.schemaVersion : schemaVersion,
      counts: { nodes: nodeCounts, edges: edgeCounts },
      warnings,
      warningCounts: isRecord(report.warningCounts) ? report.warningCounts : {},
    },
    nodes,
    edges,
    nodeIndex,
    edgeIndex,
    sha256,
  };
}

function edgeKey(type: string, from: string, to: string): string {
  return `${type}\u0000${from}\u0000${to}`;
}

function loadScenarios(text: string): readonly Scenario[] {
  const scenarios: Scenario[] = [];
  const seen = new Set<string>();

  for (const [lineIndex, rawLine] of text.split(/\r?\n/u).entries()) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const value = parseJson(line, `scenarios.jsonl line ${lineIndex + 1}`);
    const record = requireRecord(value, `scenarios.jsonl line ${lineIndex + 1}`);
    const scenarioId = requireString(record.scenario_id, `scenario[${lineIndex + 1}].scenario_id`);
    if (seen.has(scenarioId)) throw new Error(`duplicate scenario_id: ${scenarioId}`);
    seen.add(scenarioId);

    const dataStatus = requireString(record.data_status, `${scenarioId}.data_status`);
    if (!REAL_STATUSES.has(dataStatus) && !SYNTHETIC_STATUSES.has(dataStatus)) {
      throw new Error(`${scenarioId} has unknown data_status: ${dataStatus}`);
    }
    const reviewStatus = requireString(record.review_status, `${scenarioId}.review_status`);
    if (reviewStatus !== "candidate" && reviewStatus !== "reviewed") {
      throw new Error(`${scenarioId} has unknown review_status: ${reviewStatus}`);
    }
    const labelSurface = requireString(record.label_surface, `${scenarioId}.label_surface`);
    if (!LABEL_SURFACES.has(labelSurface)) {
      throw new Error(`${scenarioId} has unknown label_surface: ${labelSurface}`);
    }
    const expectedVerdicts = requireArray(
      record.expected_verdicts,
      `${scenarioId}.expected_verdicts`,
    ).map((label, labelIndex) =>
      requireString(label, `${scenarioId}.expected_verdicts[${labelIndex}]`),
    );
    const preferredVerdict =
      record.preferred_verdict === undefined
        ? undefined
        : requireString(record.preferred_verdict, `${scenarioId}.preferred_verdict`);
    const alternateVerdicts = requireArray(
      record.alternate_verdicts ?? [],
      `${scenarioId}.alternate_verdicts`,
    ).map((label, labelIndex) =>
      requireString(label, `${scenarioId}.alternate_verdicts[${labelIndex}]`),
    );
    const synthetic = SYNTHETIC_STATUSES.has(dataStatus);
    if (record.synthetic !== undefined && record.synthetic !== synthetic) {
      throw new Error(`${scenarioId}.synthetic must be ${synthetic} for data_status ${dataStatus}`);
    }
    const syntheticFixtureRef =
      typeof record.synthetic_fixture_ref === "string" ? record.synthetic_fixture_ref : undefined;
    if (synthetic && !syntheticFixtureRef) {
      throw new Error(`${scenarioId} is synthetic but has no synthetic_fixture_ref`);
    }
    const verifiedFacts = requireArray(record.verified_facts, `${scenarioId}.verified_facts`).map(
      (fact, factIndex) => requireRecord(fact, `${scenarioId}.verified_facts[${factIndex}]`),
    );
    const blockedBy = requireArray(record.blocked_by, `${scenarioId}.blocked_by`).map(
      (question, questionIndex) =>
        requireString(question, `${scenarioId}.blocked_by[${questionIndex}]`),
    );

    scenarios.push({
      scenarioId,
      dataStatus,
      reviewStatus,
      labelSurface,
      expectedVerdicts,
      preferredVerdict,
      alternateVerdicts,
      synthetic,
      syntheticFixtureRef,
      blockedBy,
      verifiedFacts,
      raw: record,
    });
  }

  if (scenarios.length === 0) throw new Error("scenarios.jsonl contains no scenarios");
  return scenarios;
}

/** Minimal RFC 4180 reader: quoted fields may contain commas and newlines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/u, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/u, ""));
    rows.push(row);
  }
  return rows;
}

/**
 * Read `source_id -> authority_level` from the collection registry.
 *
 * The registry is required, not optional: if it is missing, a scenario's
 * authority reference cannot be resolved, and silently falling back to the
 * artifact would make the check tautological.
 */
function loadRegistry(text: string, path: string): ReadonlyMap<string, string> {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error(`${path}: registry is empty`);
  const index = new Map(header.map((name, position) => [name.trim(), position]));
  for (const required of ["source_id", "authority_level"]) {
    if (!index.has(required)) {
      throw new Error(`${path}: registry is missing the ${required} column`);
    }
  }
  const registry = new Map<string, string>();
  for (const [rowIndex, row] of rows.entries()) {
    const sourceId = (row[index.get("source_id")!] ?? "").trim();
    if (!sourceId) continue;
    const level = (row[index.get("authority_level")!] ?? "").trim();
    if (!level) {
      throw new Error(`${path}: row ${rowIndex + 2} has no authority_level for ${sourceId}`);
    }
    registry.set(sourceId, level);
  }
  if (registry.size === 0) throw new Error(`${path}: registry has no source rows`);
  return registry;
}

/**
 * Resolve `{ "fromSource": "<SOURCE_ID>" }` property values against the
 * registry, in place. Returns how many references were resolved.
 *
 * A real-registry authority number must never be hard-coded in a scenario:
 * it drifts the moment the registry changes. Synthetic fixtures keep literal
 * numbers because they are not the real registry.
 */
function resolveSourceReferences(
  scenarios: readonly Scenario[],
  registry: ReadonlyMap<string, string>,
): number {
  let resolved = 0;
  for (const scenario of scenarios) {
    for (const [factIndex, fact] of scenario.verifiedFacts.entries()) {
      const properties = fact.properties;
      if (!isRecord(properties)) continue;
      for (const [key, value] of Object.entries(properties)) {
        if (!isRecord(value)) continue;
        const keys = Object.keys(value);
        if (keys.length !== 1 || keys[0] !== SOURCE_REFERENCE_KEY) continue;
        const context = `${scenario.scenarioId}.verified_facts[${factIndex}].properties.${key}`;
        const sourceId = value[SOURCE_REFERENCE_KEY];
        if (typeof sourceId !== "string" || sourceId.length === 0) {
          throw new Error(`${context}: ${SOURCE_REFERENCE_KEY} must be a source id`);
        }
        const level = registry.get(sourceId);
        if (level === undefined) {
          throw new Error(`${context}: source ${sourceId} is not in the registry`);
        }
        const numeric = Number(level);
        if (!Number.isInteger(numeric)) {
          throw new Error(
            `${context}: registry level '${level}' for ${sourceId} is not an integer`,
          );
        }
        properties[key] = numeric;
        resolved += 1;
      }
    }
  }
  return resolved;
}

function checkProperty(
  checker: Checker,
  context: string,
  properties: JsonRecord,
  key: string,
  expected: unknown,
): boolean {
  if (key.endsWith("PropertyPresent") && typeof expected === "boolean") {
    checker.explicitPropertyComparisons += 1;
    const propertyName = key.slice(0, -"PropertyPresent".length);
    const present = properties[propertyName] !== undefined && properties[propertyName] !== null;
    if (present !== expected) {
      checker.fail(
        `${context}: expected ${propertyName} present=${expected}, got present=${present}`,
      );
      return false;
    }
    checker.verifiedProperties += 1;
    return true;
  }

  checker.explicitPropertyComparisons += 1;
  if (!(key in properties)) {
    checker.fail(`${context}: missing property ${key}`);
    return false;
  }
  if (stable(properties[key]) !== stable(expected)) {
    checker.fail(
      `${context}: property ${key} expected ${stable(expected)}, got ${stable(properties[key])}`,
    );
    return false;
  }
  checker.verifiedProperties += 1;
  return true;
}

function checkGate(
  checker: Checker,
  context: string,
  gateValue: unknown,
  properties: JsonRecord,
  schemaVersion: string,
): boolean {
  if (!isRecord(gateValue)) {
    checker.fail(`${context}: missing lifecycle gate`);
    return false;
  }
  let ok = true;
  for (const field of ["publicationState", "reviewState", "observationState"] as const) {
    const expected = gateValue[field];
    if (typeof expected !== "string") {
      checker.fail(`${context}: gate.${field} must be a string`);
      ok = false;
      continue;
    }
    const actual = properties[field];
    if (actual !== expected) {
      checker.fail(`${context}: gate.${field} expected ${expected}, got ${stable(actual)}`);
      ok = false;
    } else {
      checker.verifiedProperties += 1;
    }
  }
  const expectedSchema = gateValue.schemaVersion;
  if (typeof expectedSchema !== "string" || expectedSchema !== schemaVersion) {
    checker.fail(
      `${context}: gate.schemaVersion expected ${schemaVersion}, got ${stable(expectedSchema)}`,
    );
    ok = false;
  } else {
    checker.verifiedProperties += 1;
  }
  if (
    "schemaVersion" in properties &&
    properties.schemaVersion !== undefined &&
    properties.schemaVersion !== schemaVersion
  ) {
    checker.fail(
      `${context}: node/edge schemaVersion expected ${schemaVersion}, got ${stable(properties.schemaVersion)}`,
    );
    ok = false;
  }
  return ok;
}

function verifyNodeFact(
  checker: Checker,
  scenarioId: string,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): boolean {
  const context = `${scenarioId}.verified_facts[${factIndex}] (node)`;
  const id = typeof fact.id === "string" ? fact.id : undefined;
  if (!id) {
    checker.fail(`${context}: missing id`);
    return false;
  }
  const node = artifact.nodeIndex.get(id);
  if (!node) {
    checker.fail(`${context}: node ${id} is absent from the artifact`);
    return false;
  }
  let ok = true;
  if (typeof fact.label === "string" && node.label !== fact.label) {
    checker.fail(`${context}: node ${id} label expected ${fact.label}, got ${node.label}`);
    ok = false;
  }
  ok = checkGate(checker, context, fact.gate, node.properties, artifact.schemaVersion) && ok;
  const properties = isRecord(fact.properties) ? fact.properties : {};
  for (const [key, expected] of Object.entries(properties)) {
    ok = checkProperty(checker, context, node.properties, key, expected) && ok;
  }
  return ok;
}

function verifyEdgeFact(
  checker: Checker,
  scenarioId: string,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): boolean {
  const context = `${scenarioId}.verified_facts[${factIndex}] (edge)`;
  const type = typeof fact.type === "string" ? fact.type : undefined;
  const from = typeof fact.from === "string" ? fact.from : undefined;
  const to = typeof fact.to === "string" ? fact.to : undefined;
  if (!type || !from || !to) {
    checker.fail(`${context}: edge requires type, from, and to`);
    return false;
  }
  const matches = artifact.edgeIndex.get(edgeKey(type, from, to));
  if (!matches || matches.length === 0) {
    checker.fail(`${context}: edge ${type} ${from} -> ${to} is absent from the artifact`);
    return false;
  }
  const edge = matches[0];
  let ok = checkGate(checker, context, fact.gate, edge.properties, artifact.schemaVersion);
  const properties = isRecord(fact.properties) ? fact.properties : {};
  for (const [key, expected] of Object.entries(properties)) {
    ok = checkProperty(checker, context, edge.properties, key, expected) && ok;
  }
  return ok;
}

function verifyBuildFact(
  checker: Checker,
  scenarioId: string,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): { ok: boolean; skipped: boolean } {
  const context = `${scenarioId}.verified_facts[${factIndex}] (build)`;
  const label = typeof fact.fact === "string" ? fact.fact : undefined;
  const expected = fact.value;
  if (!label) {
    checker.fail(`${context}: missing fact label`);
    return { ok: false, skipped: false };
  }
  if (typeof expected !== "number") {
    checker.fail(`${context}: build fact value must be a number`);
    return { ok: false, skipped: false };
  }

  const edgeMatch = /^([A-Z_]+) edge count$/u.exec(label);
  if (edgeMatch) {
    const actual = artifact.report.counts.edges[edgeMatch[1]];
    if (actual !== expected) {
      checker.fail(`${context}: ${label} expected ${expected}, got ${stable(actual)}`);
      return { ok: false, skipped: false };
    }
    checker.verifiedProperties += 1;
    return { ok: true, skipped: false };
  }

  const nodeMatch = /^([A-Za-z]+) node count$/u.exec(label);
  if (nodeMatch) {
    const actual = artifact.report.counts.nodes[nodeMatch[1]];
    if (actual !== expected) {
      checker.fail(`${context}: ${label} expected ${expected}, got ${stable(actual)}`);
      return { ok: false, skipped: false };
    }
    checker.verifiedProperties += 1;
    return { ok: true, skipped: false };
  }

  checker.skip(`${context}: ${label} is not a recognized build count`);
  return { ok: true, skipped: true };
}

function verifyBuildWarning(
  checker: Checker,
  scenarioId: string,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): { ok: boolean; skipped: boolean } {
  const context = `${scenarioId}.verified_facts[${factIndex}] (build_warning)`;
  const code = typeof fact.code === "string" ? fact.code : undefined;
  if (!code) {
    checker.fail(`${context}: missing warning code`);
    return { ok: false, skipped: false };
  }
  const count = artifact.report.warningCounts[code];
  if (typeof count !== "number" || count < 1) {
    checker.fail(`${context}: warning ${code} is absent from the build report`);
    return { ok: false, skipped: false };
  }
  const subject = typeof fact.product === "string" ? fact.product : undefined;
  if (subject) {
    const sampled = artifact.report.warnings.some(
      (warning) => warning.code === code && warning.subject === subject,
    );
    if (!sampled) {
      checker.skip(
        `${context}: ${code} count is ${count}, but ${subject} is outside the sampled warning list; subject-level presence was not verified`,
      );
      return { ok: true, skipped: true };
    }
  }
  checker.verifiedProperties += 1;
  return { ok: true, skipped: false };
}

function longestForwardPath(artifact: LoadedArtifact): number {
  const outgoing = new Map<string, string[]>();
  for (const edge of artifact.edges) {
    const existing = outgoing.get(edge.from);
    if (existing) existing.push(edge.to);
    else outgoing.set(edge.from, [edge.to]);
  }
  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  function visit(id: string): number {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) throw new Error(`forward cycle detected at ${id}`);
    visiting.add(id);
    let maximum = 0;
    for (const next of outgoing.get(id) ?? []) {
      maximum = Math.max(maximum, 1 + visit(next));
    }
    visiting.delete(id);
    memo.set(id, maximum);
    return maximum;
  }

  let maximum = 0;
  for (const node of artifact.nodes) {
    if (node.label === "MedicineGroup") maximum = Math.max(maximum, visit(node.id));
  }
  return maximum;
}

function verifyStructureFact(
  checker: Checker,
  scenarioId: string,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): { ok: boolean; skipped: boolean } {
  const context = `${scenarioId}.verified_facts[${factIndex}] (structure)`;
  let recognized = false;
  let ok = true;

  if (Array.isArray(fact.unpopulated_edge_types)) {
    recognized = true;
    for (const type of fact.unpopulated_edge_types) {
      if (typeof type !== "string") {
        checker.fail(`${context}: unpopulated_edge_types contains a non-string`);
        ok = false;
        continue;
      }
      const actual = artifact.report.counts.edges[type];
      if (actual !== 0) {
        checker.fail(`${context}: ${type} expected 0 edges, got ${stable(actual)}`);
        ok = false;
      } else {
        checker.verifiedProperties += 1;
      }
    }
  }

  if (typeof fact.forward_path_example === "string") {
    recognized = true;
    const path = fact.forward_path_example.split("->").map((part) => part.trim());
    if (path.length < 2) {
      checker.fail(`${context}: forward_path_example has fewer than two nodes`);
      ok = false;
    } else {
      for (const nodeId of path) {
        if (!artifact.nodeIndex.has(nodeId)) {
          checker.fail(`${context}: forward path node ${nodeId} is absent`);
          ok = false;
        }
      }
      for (let index = 0; index < path.length - 1; index += 1) {
        const from = path[index];
        const to = path[index + 1];
        const edge = artifact.edges.some(
          (candidate) => candidate.from === from && candidate.to === to,
        );
        if (!edge) {
          checker.fail(`${context}: forward path edge ${from} -> ${to} is absent`);
          ok = false;
        } else {
          checker.verifiedProperties += 1;
        }
      }
    }
  }

  if (typeof fact.max_forward_simple_path_edges === "number") {
    recognized = true;
    try {
      const actual = longestForwardPath(artifact);
      if (actual !== fact.max_forward_simple_path_edges) {
        checker.fail(
          `${context}: max forward simple path expected ${fact.max_forward_simple_path_edges}, got ${actual}`,
        );
        ok = false;
      } else {
        checker.verifiedProperties += 1;
      }
    } catch (error) {
      checker.fail(`${context}: ${error instanceof Error ? error.message : String(error)}`);
      ok = false;
    }
  }

  if (!recognized) {
    checker.skip(`${context}: no verifiable structure assertion`);
    return { ok: true, skipped: true };
  }
  return { ok, skipped: false };
}

function verifyProductMemberships(
  checker: Checker,
  scenarioId: string,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): boolean {
  const context = `${scenarioId}.verified_facts[${factIndex}] (product_memberships)`;
  if (!Array.isArray(fact.products)) {
    checker.fail(`${context}: products must be an array`);
    return false;
  }
  let ok = true;
  for (const [productIndex, productValue] of fact.products.entries()) {
    const product = isRecord(productValue) ? productValue : undefined;
    const id = product && typeof product.id === "string" ? product.id : undefined;
    if (!product || !id || !Array.isArray(product.medicineIds)) {
      checker.fail(`${context}.products[${productIndex}]: requires id and medicineIds`);
      ok = false;
      continue;
    }
    const node = artifact.nodeIndex.get(id);
    if (!node) {
      checker.fail(`${context}: product ${id} is absent from the artifact`);
      ok = false;
      continue;
    }
    for (const [key, expected] of Object.entries(product)) {
      if (key === "id") continue;
      ok =
        checkProperty(
          checker,
          `${context}.products[${productIndex}]`,
          node.properties,
          key,
          expected,
        ) && ok;
    }
    for (const medicineId of product.medicineIds) {
      if (typeof medicineId !== "string") {
        checker.fail(`${context}: medicineIds contains a non-string`);
        ok = false;
        continue;
      }
      const matches = artifact.edgeIndex.get(edgeKey("HAS_PRODUCT", `med:${medicineId}`, id));
      if (!matches || matches.length === 0) {
        checker.fail(`${context}: HAS_PRODUCT med:${medicineId} -> ${id} is absent`);
        ok = false;
        continue;
      }
      ok =
        checkGate(checker, context, fact.gate, matches[0].properties, artifact.schemaVersion) && ok;
    }
  }
  return ok;
}

function verifyFact(
  checker: Checker,
  scenario: Scenario,
  fact: JsonRecord,
  factIndex: number,
  artifact: LoadedArtifact,
): { ok: boolean; skipped: boolean } {
  const kind = fact.kind;
  if (typeof kind !== "string") {
    checker.fail(`${scenario.scenarioId}.verified_facts[${factIndex}]: missing kind`);
    return { ok: false, skipped: false };
  }

  switch (kind) {
    case "node":
      return {
        ok: verifyNodeFact(checker, scenario.scenarioId, fact, factIndex, artifact),
        skipped: false,
      };
    case "edge":
      return {
        ok: verifyEdgeFact(checker, scenario.scenarioId, fact, factIndex, artifact),
        skipped: false,
      };
    case "build":
      return verifyBuildFact(checker, scenario.scenarioId, fact, factIndex, artifact);
    case "build_warning":
      return verifyBuildWarning(checker, scenario.scenarioId, fact, factIndex, artifact);
    case "structure":
      return verifyStructureFact(checker, scenario.scenarioId, fact, factIndex, artifact);
    case "product_memberships":
      return {
        ok: verifyProductMemberships(checker, scenario.scenarioId, fact, factIndex, artifact),
        skipped: false,
      };
    case "matcher":
      checker.skip(
        `${scenario.scenarioId}.verified_facts[${factIndex}] (matcher): adapter constants are not part of the graph artifact`,
      );
      return { ok: true, skipped: true };
    case "sample_count":
      checker.skip(
        `${scenario.scenarioId}.verified_facts[${factIndex}] (sample_count): sample-scope count is not asserted against the full build`,
      );
      return { ok: true, skipped: true };
    case "path_policy":
      checker.skip(
        `${scenario.scenarioId}.verified_facts[${factIndex}] (path_policy): policy assertion, not a graph fact`,
      );
      return { ok: true, skipped: true };
    case "synthetic_note":
      checker.skip(
        `${scenario.scenarioId}.verified_facts[${factIndex}] (synthetic_note): fixture note, not a graph fact`,
      );
      return { ok: true, skipped: true };
    default:
      checker.fail(`${scenario.scenarioId}.verified_facts[${factIndex}]: unknown kind ${kind}`);
      return { ok: false, skipped: false };
  }
}

function verifyFixtures(
  checker: Checker,
  fixturesValue: unknown,
  scenarios: readonly Scenario[],
  artifact: LoadedArtifact,
): void {
  const fixtures = requireRecord(fixturesValue, "synthetic fixtures");
  if (fixtures.synthetic !== true) {
    throw new Error("synthetic fixtures must declare synthetic: true at the root");
  }
  const entries = requireArray(fixtures.fixtures, "synthetic fixtures.fixtures");
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.scenarioId, scenario]));
  const fixtureIds = new Set<string>();

  for (const [index, fixtureValue] of entries.entries()) {
    const fixture = requireRecord(fixtureValue, `fixtures[${index}]`);
    const fixtureId = requireString(fixture.fixture_id, `fixtures[${index}].fixture_id`);
    const scenarioId = requireString(fixture.scenario_id, `fixtures[${index}].scenario_id`);
    if (fixtureIds.has(fixtureId)) throw new Error(`duplicate fixture_id: ${fixtureId}`);
    fixtureIds.add(fixtureId);
    if (fixture.synthetic !== true) {
      checker.fail(`fixture ${fixtureId}: synthetic must be true`);
    }
    const scenario = scenarioById.get(scenarioId);
    if (!scenario) {
      checker.fail(`fixture ${fixtureId}: scenario ${scenarioId} is absent`);
      continue;
    }
    if (!scenario.synthetic) {
      checker.fail(`fixture ${fixtureId}: scenario ${scenarioId} is not synthetic`);
    }
    if (scenario.syntheticFixtureRef !== fixtureId) {
      checker.fail(
        `fixture ${fixtureId}: scenario ${scenarioId} references ${scenario.syntheticFixtureRef ?? "nothing"}`,
      );
    }

    const basis = isRecord(fixture.basis) ? fixture.basis : undefined;
    if (basis) {
      const productId = typeof basis.product === "string" ? basis.product : undefined;
      const targetClass = typeof basis.target_class === "string" ? basis.target_class : undefined;
      if (productId && !artifact.nodeIndex.has(productId)) {
        checker.fail(
          `fixture ${fixtureId}: basis product ${productId} is absent from the artifact`,
        );
      }
      if (targetClass && !artifact.nodeIndex.has(targetClass)) {
        checker.fail(
          `fixture ${fixtureId}: basis target class ${targetClass} is absent from the artifact`,
        );
      }
      if (
        productId &&
        targetClass &&
        basis.real_class_edge === false &&
        artifact.edgeIndex.has(edgeKey("CLASSIFIED_AS", productId, targetClass))
      ) {
        checker.fail(
          `fixture ${fixtureId}: premise says no real CLASSIFIED_AS edge, but one exists from ${productId} to ${targetClass}`,
        );
      }
      if (productId && typeof basis.real_status === "string") {
        const product = artifact.nodeIndex.get(productId);
        if (product && product.properties.registrationStatus !== basis.real_status) {
          checker.fail(
            `fixture ${fixtureId}: real registrationStatus expected ${basis.real_status}, got ${stable(product.properties.registrationStatus)}`,
          );
        }
      }
    }

    if (Array.isArray(fixture.edges)) {
      for (const [edgeIndex, edgeValue] of fixture.edges.entries()) {
        const edge = isRecord(edgeValue) ? edgeValue : undefined;
        const type = edge && typeof edge.type === "string" ? edge.type : undefined;
        const from = edge && typeof edge.from === "string" ? edge.from : undefined;
        const to = edge && typeof edge.to === "string" ? edge.to : undefined;
        if (!type || !from || !to) {
          checker.fail(`fixture ${fixtureId}.edges[${edgeIndex}]: requires type, from, and to`);
          continue;
        }
        if (artifact.edgeIndex.has(edgeKey(type, from, to))) {
          checker.fail(
            `fixture ${fixtureId}: synthetic edge ${type} ${from} -> ${to} leaked into the artifact`,
          );
        }
      }
    }

    if (Array.isArray(fixture.evidence_bundle)) {
      const bundleIds = new Set<string>();
      for (const [bundleIndex, entryValue] of fixture.evidence_bundle.entries()) {
        const entry = isRecord(entryValue) ? entryValue : undefined;
        if (!entry) {
          checker.fail(`fixture ${fixtureId}.evidence_bundle[${bundleIndex}]: must be an object`);
          continue;
        }
        const bundleId = typeof entry.bundle_id === "string" ? entry.bundle_id : undefined;
        if (!bundleId) {
          checker.fail(`fixture ${fixtureId}.evidence_bundle[${bundleIndex}]: missing bundle_id`);
          continue;
        }
        bundleIds.add(bundleId);
        if (entry.kind === "node") {
          if (typeof entry.ref !== "string" || !artifact.nodeIndex.has(entry.ref)) {
            checker.fail(
              `fixture ${fixtureId}.evidence_bundle[${bundleIndex}]: node ${stable(entry.ref)} is absent from the artifact`,
            );
          }
        } else if (entry.kind === "edge") {
          const type = typeof entry.type === "string" ? entry.type : undefined;
          const from = typeof entry.from === "string" ? entry.from : undefined;
          const to = typeof entry.to === "string" ? entry.to : undefined;
          if (!type || !from || !to || !artifact.edgeIndex.has(edgeKey(type, from, to))) {
            checker.fail(
              `fixture ${fixtureId}.evidence_bundle[${bundleIndex}]: edge ${stable(type)} ${stable(from)} -> ${stable(to)} is absent from the artifact`,
            );
          }
        } else {
          checker.fail(
            `fixture ${fixtureId}.evidence_bundle[${bundleIndex}]: unknown kind ${stable(entry.kind)}`,
          );
        }
      }
      if (Array.isArray(fixture.invalid_citations)) {
        for (const citation of fixture.invalid_citations) {
          if (typeof citation !== "string") {
            checker.fail(`fixture ${fixtureId}.invalid_citations contains a non-string`);
            continue;
          }
          if (bundleIds.has(citation)) {
            checker.fail(
              `fixture ${fixtureId}: invalid citation ${citation} is present in the evidence bundle`,
            );
          }
          if (citation.includes(":") && !artifact.nodeIndex.has(citation)) {
            checker.warnings.push(
              `fixture ${fixtureId}: invalid citation ${citation} is not a node in this artifact; the fixture assumes it exists in the corpus`,
            );
          }
        }
      }
    }
  }

  for (const scenario of scenarios) {
    if (
      scenario.synthetic &&
      scenario.syntheticFixtureRef &&
      !fixtureIds.has(scenario.syntheticFixtureRef)
    ) {
      checker.fail(
        `scenario ${scenario.scenarioId}: fixture ${scenario.syntheticFixtureRef} is absent from synthetic-fixtures.json`,
      );
    }
  }
}

interface LabelRegistryEntry {
  readonly label: string;
  readonly status: string;
  readonly surface: string;
  readonly emitter: string | null;
  readonly tests: readonly string[];
  readonly blockedBy: readonly string[];
  readonly note?: string;
}

interface LabelSummary {
  readonly registered: number;
  readonly vocabulary: number;
  readonly implemented: number;
  readonly adoptedNotImplemented: readonly string[];
  readonly scenarioSurfaces: Readonly<Record<string, number>>;
}

function readLabelRegistry(
  checker: Checker,
  manifest: JsonRecord,
): ReadonlyMap<string, LabelRegistryEntry> {
  const registryValue = manifest.label_registry;
  if (!Array.isArray(registryValue)) {
    checker.fail("manifest.label_registry must be an array");
    return new Map();
  }
  const registry = new Map<string, LabelRegistryEntry>();
  for (const [index, entryValue] of registryValue.entries()) {
    const entry = requireRecord(entryValue, `manifest.label_registry[${index}]`);
    const label = requireString(entry.label, `manifest.label_registry[${index}].label`);
    if (!REASONING_VERDICT_SET.has(label)) {
      checker.fail(`manifest.label_registry[${index}]: unknown label ${label}`);
      continue;
    }
    if (registry.has(label)) {
      checker.fail(`manifest.label_registry: duplicate label ${label}`);
      continue;
    }
    const status = requireString(entry.status, `manifest.label_registry[${index}].status`);
    if (!LABEL_STATUSES.has(status)) {
      checker.fail(`manifest.label_registry[${index}]: unknown status ${status}`);
      continue;
    }
    const surface = requireString(entry.surface, `manifest.label_registry[${index}].surface`);
    if (!LABEL_SURFACES.has(surface)) {
      checker.fail(`manifest.label_registry[${index}]: unknown surface ${surface}`);
      continue;
    }
    const emitter =
      entry.emitter === null || entry.emitter === undefined
        ? null
        : requireString(entry.emitter, `manifest.label_registry[${index}].emitter`);
    const tests = requireArray(entry.tests ?? [], `manifest.label_registry[${index}].tests`).map(
      (test, testIndex) =>
        requireString(test, `manifest.label_registry[${index}].tests[${testIndex}]`),
    );
    const blockedBy = requireArray(
      entry.blocked_by ?? [],
      `manifest.label_registry[${index}].blocked_by`,
    ).map((reason, reasonIndex) =>
      requireString(reason, `manifest.label_registry[${index}].blocked_by[${reasonIndex}]`),
    );
    if (IMPLEMENTED_LABEL_STATUSES.has(status)) {
      if (emitter === null) {
        checker.fail(`manifest.label_registry[${index}]: ${label} is ${status} but has no emitter`);
      }
      if (tests.length === 0) {
        checker.fail(`manifest.label_registry[${index}]: ${label} is ${status} but has no test`);
      }
      if (blockedBy.length > 0) {
        checker.fail(
          `manifest.label_registry[${index}]: ${label} is ${status} but records blocked_by`,
        );
      }
    } else {
      if (emitter !== null) {
        checker.fail(
          `manifest.label_registry[${index}]: ${label} is adopted_not_implemented but has an emitter`,
        );
      }
      if (tests.length > 0) {
        checker.fail(
          `manifest.label_registry[${index}]: ${label} is adopted_not_implemented but lists tests`,
        );
      }
      if (blockedBy.length === 0) {
        checker.fail(
          `manifest.label_registry[${index}]: ${label} is adopted_not_implemented but has no blocked_by reason`,
        );
      }
    }
    registry.set(label, {
      label,
      status,
      surface,
      emitter,
      tests,
      blockedBy,
      note: typeof entry.note === "string" ? entry.note : undefined,
    });
  }
  for (const label of REASONING_VERDICTS) {
    if (!registry.has(label)) {
      checker.fail(`manifest.label_registry is missing the shared label ${label}`);
    }
  }
  return registry;
}

function verifyScenarioLabels(
  checker: Checker,
  manifest: JsonRecord,
  scenarios: readonly Scenario[],
): LabelSummary {
  const registry = readLabelRegistry(checker, manifest);
  const scoring = manifest.scoring;
  const contract = isRecord(manifest.scoring_contract) ? manifest.scoring_contract : undefined;

  if (!contract) {
    checker.fail("manifest.scoring_contract must be an object");
  } else {
    if (typeof contract.enabled !== "boolean") {
      checker.fail("manifest.scoring_contract.enabled must be a boolean");
    }
    const contractStatus = typeof contract.status === "string" ? contract.status : undefined;
    if (!contractStatus) {
      checker.fail("manifest.scoring_contract.status must be a non-empty string");
    }
    if (contract.enabled === true) {
      if (manifest.status !== "manually_reviewed") {
        checker.fail(
          "manifest.scoring_contract.enabled requires manifest.status manually_reviewed",
        );
      }
      if (contractStatus !== "enabled") {
        checker.fail(
          `manifest.scoring_contract.status must be enabled while scoring is enabled, got ${stable(contractStatus)}`,
        );
      }
      if (typeof contract.enabled_at !== "string" || contract.enabled_at.length === 0) {
        checker.fail("manifest.scoring_contract.enabled_at must be a non-empty date");
      }
      if (typeof contract.enabled_by !== "string" || contract.enabled_by.length === 0) {
        checker.fail("manifest.scoring_contract.enabled_by must be a non-empty string");
      }
      if (scoring !== "enabled") {
        checker.fail(`manifest.scoring must be enabled while scoring_contract.enabled is true`);
      }
    } else {
      if (contractStatus !== "defined_not_enabled") {
        checker.fail(
          `manifest.scoring_contract.status must be defined_not_enabled while scoring is disabled, got ${stable(contractStatus)}`,
        );
      }
      if (scoring === "enabled") {
        checker.fail(
          "manifest.scoring must not be enabled while scoring_contract.enabled is false",
        );
      }
    }
    const surfaces = isRecord(contract.surfaces) ? contract.surfaces : undefined;
    if (!surfaces) {
      checker.fail("manifest.scoring_contract.surfaces must be an object");
    } else {
      for (const surface of LABEL_SURFACES) {
        if (typeof surfaces[surface] !== "string" || surfaces[surface].length === 0) {
          checker.fail(`manifest.scoring_contract.surfaces.${surface} must be a non-empty string`);
        }
      }
    }
    if (typeof contract.rule !== "string" || contract.rule.length === 0) {
      checker.fail("manifest.scoring_contract.rule must be a non-empty string");
    }
  }

  for (const scenario of scenarios) {
    if (scenario.expectedVerdicts.length === 0) {
      checker.fail(`scenario ${scenario.scenarioId}: expected_verdicts must not be empty`);
    }
    if (new Set(scenario.expectedVerdicts).size !== scenario.expectedVerdicts.length) {
      checker.fail(`scenario ${scenario.scenarioId}: expected_verdicts contains duplicates`);
    }
    if (
      scenario.preferredVerdict &&
      !scenario.expectedVerdicts.includes(scenario.preferredVerdict)
    ) {
      checker.fail(
        `scenario ${scenario.scenarioId}: preferred_verdict ${scenario.preferredVerdict} is not in expected_verdicts`,
      );
    }
    for (const alternate of scenario.alternateVerdicts) {
      if (scenario.expectedVerdicts.includes(alternate)) {
        checker.fail(
          `scenario ${scenario.scenarioId}: alternate ${alternate} is also an expected verdict`,
        );
      }
    }

    const labels = new Set([
      ...scenario.expectedVerdicts,
      ...(scenario.preferredVerdict ? [scenario.preferredVerdict] : []),
      ...scenario.alternateVerdicts,
    ]);
    for (const label of labels) {
      if (!REASONING_VERDICT_SET.has(label)) {
        checker.fail(
          `scenario ${scenario.scenarioId}: label ${label} is not in the shared reasoning vocabulary`,
        );
        continue;
      }
      const entry = registry.get(label);
      if (!entry) {
        checker.fail(
          `scenario ${scenario.scenarioId}: label ${label} is not registered in manifest.label_registry`,
        );
        continue;
      }
      if (entry.surface !== scenario.labelSurface) {
        checker.fail(
          `scenario ${scenario.scenarioId}: label ${label} is registered on ${entry.surface}, but the scenario declares ${scenario.labelSurface}`,
        );
      }
      if (entry.status === "adopted_not_implemented") {
        if (scenario.reviewStatus !== "candidate") {
          checker.fail(
            `scenario ${scenario.scenarioId}: label ${label} is adopted_not_implemented and cannot be reviewed`,
          );
        }
        if (contract?.enabled !== false) {
          checker.fail(
            `scenario ${scenario.scenarioId}: label ${label} is adopted_not_implemented and cannot be scored`,
          );
        }
      }
    }
  }

  const entries = [...registry.values()];
  const scenarioSurfaces: Record<string, number> = {};
  for (const scenario of scenarios) {
    scenarioSurfaces[scenario.labelSurface] = (scenarioSurfaces[scenario.labelSurface] ?? 0) + 1;
  }
  return {
    registered: registry.size,
    vocabulary: REASONING_VERDICTS.length,
    implemented: entries.filter((entry) => IMPLEMENTED_LABEL_STATUSES.has(entry.status)).length,
    adoptedNotImplemented: entries
      .filter((entry) => entry.status === "adopted_not_implemented")
      .map((entry) => entry.label)
      .sort(),
    scenarioSurfaces,
  };
}

interface ArtifactIdentity {
  readonly pinnedBuildId?: string;
  readonly pinnedSha256?: string;
  readonly actualBuildId: string;
  readonly actualSha256: string;
  readonly matchesPinned: boolean;
  /** True when `--provisional` allowed a non-pinned artifact through. */
  readonly provisional: boolean;
  readonly mismatches: readonly string[];
}

/**
 * Compare the artifact on disk with the manifest pins *before* any fact is
 * compared.
 *
 * A local artifact is useful for diagnosis, but it must never be reported as a
 * verified pass: `--provisional` allows the comparison and forces the result to
 * `provisional`. The manifest records the same artifact in three places
 * (`scenario_artifact`, `live_graph_verification`, `person_2_live_probe`); they
 * must agree with each other as well.
 */
function verifyArtifactIdentity(
  manifestValue: unknown,
  artifact: LoadedArtifact,
  options: Options,
): ArtifactIdentity {
  const manifest = requireRecord(manifestValue, "manifest");
  const pin = (key: string): { buildId?: string; sha256?: string } => {
    const value = manifest[key];
    if (!isRecord(value)) return {};
    return {
      buildId: typeof value.build_id === "string" ? value.build_id : undefined,
      sha256: typeof value.artifact_sha256 === "string" ? value.artifact_sha256 : undefined,
    };
  };

  const scenario = pin("scenario_artifact");
  const mismatches: string[] = [];
  if (!scenario.buildId || !scenario.sha256) {
    mismatches.push(
      "manifest scenario_artifact identity is empty; record the verified build id and artifact sha256 after review",
    );
  } else {
    if (scenario.buildId !== artifact.buildId) {
      mismatches.push(
        `manifest scenario_artifact.build_id ${scenario.buildId} does not match artifact ${artifact.buildId}`,
      );
    }
    if (scenario.sha256 !== artifact.sha256) {
      mismatches.push(
        `manifest scenario_artifact.artifact_sha256 ${scenario.sha256} does not match artifact ${artifact.sha256}`,
      );
    }
    for (const key of ["live_graph_verification", "person_2_live_probe"] as const) {
      const record = manifest[key];
      if (isRecord(record) && record.status === "historical") continue;
      const other = pin(key);
      if (!other.buildId || !other.sha256) continue;
      if (other.buildId !== scenario.buildId || other.sha256 !== scenario.sha256) {
        mismatches.push(
          `manifest ${key} identity ${other.buildId}/${other.sha256} does not match ` +
            `scenario_artifact ${scenario.buildId}/${scenario.sha256}`,
        );
      }
    }
  }
  if (options.buildId && options.buildId !== artifact.buildId) {
    mismatches.push(
      `requested build id ${options.buildId} does not match artifact ${artifact.buildId}`,
    );
  }
  if (options.sha256 && options.sha256 !== artifact.sha256) {
    mismatches.push(
      `requested sha256 ${options.sha256} does not match artifact ${artifact.sha256}`,
    );
  }

  const matchesPinned = mismatches.length === 0;
  return {
    pinnedBuildId: scenario.buildId,
    pinnedSha256: scenario.sha256,
    actualBuildId: artifact.buildId,
    actualSha256: artifact.sha256,
    matchesPinned,
    provisional: !matchesPinned && options.provisional,
    mismatches,
  };
}

function verifyManifest(
  checker: Checker,
  manifestValue: unknown,
  scenarios: readonly Scenario[],
): void {
  const manifest = requireRecord(manifestValue, "manifest");
  const status = typeof manifest.status === "string" ? manifest.status : undefined;
  const annotators = Array.isArray(manifest.annotators) ? manifest.annotators : [];

  const live = isRecord(manifest.live_graph_verification)
    ? manifest.live_graph_verification
    : undefined;
  const scenarioArtifact = isRecord(manifest.scenario_artifact) ? manifest.scenario_artifact : live;

  if (status === "manually_reviewed") {
    if (annotators.length === 0) {
      checker.fail("manifest is manually_reviewed but annotators is empty");
    }
    for (const field of ["build_id", "artifact_sha256", "verified_at", "verified_by"] as const) {
      const value = scenarioArtifact?.[field];
      if (typeof value !== "string" || value.length === 0) {
        checker.fail(`manifest is manually_reviewed but scenario_artifact.${field} is empty`);
      }
    }
  } else {
    for (const scenario of scenarios) {
      if (scenario.reviewStatus === "reviewed") {
        checker.fail(
          `scenario ${scenario.scenarioId} is reviewed while manifest status is ${stable(status)}`,
        );
      }
    }
    if (manifest.scoring !== "disabled_until_manual_review") {
      checker.fail(
        `manifest scoring must be disabled while status is ${stable(status)}, got ${stable(manifest.scoring)}`,
      );
    }
  }

  const declaredCounts = isRecord(manifest.counts) ? manifest.counts : {};
  const actualCounts = new Map<string, number>([["total", scenarios.length]]);
  for (const scenario of scenarios) {
    actualCounts.set(scenario.dataStatus, (actualCounts.get(scenario.dataStatus) ?? 0) + 1);
  }
  for (const [key, value] of Object.entries(declaredCounts)) {
    const actual = actualCounts.get(key) ?? 0;
    if (value !== actual) {
      checker.fail(`manifest counts.${key} expected ${actual}, got ${stable(value)}`);
    }
  }

  const partialReview = isRecord(manifest.partial_review) ? manifest.partial_review : undefined;
  const ownerOverride = isRecord(manifest.owner_approval_override)
    ? manifest.owner_approval_override
    : undefined;
  if (ownerOverride?.status === "approved") {
    const approvedScenarioIds = new Set(
      requireArray(
        ownerOverride.approved_scenarios ?? [],
        "manifest.owner_approval_override.approved_scenarios",
      ).map((scenarioId, index) =>
        requireString(scenarioId, `manifest.owner_approval_override.approved_scenarios[${index}]`),
      ),
    );
    const scenarioIds = new Set(scenarios.map((scenario) => scenario.scenarioId));
    for (const scenarioId of approvedScenarioIds) {
      if (!scenarioIds.has(scenarioId)) {
        checker.fail(`owner override references unknown scenario ${scenarioId}`);
      }
    }
    for (const scenario of scenarios) {
      if (scenario.reviewStatus === "reviewed" && !approvedScenarioIds.has(scenario.scenarioId)) {
        checker.fail(`reviewed scenario ${scenario.scenarioId} is absent from the owner override`);
      }
    }
  }
  const artifactEvidence =
    partialReview && isRecord(partialReview.artifact_evidence)
      ? partialReview.artifact_evidence
      : undefined;
  const assertionCount =
    artifactEvidence && isRecord(artifactEvidence.property_assertion_count)
      ? artifactEvidence.property_assertion_count
      : undefined;
  if (assertionCount) {
    const observed = assertionCount.observed;
    if (typeof observed !== "number") {
      checker.fail("manifest property_assertion_count.observed must be a number");
    } else if (observed !== checker.explicitPropertyComparisons) {
      checker.fail(
        `manifest property_assertion_count.observed expected ${checker.explicitPropertyComparisons}, got ${observed}`,
      );
    }
    const initial = assertionCount.initial_observed;
    const added = assertionCount.added_for_full_graph;
    if (typeof initial === "number" && typeof added === "number" && initial + added !== observed) {
      checker.fail(
        `manifest property_assertion_count arithmetic is inconsistent: ${initial} + ${added} != ${stable(observed)}`,
      );
    }
    if (assertionCount.status !== "resolved") {
      checker.fail(
        `manifest property_assertion_count.status must be resolved, got ${stable(assertionCount.status)}`,
      );
    }
  } else {
    checker.warnings.push("manifest has no property_assertion_count record");
  }

  const questions = requireArray(manifest.open_questions ?? [], "manifest.open_questions");
  const questionBlocks = new Map<string, Set<string>>();
  for (const [index, questionValue] of questions.entries()) {
    const question = requireRecord(questionValue, `manifest.open_questions[${index}]`);
    const id = requireString(question.id, `manifest.open_questions[${index}].id`);
    const blocks = requireArray(
      question.blocks ?? [],
      `manifest.open_questions[${index}].blocks`,
    ).map((scenario, blockIndex) =>
      requireString(scenario, `manifest.open_questions[${index}].blocks[${blockIndex}]`),
    );
    questionBlocks.set(id, new Set(blocks));
  }

  const scenarioById = new Map(scenarios.map((scenario) => [scenario.scenarioId, scenario]));
  for (const scenario of scenarios) {
    for (const questionId of scenario.blockedBy) {
      const blocks = questionBlocks.get(questionId);
      if (!blocks) {
        checker.fail(`scenario ${scenario.scenarioId} references unknown question ${questionId}`);
      } else if (!blocks.has(scenario.scenarioId)) {
        checker.fail(
          `question ${questionId} does not list scenario ${scenario.scenarioId} in blocks`,
        );
      }
    }
  }
  for (const [questionId, blocks] of questionBlocks) {
    for (const scenarioId of blocks) {
      const scenario = scenarioById.get(scenarioId);
      if (!scenario) {
        checker.fail(`question ${questionId} blocks unknown scenario ${scenarioId}`);
      } else if (!scenario.blockedBy.includes(questionId)) {
        checker.fail(`scenario ${scenarioId} does not list question ${questionId} in blocked_by`);
      }
    }
  }
}

function countByStatus(scenarios: readonly Scenario[]): Record<string, number> {
  const counts: Record<string, number> = { total: scenarios.length };
  for (const status of [...REAL_STATUSES, ...SYNTHETIC_STATUSES]) counts[status] = 0;
  for (const scenario of scenarios) {
    counts[scenario.dataStatus] = (counts[scenario.dataStatus] ?? 0) + 1;
  }
  return counts;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const artifactPath = resolve(options.artifact);
  const scenarioPath = resolve(options.scenarios);
  const manifestPath = resolve(options.manifest);
  const fixturePath = resolve(options.fixtures);
  const registryPath = resolve(options.registry);

  const artifactText = await readText(artifactPath);
  const artifact = loadArtifact(parseJson(artifactText, artifactPath), artifactText);
  const manifest = parseJson(await readText(manifestPath), manifestPath);
  const identity = verifyArtifactIdentity(manifest, artifact, options);
  if (!identity.matchesPinned && !identity.provisional) {
    const failures = [
      ...identity.mismatches,
      "use --provisional to compare facts against this artifact; that result can never be a pass",
    ];
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            status: "failed",
            artifact: {
              path: artifactPath,
              buildId: artifact.buildId,
              sha256: artifact.sha256,
            },
            identity,
            failures,
            warnings: [],
          },
          null,
          2,
        ),
      );
    } else {
      console.error("Artifact identity does not match the pinned scenario artifact:");
      for (const mismatch of identity.mismatches) console.error(`  - ${mismatch}`);
      console.error(
        "Use --provisional to compare facts against this local artifact; that result can never be a pass.",
      );
    }
    process.exitCode = 1;
    return;
  }

  const registry = loadRegistry(await readText(registryPath), registryPath);
  const scenarios = loadScenarios(await readText(scenarioPath));
  const resolvedSourceReferences = resolveSourceReferences(scenarios, registry);
  const fixtures = parseJson(await readText(fixturePath), fixturePath);

  const checker = new Checker();
  for (const scenario of scenarios) {
    for (const [factIndex, fact] of scenario.verifiedFacts.entries()) {
      const result = verifyFact(checker, scenario, fact, factIndex, artifact);
      if (result.ok && !result.skipped) checker.pass();
    }
  }
  const labels = verifyScenarioLabels(checker, requireRecord(manifest, "manifest"), scenarios);
  verifyFixtures(checker, fixtures, scenarios, artifact);
  verifyManifest(checker, manifest, scenarios);

  const status =
    checker.failures.length > 0 ? "failed" : identity.provisional ? "provisional" : "passed";
  const result = {
    status,
    identity,
    artifact: {
      path: artifactPath,
      schemaVersion: artifact.schemaVersion,
      buildId: artifact.buildId,
      sha256: artifact.sha256,
      nodes: artifact.nodes.length,
      edges: artifact.edges.length,
    },
    dataset: {
      scenarios: scenarios.length,
      registry: registryPath,
      resolvedSourceReferences,
      counts: countByStatus(scenarios),
      verifiedFacts: checker.verifiedFacts,
      verifiedProperties: checker.verifiedProperties,
      explicitPropertyComparisons: checker.explicitPropertyComparisons,
      skippedFacts: checker.skippedFacts,
    },
    labels,
    failures: checker.failures,
    warnings: checker.warnings,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Reasoning scenario verification");
    console.log(`  artifact: ${artifactPath}`);
    console.log(`  schema:   ${artifact.schemaVersion}`);
    console.log(`  buildId:  ${artifact.buildId}`);
    console.log(`  sha256:   ${artifact.sha256}`);
    console.log(
      `  identity: ${identity.matchesPinned ? "PINNED" : `NOT PINNED${identity.provisional ? " (PROVISIONAL)" : ""}`}`,
    );
    console.log(`  graph:    ${artifact.nodes.length} nodes, ${artifact.edges.length} edges`);
    console.log("");
    console.log(
      `  scenarios: ${scenarios.length} (${result.dataset.counts.real_live_verified ?? 0} live-verified, ${result.dataset.counts.real_source_derived_pending_live_verification ?? 0} pending, ${result.dataset.counts.synthetic_fixture ?? 0} synthetic, ${result.dataset.counts.synthetic_llm_output_over_real_evidence ?? 0} synthetic LLM)`,
    );
    console.log(`  registry:  ${registryPath} (${resolvedSourceReferences} reference(s) resolved)`);
    console.log(
      `  verified:  ${checker.verifiedFacts} facts, ${checker.verifiedProperties} properties`,
    );
    console.log(`  explicit:  ${checker.explicitPropertyComparisons} property comparisons`);
    console.log(`  skipped:   ${checker.skippedFacts} non-graph assertions`);
    if (checker.warnings.length > 0) {
      console.log("");
      console.log("  warnings:");
      for (const warning of checker.warnings) console.log(`    - ${warning}`);
    }
    if (checker.failures.length > 0) {
      console.log("");
      console.log("  failures:");
      for (const failure of checker.failures) console.log(`    - ${failure}`);
    }
    console.log("");
    console.log(
      checker.failures.length > 0
        ? "  result: FAIL"
        : identity.provisional
          ? "  result: PROVISIONAL (artifact is not the pinned one)"
          : "  result: PASS",
    );
  }

  if (checker.failures.length > 0 || identity.provisional) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
