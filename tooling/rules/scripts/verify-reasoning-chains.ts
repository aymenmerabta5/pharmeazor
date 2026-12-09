/**
 * Read-only verification of the multi-hop chain dataset against a registry
 * graph artifact.
 *
 *   bun run reasoning:chains:verify
 *   bun run reasoning:chains:verify -- --artifact <path>
 *
 * The verifier never writes and never imports the chain executor. It rebuilds
 * the expected set closure with its own edge walk, so a template or beam bug is
 * not hidden by reusing the implementation under test. It checks:
 *
 * - the artifact identity (canonical buildId and raw sha256) against the
 *   manifest;
 * - every scenario intent, depth, start label and target label;
 * - every gold target exists with the declared label;
 * - the gold set equals the independent closure;
 * - no forbidden target (the seed) appears.
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_DATASET = "tooling/rules/eval/reasoning-chains/chains.jsonl";
const DEFAULT_MANIFEST = "tooling/rules/eval/reasoning-chains/manifest.json";

const INTENTS = {
  other_dossiers_sharing_substance: { depth: 4, targetLabel: "MedicineGroup" },
  other_products_sharing_substance: { depth: 3, targetLabel: "MedicinalProduct" },
  products_sharing_therapeutic_class: { depth: 3, targetLabel: "MedicinalProduct" },
  authorization_holders_of_dossier: { depth: 2, targetLabel: "Organization" },
} as const;

type Intent = keyof typeof INTENTS;

interface Options {
  readonly artifact: string;
  readonly dataset: string;
  readonly manifest: string;
  readonly json: boolean;
  readonly help: boolean;
}

interface ArtifactNode {
  readonly id: string;
  readonly label: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

interface ArtifactEdge {
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly fromLabel?: string;
  readonly toLabel?: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

interface Artifact {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly sha256: string;
  readonly nodes: readonly ArtifactNode[];
  readonly nodeIndex: ReadonlyMap<string, ArtifactNode>;
  readonly edges: readonly ArtifactEdge[];
  readonly outgoing: ReadonlyMap<string, readonly ArtifactEdge[]>;
  readonly incoming: ReadonlyMap<string, readonly ArtifactEdge[]>;
}

interface ChainScenario {
  readonly schemaVersion: number;
  readonly chainId: string;
  readonly title: string;
  readonly intent: Intent;
  readonly startId: string;
  readonly startLabel: string;
  readonly targetLabel: string;
  readonly expectedDepth: number;
  readonly expectedTargets: readonly string[];
  readonly forbiddenTargets: readonly string[];
  readonly goldSemantics: string;
  readonly dataStatus: string;
  readonly reviewStatus: string;
}

interface CheckResult {
  readonly ok: boolean;
  readonly failures: readonly string[];
  readonly warnings: readonly string[];
  readonly scenarios: readonly {
    readonly chainId: string;
    readonly intent: string;
    readonly startId: string;
    readonly depth: number;
    readonly targets: number;
  }[];
  readonly artifact: {
    readonly schemaVersion: string;
    readonly buildId: string;
    readonly sha256: string;
  };
}

function parseArgs(argv: readonly string[]): Options {
  const options = {
    artifact: DEFAULT_ARTIFACT,
    dataset: DEFAULT_DATASET,
    manifest: DEFAULT_MANIFEST,
    json: false,
    help: false,
  };

  function valueAt(index: number, flag: string): string {
    const value = argv[index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    return value;
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--artifact") options.artifact = valueAt((index += 1), arg);
    else if (arg === "--dataset") options.dataset = valueAt((index += 1), arg);
    else if (arg === "--manifest") options.manifest = valueAt((index += 1), arg);
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }

  return options;
}

function usage(): string {
  return [
    "Verify the multi-hop chain dataset against a registry graph artifact.",
    "",
    "Usage:",
    "  bun run reasoning:chains:verify [options]",
    "",
    "Options:",
    `  --artifact <path>  registry-graph.json (default: ${DEFAULT_ARTIFACT})`,
    `  --dataset <path>   chains.jsonl (default: ${DEFAULT_DATASET})`,
    `  --manifest <path>  manifest.json (default: ${DEFAULT_MANIFEST})`,
    "  --json             machine-readable output",
    "  --help             show this text",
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${context} must be an object`);
  return value;
}

function requireString(value: unknown, context: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${context} must be a non-empty string`);
  }
  return value;
}

function requireArray(value: unknown, context: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${context} must be an array`);
  return value;
}

function loadArtifact(rawText: string): Artifact {
  const artifact = requireRecord(JSON.parse(rawText), "artifact");
  const schemaVersion = requireString(artifact.schemaVersion, "artifact.schemaVersion");
  const declaredBuildId = requireString(artifact.buildId, "artifact.buildId");

  const nodes = requireArray(artifact.nodes, "artifact.nodes").map((value, index) => {
    const record = requireRecord(value, `artifact.nodes[${index}]`);
    return {
      id: requireString(record.id, `artifact.nodes[${index}].id`),
      label: requireString(record.label, `artifact.nodes[${index}].label`),
      properties: requireRecord(record.properties, `artifact.nodes[${index}].properties`),
    };
  });
  const edges = requireArray(artifact.edges, "artifact.edges").map((value, index) => {
    const record = requireRecord(value, `artifact.edges[${index}]`);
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

  const outgoing = new Map<string, ArtifactEdge[]>();
  const incoming = new Map<string, ArtifactEdge[]>();
  for (const edge of edges) {
    push(outgoing, edge.from, edge);
    push(incoming, edge.to, edge);
  }

  return {
    schemaVersion,
    buildId: declaredBuildId,
    sha256: createHash("sha256").update(rawText, "utf8").digest("hex"),
    nodes,
    nodeIndex: new Map(nodes.map((node) => [node.id, node])),
    edges,
    outgoing,
    incoming,
  };
}

function push(map: Map<string, ArtifactEdge[]>, key: string, edge: ArtifactEdge): void {
  const existing = map.get(key);
  if (existing) existing.push(edge);
  else map.set(key, [edge]);
}

function loadScenario(line: string, index: number): ChainScenario {
  const record = requireRecord(JSON.parse(line), `scenario line ${index + 1}`);
  const intent = requireString(record.intent, `scenario line ${index + 1} intent`);
  if (!(intent in INTENTS))
    throw new Error(`scenario line ${index + 1} has unknown intent ${intent}`);
  return {
    schemaVersion: typeof record.schema_version === "number" ? record.schema_version : 0,
    chainId: requireString(record.chain_id, `scenario line ${index + 1} chain_id`),
    title: requireString(record.title, `scenario line ${index + 1} title`),
    intent: intent as Intent,
    startId: requireString(record.start_id, `scenario line ${index + 1} start_id`),
    startLabel: requireString(record.start_label, `scenario line ${index + 1} start_label`),
    targetLabel: requireString(record.target_label, `scenario line ${index + 1} target_label`),
    expectedDepth: typeof record.expected_depth === "number" ? record.expected_depth : -1,
    expectedTargets: requireArray(
      record.expected_targets,
      `scenario line ${index + 1} expected_targets`,
    ).map((value, targetIndex) =>
      requireString(value, `scenario line ${index + 1} expected_targets[${targetIndex}]`),
    ),
    forbiddenTargets: requireArray(
      record.forbidden_targets ?? [],
      `scenario line ${index + 1} forbidden_targets`,
    ).map((value, targetIndex) =>
      requireString(value, `scenario line ${index + 1} forbidden_targets[${targetIndex}]`),
    ),
    goldSemantics: requireString(
      record.gold_semantics,
      `scenario line ${index + 1} gold_semantics`,
    ),
    dataStatus: requireString(record.data_status, `scenario line ${index + 1} data_status`),
    reviewStatus: requireString(record.review_status, `scenario line ${index + 1} review_status`),
  };
}

function neighbors(
  artifact: Artifact,
  ids: ReadonlySet<string>,
  type: string,
  direction: "forward" | "reverse",
): Set<string> {
  const result = new Set<string>();
  for (const id of ids) {
    const edges =
      (direction === "forward" ? artifact.outgoing.get(id) : artifact.incoming.get(id)) ?? [];
    for (const edge of edges) {
      if (edge.type !== type) continue;
      result.add(direction === "forward" ? edge.to : edge.from);
    }
  }
  return result;
}

/**
 * Independent set closure for each intent. It follows the same directed
 * patterns as the closed templates, but it enumerates sets, not paths, and it
 * does not import the planner or the executor.
 */
function closure(artifact: Artifact, intent: Intent, startId: string): readonly string[] {
  const start = artifact.nodeIndex.get(startId);
  if (!start) throw new Error(`start node ${startId} is absent from the artifact`);

  const products = neighbors(artifact, new Set([startId]), "HAS_PRODUCT", "forward");
  if (intent === "authorization_holders_of_dossier") {
    return sorted(neighbors(artifact, products, "AUTHORIZATION_HOLDER", "forward"));
  }

  const substances = new Set<string>();
  for (const product of products) {
    for (const substance of neighbors(
      artifact,
      new Set([product]),
      "CONTAINS_SUBSTANCE",
      "forward",
    )) {
      substances.add(substance);
    }
  }

  const containingProducts = neighbors(artifact, substances, "CONTAINS_SUBSTANCE", "reverse");

  if (intent === "other_products_sharing_substance") {
    return sorted([...containingProducts].filter((product) => !products.has(product)));
  }

  if (intent === "other_dossiers_sharing_substance") {
    const dossiers = neighbors(artifact, containingProducts, "HAS_PRODUCT", "reverse");
    return sorted([...dossiers].filter((dossier) => dossier !== startId));
  }

  const classes = new Set<string>();
  for (const product of products) {
    for (const therapeuticClass of neighbors(
      artifact,
      new Set([product]),
      "CLASSIFIED_AS",
      "forward",
    )) {
      classes.add(therapeuticClass);
    }
  }
  const classProducts = neighbors(artifact, classes, "CLASSIFIED_AS", "reverse");
  return sorted([...classProducts].filter((product) => !products.has(product)));
}

function sorted(values: Iterable<string>): readonly string[] {
  return [...new Set(values)].sort();
}

function check(
  artifact: Artifact,
  manifest: Record<string, unknown>,
  scenarios: readonly ChainScenario[],
): CheckResult {
  const failures: string[] = [];
  const warnings: string[] = [];

  const declared = requireRecord(manifest.artifact, "manifest.artifact");
  if (declared.build_id !== artifact.buildId) {
    failures.push(
      `manifest artifact.build_id ${String(declared.build_id)} does not match artifact ${artifact.buildId}`,
    );
  }
  if (declared.artifact_sha256 !== artifact.sha256) {
    failures.push(
      `manifest artifact.artifact_sha256 ${String(declared.artifact_sha256)} does not match artifact ${artifact.sha256}`,
    );
  }
  if (manifest.dataset_id !== "reasoning-chains-v1") {
    failures.push(`manifest dataset_id must be reasoning-chains-v1`);
  }

  const seen = new Set<string>();
  for (const scenario of scenarios) {
    if (seen.has(scenario.chainId)) failures.push(`duplicate chain_id ${scenario.chainId}`);
    seen.add(scenario.chainId);

    const contract = INTENTS[scenario.intent];
    if (scenario.expectedDepth !== contract.depth) {
      failures.push(
        `${scenario.chainId} declares depth ${scenario.expectedDepth}, contract is ${contract.depth}`,
      );
    }
    if (scenario.targetLabel !== contract.targetLabel) {
      failures.push(
        `${scenario.chainId} declares target ${scenario.targetLabel}, contract is ${contract.targetLabel}`,
      );
    }

    const start = artifact.nodeIndex.get(scenario.startId);
    if (!start) {
      failures.push(`${scenario.chainId} start ${scenario.startId} is absent from the artifact`);
      continue;
    }
    if (start.label !== scenario.startLabel) {
      failures.push(
        `${scenario.chainId} start ${scenario.startId} is ${start.label}, dataset says ${scenario.startLabel}`,
      );
    }

    for (const target of scenario.expectedTargets) {
      const node = artifact.nodeIndex.get(target);
      if (!node) {
        failures.push(`${scenario.chainId} target ${target} is absent from the artifact`);
        continue;
      }
      if (node.label !== scenario.targetLabel) {
        failures.push(
          `${scenario.chainId} target ${target} is ${node.label}, expected ${scenario.targetLabel}`,
        );
      }
    }
    for (const forbidden of scenario.forbiddenTargets) {
      if (scenario.expectedTargets.includes(forbidden)) {
        failures.push(`${scenario.chainId} lists forbidden target ${forbidden} in the gold set`);
      }
    }

    let computed: readonly string[];
    try {
      computed = closure(artifact, scenario.intent, scenario.startId);
    } catch (error) {
      failures.push(
        `${scenario.chainId} closure failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }
    const gold = sorted(scenario.expectedTargets);
    const missing = computed.filter((id) => !gold.includes(id));
    const extra = gold.filter((id) => !computed.includes(id));
    if (missing.length > 0) {
      failures.push(
        `${scenario.chainId} gold is missing ${missing.length} closure target(s): ${missing.slice(0, 8).join(", ")}`,
      );
    }
    if (extra.length > 0) {
      failures.push(
        `${scenario.chainId} gold has ${extra.length} target(s) outside the closure: ${extra.slice(0, 8).join(", ")}`,
      );
    }
    if (scenario.goldSemantics.trim().length < 20) {
      warnings.push(`${scenario.chainId} gold_semantics is too short to be auditable`);
    }
  }

  if (scenarios.length === 0) failures.push("dataset contains no scenarios");
  if (!scenarios.some((scenario) => scenario.expectedTargets.length > 0)) {
    warnings.push("dataset has no positive scenario: only empty closures are measured");
  }

  return {
    ok: failures.length === 0,
    failures,
    warnings,
    scenarios: scenarios.map((scenario) => ({
      chainId: scenario.chainId,
      intent: scenario.intent,
      startId: scenario.startId,
      depth: scenario.expectedDepth,
      targets: scenario.expectedTargets.length,
    })),
    artifact: {
      schemaVersion: artifact.schemaVersion,
      buildId: artifact.buildId,
      sha256: artifact.sha256,
    },
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const [artifactText, datasetText, manifestText] = await Promise.all([
    readText(options.artifact),
    readText(options.dataset),
    readText(options.manifest),
  ]);
  const artifact = loadArtifact(artifactText);
  const manifest = requireRecord(JSON.parse(manifestText), "manifest");
  const scenarios = datasetText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(loadScenario);
  const result = check(artifact, manifest, scenarios);

  const output = {
    ok: result.ok,
    artifact: result.artifact,
    scenarios: result.scenarios,
    failures: result.failures,
    warnings: result.warnings,
  };
  if (options.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log("REASONING CHAINS — dataset verification");
    console.log(`  artifact: ${result.artifact.schemaVersion} ${result.artifact.buildId}`);
    console.log(`  sha256:   ${result.artifact.sha256}`);
    console.log(`  scenarios: ${result.scenarios.length}`);
    for (const scenario of result.scenarios) {
      console.log(
        `    ${scenario.chainId}  ${scenario.depth}-hop  ${scenario.intent}  ${scenario.targets} target(s)`,
      );
    }
    if (result.warnings.length > 0) {
      console.log("");
      for (const warning of result.warnings) console.log(`  warning: ${warning}`);
    }
    if (!result.ok) {
      console.log("");
      for (const failure of result.failures) console.log(`  FAIL: ${failure}`);
    }
    console.log("");
    console.log(result.ok ? "  OK: gold sets equal the independent closure." : "  FAILED.");
  }

  if (!result.ok) process.exitCode = 1;
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
