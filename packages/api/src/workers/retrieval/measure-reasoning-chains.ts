/**
 * Read-only measurement of the closed-template multi-hop chains.
 *
 *   bun run reasoning:chains:measure
 *   bun run reasoning:chains:measure -- --out <path>
 *
 * The worker reads the gold dataset in `tooling/rules/eval/reasoning-chains`,
 * executes every scenario against the live Neo4j instance with the bounded beam
 * executor, and writes a JSON report plus a Markdown table. It never writes to
 * Neo4j and never changes the dataset.
 *
 * A run is only meaningful when the artifact identity in the manifest matches
 * the artifact on disk and the live graph declares the same buildId. Both are
 * checked before the first query.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { isRecord } from "@repo/contracts";
import {
  evaluateChainExecution,
  executeReasoningChain,
  planReasoningChain,
  summarizeChainEvaluations,
  type ChainEvaluationSummary,
  type ChainGoldScenario,
  type ChainIntent,
  type ChainScenarioEvaluation,
  type ChainStepDiagnostics,
  type NormalizedChainBudget,
} from "@repo/modules/retrieval";

import { createNeo4jChainStepReader } from "../../adapters/retrieval/graph-chain";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../../adapters/retrieval/neo4j-http";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_MANIFEST = "tooling/rules/eval/reasoning-chains/manifest.json";
const DEFAULT_DATASET = "tooling/rules/eval/reasoning-chains/chains.jsonl";
const DEFAULT_OUT_DIR = "tooling/rules/eval/reasoning-chains/results";

interface Options {
  readonly artifact: string;
  readonly manifest: string;
  readonly dataset: string;
  readonly out?: string;
  readonly json: boolean;
  readonly help: boolean;
}

interface ScenarioRow extends ChainGoldScenario {
  readonly title: string;
  readonly targetLabel: string;
}

interface ArtifactIdentity {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly sha256: string;
}

interface ScenarioMeasurement extends ChainScenarioEvaluation {
  readonly title: string;
  readonly durationMs: number;
  readonly steps: readonly ChainStepDiagnostics[];
  readonly reasonCodes: readonly string[];
}

interface DepthDuration {
  readonly depth: number;
  readonly scenarios: number;
  readonly medianMs: number;
  readonly maxMs: number;
}

interface MeasurementReport {
  readonly reportVersion: "reasoning-chains-measurement-v1";
  readonly generatedAt: string;
  readonly dataset: {
    readonly id: string;
    readonly sha256: string;
    readonly scenarios: number;
  };
  readonly artifact: ArtifactIdentity;
  readonly liveGraph: { readonly buildId: string; readonly nodes: number };
  readonly budget: NormalizedChainBudget;
  readonly scenarios: readonly ScenarioMeasurement[];
  readonly summary: ChainEvaluationSummary & {
    readonly durationMsMedian: number;
    readonly durationMsMax: number;
    readonly byDepth: readonly DepthDuration[];
  };
}

function parseArgs(argv: readonly string[]): Options {
  const options = {
    artifact: DEFAULT_ARTIFACT,
    manifest: DEFAULT_MANIFEST,
    dataset: DEFAULT_DATASET,
    out: undefined as string | undefined,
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
    else if (arg === "--manifest") options.manifest = valueAt((index += 1), arg);
    else if (arg === "--dataset") options.dataset = valueAt((index += 1), arg);
    else if (arg === "--out") options.out = valueAt((index += 1), arg);
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }

  return options;
}

function usage(): string {
  return [
    "Measure the closed-template multi-hop chain dataset against live Neo4j.",
    "",
    "Usage:",
    "  bun run reasoning:chains:measure [options]",
    "",
    "Options:",
    `  --artifact <path>  registry-graph.json (default: ${DEFAULT_ARTIFACT})`,
    `  --manifest <path>  manifest.json (default: ${DEFAULT_MANIFEST})`,
    `  --dataset <path>   chains.jsonl (default: ${DEFAULT_DATASET})`,
    `  --out <path>       JSON report path (default: ${DEFAULT_OUT_DIR}/chains-<date>.json)`,
    "  --json             print the report instead of the table",
    "  --help             show this text",
    "",
    "The command needs NEO4J_HTTP_URL, NEO4J_USER and NEO4J_PASSWORD; the root",
    "package script loads .env.local. The Markdown table is written next to the",
    "JSON report.",
  ].join("\n");
}

async function readText(path: string): Promise<string> {
  return readFile(path, "utf8");
}

function requireRecord(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${context} must be an object`);
  return value;
}

function requireString(value: unknown, context: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${context} must be a non-empty string`);
  }
  return value;
}

function artifactIdentity(rawText: string): ArtifactIdentity {
  const root = requireRecord(JSON.parse(rawText), "artifact");
  const schemaVersion = requireString(root.schemaVersion, "artifact.schemaVersion");
  const declared = requireString(root.buildId, "artifact.buildId");
  const nodes = Array.isArray(root.nodes) ? root.nodes : [];
  const edges = Array.isArray(root.edges) ? root.edges : [];
  const canonical = JSON.stringify({ schemaVersion, nodes, edges });
  const computed = createHash("sha256").update(canonical, "utf8").digest("hex");
  if (computed !== declared) {
    throw new Error(`artifact buildId mismatch: declared ${declared}, computed ${computed}`);
  }
  return {
    schemaVersion,
    buildId: declared,
    sha256: createHash("sha256").update(rawText, "utf8").digest("hex"),
  };
}

export interface LiveGraphIdentity {
  readonly buildId: string;
  readonly nodes: number;
}

/**
 * Resolves the live graph identity and refuses anything ambiguous. An empty
 * graph or a second build's published nodes would make every chain number
 * meaningless, so every GraphEntity must declare the pinned artifact buildId.
 */
export function resolveLiveGraphIdentity(
  rows: readonly Readonly<Record<string, unknown>>[],
  artifactBuildId: string,
): LiveGraphIdentity {
  if (rows.length === 0) {
    throw new Error(
      `live Neo4j has no GraphEntity nodes; refusing to measure against an empty graph (artifact ${artifactBuildId})`,
    );
  }
  const groups = rows.map((row) => ({
    buildId: typeof row.buildId === "string" && row.buildId.length > 0 ? row.buildId : "(missing)",
    nodes: typeof row.nodes === "number" ? row.nodes : 0,
  }));
  const unexpected = groups.filter((group) => group.buildId !== artifactBuildId);
  if (unexpected.length > 0) {
    throw new Error(
      `live Neo4j declares buildId ${unexpected
        .map((group) => `${group.buildId} (${group.nodes} nodes)`)
        .join(
          ", ",
        )} which does not match the artifact ${artifactBuildId}; refusing to measure a different graph`,
    );
  }
  return {
    buildId: artifactBuildId,
    nodes: groups.reduce((sum, group) => sum + group.nodes, 0),
  };
}

function loadScenarios(text: string): readonly ScenarioRow[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line, index) => {
      const record = requireRecord(JSON.parse(line), `scenario line ${index + 1}`);
      const intent = requireString(record.intent, `scenario line ${index + 1} intent`);
      return {
        chainId: requireString(record.chain_id, `scenario line ${index + 1} chain_id`),
        title: requireString(record.title, `scenario line ${index + 1} title`),
        intent: intent as ChainIntent,
        startId: requireString(record.start_id, `scenario line ${index + 1} start_id`),
        expectedDepth: typeof record.expected_depth === "number" ? record.expected_depth : -1,
        expectedTargets: Array.isArray(record.expected_targets)
          ? record.expected_targets.map((value, targetIndex) =>
              requireString(value, `scenario line ${index + 1} expected_targets[${targetIndex}]`),
            )
          : [],
        targetLabel: requireString(record.target_label, `scenario line ${index + 1} target_label`),
      };
    });
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[middle]!;
  return (ordered[middle - 1]! + ordered[middle]!) / 2;
}

function depthDurations(scenarios: readonly ScenarioMeasurement[]): readonly DepthDuration[] {
  const byDepth = new Map<number, number[]>();
  for (const scenario of scenarios) {
    const durations = byDepth.get(scenario.depth) ?? [];
    durations.push(scenario.durationMs);
    byDepth.set(scenario.depth, durations);
  }
  return [...byDepth.entries()]
    .sort(([left], [right]) => left - right)
    .map(([depth, durations]) => ({
      depth,
      scenarios: durations.length,
      medianMs: median(durations),
      maxMs: Math.max(...durations),
    }));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function renderMarkdown(report: MeasurementReport, datasetPath: string): string {
  const lines: string[] = [
    "# Reasoning chains — measured result",
    "",
    `- **Generated:** ${report.generatedAt}`,
    `- **Dataset:** \`${datasetPath}\` (${report.dataset.id}, sha256 \`${report.dataset.sha256}\`)`,
    `- **Artifact:** ${report.artifact.schemaVersion} buildId \`${report.artifact.buildId}\` sha256 \`${report.artifact.sha256}\``,
    `- **Live graph:** buildId \`${report.liveGraph.buildId}\` (${report.liveGraph.nodes} GraphEntity nodes)`,
    `- **Budget:** beam ${report.budget.beamWidth}, expansion ${report.budget.expansionLimit}, node budget ${report.budget.maxNodesRead}`,
    "",
    "## Summary",
    "",
    `- **Exact set matches:** ${report.summary.exactMatches}/${report.summary.scenarios}`,
    `- **Micro precision:** ${round(report.summary.microPrecision)}`,
    `- **Micro recall:** ${round(report.summary.microRecall)}`,
    `- **Micro F1:** ${round(report.summary.microF1)}`,
    `- **Truncated scenarios:** ${report.summary.truncatedScenarios}/${report.summary.scenarios}`,
    `- **Duration:** median ${round(report.summary.durationMsMedian)} ms, max ${round(report.summary.durationMsMax)} ms (N=${report.summary.scenarios})`,
    "",
    "## Scenarios",
    "",
    "| Chain | Intent | Depth | Targets (hit / gold) | P | R | F1 | Exact | Truncated | Time |",
    "| ----- | ------ | ----: | -------------------: | -: | -: | -: | :---: | :-------: | ---: |",
  ];

  for (const scenario of report.scenarios) {
    lines.push(
      `| ${scenario.chainId} | ${scenario.intent} | ${scenario.depth} | ${scenario.truePositives.length} / ${scenario.gold.length} | ${round(scenario.precision)} | ${round(scenario.recall)} | ${round(scenario.f1)} | ${scenario.exactMatch ? "yes" : "no"} | ${scenario.truncated ? "yes" : "no"} | ${round(scenario.durationMs)} ms |`,
    );
  }

  lines.push(
    "",
    "## Per-depth duration",
    "",
    "| Depth | Scenarios | Median | Max |",
    "| ----: | --------: | -----: | --: |",
  );
  for (const entry of report.summary.byDepth) {
    lines.push(
      `| ${entry.depth} | ${entry.scenarios} | ${round(entry.medianMs)} ms | ${round(entry.maxMs)} ms |`,
    );
  }

  lines.push("", "## Step diagnostics", "");
  for (const scenario of report.scenarios) {
    const steps = scenario.steps
      .map(
        (step) =>
          `${step.index + 1}.${step.edgeType}/${step.direction} expanded=${step.expanded} kept=${step.kept} dropped=${step.dropped}${step.truncated ? " TRUNCATED" : ""}`,
      )
      .join("; ");
    lines.push(`- **${scenario.chainId}**: ${steps || "no step executed"}`);
  }

  lines.push("", "## Limits", "");
  lines.push(
    "- The dataset is source-derived, not a relevance judgement. Gold targets are the exhaustive set closure of a closed template.",
    "- A truncated run never claims a total; exact-match is still reported because the returned set can equal the gold set even when completeness is unknown.",
    "- Durations are single-run wall-clock measurements on one host; N is the scenario count, not a load test.",
    "",
  );
  return lines.join("\n");
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const [artifactText, manifestText, datasetText, config] = await Promise.all([
    readText(options.artifact),
    readText(options.manifest),
    readText(options.dataset),
    Promise.resolve(neo4jConfigFromEnv(process.env)),
  ]);
  if (!config) {
    throw new Error(
      "Neo4j is not configured; run with --env-file=.env.local and set NEO4J_HTTP_URL, NEO4J_USER, NEO4J_PASSWORD",
    );
  }

  const artifact = artifactIdentity(artifactText);
  const manifest = requireRecord(JSON.parse(manifestText), "manifest");
  const declared = requireRecord(manifest.artifact, "manifest.artifact");
  if (declared.build_id !== artifact.buildId) {
    throw new Error(
      `manifest artifact.build_id ${String(declared.build_id)} does not match artifact ${artifact.buildId}`,
    );
  }
  if (declared.artifact_sha256 !== artifact.sha256) {
    throw new Error(
      `manifest artifact.artifact_sha256 ${String(declared.artifact_sha256)} does not match artifact ${artifact.sha256}`,
    );
  }

  const budgetRecord = requireRecord(manifest.budget, "manifest.budget");
  const budgetInput = {
    beamWidth: Number(budgetRecord.beam_width),
    expansionLimit: Number(budgetRecord.expansion_limit),
    maxNodesRead: Number(budgetRecord.max_nodes_read),
  };

  const scenarios = loadScenarios(datasetText);
  const client = new HttpNeo4jClient({ ...config, timeoutMs: 10_000, maxRetries: 1 });

  const liveRows = await client.query(
    `MATCH (n:GraphEntity)
RETURN n.buildId AS buildId, count(*) AS nodes
ORDER BY nodes DESC`,
  );
  const liveGraph = resolveLiveGraphIdentity(liveRows, artifact.buildId);
  const reader = createNeo4jChainStepReader(client, { buildId: artifact.buildId });

  const measurements: ScenarioMeasurement[] = [];
  for (const scenario of scenarios) {
    const planResult = planReasoningChain({
      intent: scenario.intent,
      startId: scenario.startId,
    });
    if (!planResult.ok) throw new Error(`${scenario.chainId}: ${planResult.message}`);

    const startedAt = performance.now();
    const execution = await executeReasoningChain(planResult.plan, reader, budgetInput);
    const durationMs = performance.now() - startedAt;
    const evaluation = evaluateChainExecution(execution, scenario);
    measurements.push({
      ...evaluation,
      title: scenario.title,
      durationMs,
      steps: execution.diagnostics.steps,
      reasonCodes: execution.diagnostics.reasonCodes,
    });
  }

  const summary = summarizeChainEvaluations(measurements);
  const durations = measurements.map((scenario) => scenario.durationMs);
  const report: MeasurementReport = {
    reportVersion: "reasoning-chains-measurement-v1",
    generatedAt: new Date().toISOString(),
    dataset: {
      id: String(manifest.dataset_id ?? "reasoning-chains-v1"),
      sha256: createHash("sha256").update(datasetText, "utf8").digest("hex"),
      scenarios: scenarios.length,
    },
    artifact,
    liveGraph,
    budget: {
      beamWidth: budgetInput.beamWidth,
      expansionLimit: budgetInput.expansionLimit,
      maxNodesRead: budgetInput.maxNodesRead,
    },
    scenarios: measurements,
    summary: {
      ...summary,
      durationMsMedian: median(durations),
      durationMsMax: durations.length === 0 ? 0 : Math.max(...durations),
      byDepth: depthDurations(measurements),
    },
  };

  const date = report.generatedAt.slice(0, 10);
  const outPath = options.out ?? `${DEFAULT_OUT_DIR}/chains-${date}.json`;
  const markdownPath = outPath.replace(/\.json$/u, ".md");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, renderMarkdown(report, options.dataset), "utf8");

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      `reasoning chains: exact ${summary.exactMatches}/${summary.scenarios}, ` +
        `micro P=${round(summary.microPrecision)} R=${round(summary.microRecall)} ` +
        `F1=${round(summary.microF1)}, truncated ${summary.truncatedScenarios}, ` +
        `median ${round(median(durations))} ms\n`,
    );
    process.stdout.write(`  json: ${outPath}\n  markdown: ${markdownPath}\n`);
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Reasoning chain measurement failed: ${message}`);
    process.exitCode = 1;
  });
}
