/**
 * Measure the register-name resolver against the committed name fixture.
 *
 *   bun run names:measure
 *   bun run names:measure -- --out tooling/rules/eval/names/results/names-<date>.json
 *   bun run names:measure -- --assert
 *
 * The worker builds a `NameIndexEntry[]` from the published registry graph,
 * resolves every query in `names.jsonl`, compares the result with the
 * independent fixture, and writes a JSON report plus a Markdown table.
 *
 * It also runs a naive `exact-fold` baseline over the same artifact: lower-case
 * and accent folding, strength and form words stripped, compact comparison, no
 * salt folding, no qualifier stripping, no fuzzy matching. The gap between the
 * two rows is the measured contribution of the staged resolver.
 *
 * The equivalence samples are checked with `findEquivalentProducts`. A sample
 * matches only when the returned product-id set equals the committed closure.
 *
 * `--assert` fails on a threshold breach. `names:verify` remains the offline
 * fixture check; this worker is the measured run.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { isRecord } from "@repo/contracts";
import {
  NAME_RESOLUTION_VERSION,
  findEquivalentProducts,
  groupEquivalentProducts,
  resolveMedicineName,
  strengthSignature,
  type NameIndexEntry,
  type NameMatchBasis,
  type NameResolutionResult,
  type NameVerdict,
} from "@repo/modules/retrieval";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_DATASET = "tooling/rules/eval/names/names.jsonl";
const DEFAULT_EQUIVALENCE = "tooling/rules/eval/names/equivalence.json";
const DEFAULT_MANIFEST = "tooling/rules/eval/names/manifest.json";
const DEFAULT_OUT_DIR = "tooling/rules/eval/names/results";

interface Options {
  readonly artifact: string;
  readonly dataset: string;
  readonly equivalence: string;
  readonly manifest: string;
  readonly out?: string;
  readonly json: boolean;
  readonly assert: boolean;
  readonly help: boolean;
}

interface ArtifactNode {
  readonly id: string;
  readonly label: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

interface ArtifactIdentity {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly sha256: string;
  readonly nodes: number;
}

interface NameCase {
  readonly caseId: string;
  readonly category: string;
  readonly query: string;
  readonly expectVerdict: NameVerdict;
  readonly expectedIds: readonly string[];
  readonly expectedGroups: readonly string[];
  readonly expectAllIds: boolean;
  readonly note: string;
}

interface EquivalenceSample {
  readonly productId: string;
  readonly brand: string;
  readonly why: string;
  readonly expectedIds: readonly string[];
}

interface BaselineResult {
  readonly ids: readonly string[];
  readonly verdict: NameVerdict;
}

interface CaseMeasurement {
  readonly caseId: string;
  readonly category: string;
  readonly query: string;
  readonly expectVerdict: NameVerdict;
  readonly verdict: NameVerdict;
  readonly verdictCorrect: boolean;
  readonly expectedIds: readonly string[];
  readonly candidateIds: readonly string[];
  readonly topIds: readonly string[];
  readonly top1Hit: boolean | null;
  readonly top3Recall: number | null;
  readonly topKPrecision: number | null;
  readonly exactSet: boolean | null;
  readonly allExpectedFound: boolean;
  readonly silentResolution: boolean;
  readonly falseResolution: boolean;
  readonly fuzzyBasis: boolean;
  readonly nearMatches: readonly string[];
  readonly basis: NameMatchBasis | null;
  readonly durationMs: number;
  readonly baseline: {
    readonly verdict: NameVerdict;
    readonly verdictCorrect: boolean;
    readonly ids: readonly string[];
    readonly top1Hit: boolean | null;
    readonly top3Recall: number | null;
    readonly topKPrecision: number | null;
    readonly exactSet: boolean | null;
  };
}

interface MetricBlock {
  readonly cases: number;
  readonly verdictAccuracy: number;
  readonly top1Accuracy: number | null;
  readonly top3Recall: number | null;
  readonly topKPrecision: number | null;
  readonly exactSetRate: number | null;
  readonly silentResolutions: number;
  readonly falseResolutions: number;
}

interface CategoryBlock extends MetricBlock {
  readonly category: string;
}

interface EquivalenceMeasurement {
  readonly productId: string;
  readonly brand: string;
  readonly why: string;
  readonly expected: number;
  readonly returned: number;
  readonly truePositives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly exact: boolean;
  readonly extraIds: readonly string[];
  readonly missingIds: readonly string[];
}

interface EquivalenceSummary {
  readonly samples: number;
  readonly exactMatches: number;
  readonly microPrecision: number;
  readonly microRecall: number;
  readonly microF1: number;
  readonly macroF1: number;
  readonly resolverGroups: number;
}

interface Thresholds {
  readonly min_top1_accuracy?: number;
  readonly min_top3_recall?: number;
  readonly min_topk_precision?: number;
  readonly min_verdict_accuracy?: number;
  readonly min_exact_set_rate?: number;
  readonly max_silent_resolutions?: number;
  readonly max_false_resolutions?: number;
  readonly min_equivalence_exact_matches?: number;
}

interface MeasurementReport {
  readonly reportVersion: "register-names-measurement-v1";
  readonly generatedAt: string;
  readonly resolverVersion: string;
  readonly dataset: { readonly id: string; readonly sha256: string; readonly cases: number };
  readonly artifact: ArtifactIdentity;
  readonly index: {
    readonly entries: number;
    readonly products: number;
    readonly substances: number;
    readonly classes: number;
    readonly dossiers: number;
    readonly organizations: number;
  };
  readonly settings: {
    readonly candidateLimit: number;
    readonly maxEditDistance: number;
    readonly topK: number;
    readonly fuzzy: boolean;
  };
  readonly summary: MetricBlock & {
    readonly latencyMs: { readonly median: number; readonly p95: number; readonly max: number };
    readonly ambiguityFlagRate: number;
    readonly typoRecoveryRate: number;
    readonly conflictFlagRate: number;
    readonly fuzzyCorrections: number;
    readonly nearMatchCases: number;
  };
  readonly baseline: MetricBlock;
  readonly categories: readonly CategoryBlock[];
  readonly cases: readonly CaseMeasurement[];
  readonly equivalence: EquivalenceSummary;
  readonly equivalenceSamples: readonly EquivalenceMeasurement[];
  readonly thresholds: Thresholds;
  readonly thresholdFailures: readonly string[];
}

function parseArgs(argv: readonly string[]): Options {
  const options = {
    artifact: DEFAULT_ARTIFACT,
    dataset: DEFAULT_DATASET,
    equivalence: DEFAULT_EQUIVALENCE,
    manifest: DEFAULT_MANIFEST,
    out: undefined as string | undefined,
    json: false,
    assert: false,
    help: false,
  };
  const valueAt = (index: number, flag: string): string => {
    const value = argv[index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--artifact") options.artifact = valueAt((index += 1), arg);
    else if (arg === "--dataset") options.dataset = valueAt((index += 1), arg);
    else if (arg === "--equivalence") options.equivalence = valueAt((index += 1), arg);
    else if (arg === "--manifest") options.manifest = valueAt((index += 1), arg);
    else if (arg === "--out") options.out = valueAt((index += 1), arg);
    else if (arg === "--json") options.json = true;
    else if (arg === "--assert") options.assert = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function usage(): string {
  return [
    "Measure the register-name resolver against the committed name fixture.",
    "",
    "Usage:",
    "  bun run names:measure [options]",
    "",
    "Options:",
    `  --artifact <path>     registry-graph.json (default: ${DEFAULT_ARTIFACT})`,
    `  --dataset <path>      names.jsonl (default: ${DEFAULT_DATASET})`,
    `  --equivalence <path>  equivalence.json (default: ${DEFAULT_EQUIVALENCE})`,
    `  --manifest <path>     manifest.json (default: ${DEFAULT_MANIFEST})`,
    `  --out <path>          JSON report path (default: ${DEFAULT_OUT_DIR}/names-<date>.json)`,
    "  --json                print the report instead of the table",
    "  --assert              exit 1 when a manifest threshold fails",
    "  --help                show this text",
    "",
    "The Markdown table is written next to the JSON report.",
  ].join("\n");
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

function textProperty(node: ArtifactNode, key: string): string {
  const value = node.properties[key];
  return typeof value === "string" ? value.trim() : "";
}

function fold(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function compact(value: string): string {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function baseBeforeParenthesis(value: string): string {
  const index = value.indexOf("(");
  return index > 0 ? value.slice(0, index).trim() : value;
}

function buildIndex(artifactText: string): {
  readonly entries: readonly NameIndexEntry[];
  readonly identity: ArtifactIdentity;
} {
  const root = requireRecord(JSON.parse(artifactText), "artifact");
  const schemaVersion = requireString(root.schemaVersion, "artifact.schemaVersion");
  const declared = requireString(root.buildId, "artifact.buildId");
  const rawNodes = root.nodes;
  if (!Array.isArray(rawNodes)) throw new Error("artifact.nodes must be an array");
  const rawEdges = root.edges;
  if (!Array.isArray(rawEdges)) throw new Error("artifact.edges must be an array");
  const nodes = rawNodes.map((value, index) => {
    const record = requireRecord(value, `artifact.nodes[${index}]`);
    return {
      id: requireString(record.id, `artifact.nodes[${index}].id`),
      label: requireString(record.label, `artifact.nodes[${index}].label`),
      properties: requireRecord(record.properties, `artifact.nodes[${index}].properties`),
    } as ArtifactNode;
  });
  const canonical = JSON.stringify({ schemaVersion, nodes, edges: rawEdges });
  const computed = createHash("sha256").update(canonical, "utf8").digest("hex");
  if (computed !== declared) {
    throw new Error(`artifact buildId mismatch: declared ${declared}, computed ${computed}`);
  }

  const entries: NameIndexEntry[] = [];
  for (const node of nodes) {
    if (node.label === "MedicinalProduct") {
      if (node.properties.inScope !== true) continue;
      if (node.properties.registrationStatus !== "registered") continue;
      const brand = textProperty(node, "brand");
      if (brand.length === 0) continue;
      const registrationNumber = textProperty(node, "registrationNumber");
      const aliases = [...new Set([brand, registrationNumber].filter((value) => value.length > 0))];
      const dci = textProperty(node, "dci");
      entries.push({
        id: node.id,
        kind: "product",
        label: brand,
        aliases,
        dosage: textProperty(node, "dosage"),
        form: textProperty(node, "form"),
        substances: dci.length > 0 ? [dci] : [],
      });
      continue;
    }
    if (node.label === "Substance") {
      const label = textProperty(node, "dci") || textProperty(node, "label");
      if (label.length === 0) continue;
      entries.push({ id: node.id, kind: "substance", label, aliases: [label] });
      continue;
    }
    if (node.label === "TherapeuticClass") {
      const code = textProperty(node, "code");
      const name = textProperty(node, "label");
      if (code.length === 0) continue;
      entries.push({
        id: node.id,
        kind: "class",
        label: code,
        aliases: [...new Set([code, name].filter((value) => value.length > 0))],
      });
      continue;
    }
    if (node.label === "MedicineGroup") {
      const label = textProperty(node, "label");
      if (label.length === 0) continue;
      const medicineId = textProperty(node, "medicineId");
      const aliases = new Set<string>([label, baseBeforeParenthesis(label), medicineId]);
      entries.push({
        id: node.id,
        kind: "dossier",
        label,
        aliases: [...aliases].filter((value) => value.length > 0),
      });
      continue;
    }
    if (node.label === "Organization") {
      const label = textProperty(node, "name") || textProperty(node, "label");
      if (label.length === 0) continue;
      entries.push({ id: node.id, kind: "organization", label, aliases: [label] });
    }
  }

  return {
    entries,
    identity: {
      schemaVersion,
      buildId: declared,
      sha256: createHash("sha256").update(artifactText, "utf8").digest("hex"),
      nodes: nodes.length,
    },
  };
}

function loadCases(text: string): readonly NameCase[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line, index) => {
      const record = requireRecord(JSON.parse(line), `names.jsonl:${index + 1}`);
      const category = requireString(record.category, `names.jsonl:${index + 1}.category`);
      const verdict = requireString(record.expect_verdict, `names.jsonl:${index + 1}.verdict`);
      if (verdict !== "resolved" && verdict !== "ambiguous" && verdict !== "not_found") {
        throw new Error(`names.jsonl:${index + 1}.expect_verdict is not a verdict`);
      }
      return {
        caseId: requireString(record.case_id, `names.jsonl:${index + 1}.case_id`),
        category,
        query: requireString(record.query, `names.jsonl:${index + 1}.query`),
        expectVerdict: verdict,
        expectedIds: Array.isArray(record.expected_ids)
          ? record.expected_ids.map((value, idIndex) =>
              requireString(value, `names.jsonl:${index + 1}.expected_ids[${idIndex}]`),
            )
          : [],
        expectedGroups: Array.isArray(record.expected_groups)
          ? record.expected_groups.map((value) => {
              const group = requireRecord(value, `names.jsonl:${index + 1}.expected_groups[]`);
              return requireString(group.label, "expected_groups[].label");
            })
          : [],
        expectAllIds: record.expect_all_ids === true,
        note: typeof record.note === "string" ? record.note : "",
      };
    });
}

function loadEquivalence(text: string): readonly EquivalenceSample[] {
  const root = requireRecord(JSON.parse(text), "equivalence");
  const samples = root.samples;
  if (!Array.isArray(samples)) throw new Error("equivalence.samples must be an array");
  return samples.map((value, index) => {
    const record = requireRecord(value, `equivalence.samples[${index}]`);
    return {
      productId: requireString(record.product_id, `equivalence.samples[${index}].product_id`),
      brand: requireString(record.brand, `equivalence.samples[${index}].brand`),
      why: typeof record.why === "string" ? record.why : "",
      expectedIds: Array.isArray(record.expected_ids)
        ? record.expected_ids.map((id, idIndex) =>
            requireString(id, `equivalence.samples[${index}].expected_ids[${idIndex}]`),
          )
        : [],
    };
  });
}

function overlap(candidate: readonly string[], expected: readonly string[]): number {
  const expectedSet = new Set(expected);
  return candidate.filter((id) => expectedSet.has(id)).length;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function evaluateCase(
  item: NameCase,
  result: NameResolutionResult,
  baseline: BaselineResult,
  durationMs: number,
  topK: number,
): CaseMeasurement {
  const candidateIds = result.candidates.map((candidate) => candidate.id);
  const topIds = candidateIds.slice(0, topK);
  const expectedSet = new Set(item.expectedIds);
  const top1Hit =
    item.expectedIds.length === 0
      ? null
      : candidateIds.length > 0 && expectedSet.has(candidateIds[0]!);
  const top3Recall =
    item.expectedIds.length === 0
      ? null
      : overlap(topIds, item.expectedIds) / item.expectedIds.length;
  const topKPrecision =
    item.expectedIds.length === 0 || topIds.length === 0
      ? null
      : overlap(topIds, item.expectedIds) / topIds.length;
  const allExpectedFound = item.expectedIds.every((id) => candidateIds.includes(id));
  const exactSet = item.expectAllIds
    ? [...candidateIds].sort().join("|") === [...item.expectedIds].sort().join("|")
    : null;
  const baselineTop1 =
    item.expectedIds.length === 0
      ? null
      : baseline.ids.length > 0 && expectedSet.has(baseline.ids[0]!);
  const baselineTopIds = baseline.ids.slice(0, topK);
  const baselineTop3 =
    item.expectedIds.length === 0
      ? null
      : overlap(baselineTopIds, item.expectedIds) / item.expectedIds.length;
  const baselineTopPrecision =
    item.expectedIds.length === 0 || baselineTopIds.length === 0
      ? null
      : overlap(baselineTopIds, item.expectedIds) / baselineTopIds.length;
  const baselineExact = item.expectAllIds
    ? [...baseline.ids].sort().join("|") === [...item.expectedIds].sort().join("|")
    : null;

  return {
    caseId: item.caseId,
    category: item.category,
    query: item.query,
    expectVerdict: item.expectVerdict,
    verdict: result.verdict,
    verdictCorrect: result.verdict === item.expectVerdict,
    expectedIds: item.expectedIds,
    candidateIds,
    topIds,
    top1Hit,
    top3Recall,
    topKPrecision,
    exactSet,
    allExpectedFound,
    silentResolution: item.expectVerdict !== "resolved" && result.verdict === "resolved",
    falseResolution: item.expectVerdict === "not_found" && result.verdict !== "not_found",
    fuzzyBasis: result.candidates.some((candidate) => candidate.matchBasis === "fuzzy"),
    nearMatches: result.nearMatches.map((candidate) => candidate.id),
    basis: result.candidates[0]?.matchBasis ?? null,
    durationMs,
    baseline: {
      verdict: baseline.verdict,
      verdictCorrect: baseline.verdict === item.expectVerdict,
      ids: baseline.ids,
      top1Hit: baselineTop1,
      top3Recall: baselineTop3,
      topKPrecision: baselineTopPrecision,
      exactSet: baselineExact,
    },
  };
}

function metricBlock(
  cases: readonly CaseMeasurement[],
  source: "resolver" | "baseline",
): MetricBlock {
  const withExpected = cases.filter((item) => item.expectedIds.length > 0);
  const exactCases = cases.filter((item) => item.exactSet !== null);
  const top1 = (item: CaseMeasurement): boolean | null =>
    source === "resolver" ? item.top1Hit : item.baseline.top1Hit;
  const top3 = (item: CaseMeasurement): number | null =>
    source === "resolver" ? item.top3Recall : item.baseline.top3Recall;
  const topPrecision = (item: CaseMeasurement): number | null =>
    source === "resolver" ? item.topKPrecision : item.baseline.topKPrecision;
  const exact = (item: CaseMeasurement): boolean | null =>
    source === "resolver" ? item.exactSet : item.baseline.exactSet;
  const verdictCorrect = (item: CaseMeasurement): boolean =>
    source === "resolver" ? item.verdictCorrect : item.baseline.verdictCorrect;
  const expectedNotResolved = cases.filter((item) => item.expectVerdict !== "resolved");
  const expectedNotFound = cases.filter((item) => item.expectVerdict === "not_found");

  return {
    cases: cases.length,
    verdictAccuracy: ratio(cases.filter(verdictCorrect).length, cases.length),
    top1Accuracy:
      withExpected.length === 0
        ? null
        : ratio(withExpected.filter((item) => top1(item) === true).length, withExpected.length),
    top3Recall:
      withExpected.length === 0
        ? null
        : withExpected.reduce((sum, item) => sum + (top3(item) ?? 0), 0) / withExpected.length,
    topKPrecision:
      withExpected.length === 0
        ? null
        : withExpected.reduce((sum, item) => sum + (topPrecision(item) ?? 0), 0) /
          withExpected.length,
    exactSetRate:
      exactCases.length === 0
        ? null
        : ratio(exactCases.filter((item) => exact(item) === true).length, exactCases.length),
    silentResolutions:
      source === "resolver"
        ? expectedNotResolved.filter((item) => item.verdict === "resolved").length
        : 0,
    falseResolutions:
      source === "resolver"
        ? expectedNotFound.filter((item) => item.verdict !== "not_found").length
        : 0,
  };
}

const FORM_WORDS: ReadonlySet<string> = new Set([
  "comprime",
  "comprimes",
  "pellicule",
  "pellicules",
  "secable",
  "secables",
  "dispersible",
  "gelule",
  "gelules",
  "suspension",
  "buvable",
  "buv",
  "solution",
  "dermique",
  "collyre",
  "injectable",
  "inj",
  "im",
  "iv",
  "poudre",
  "pdre",
  "sachet",
  "dose",
  "suppositoire",
  "suppo",
  "creme",
  "pommade",
  "gel",
  "sirop",
  "granule",
  "spray",
  "patch",
  "perfusion",
  "gastro",
  "resistants",
  "resistant",
  "enrobe",
  "enrobes",
  "lp",
]);

const STRENGTH_PATTERN =
  /\d+(?:[.,]\d+)?\s*(?:mcg|mui|miu|mg|ml|cl|kg|ui|iu|µg|ug|g|l|%)(?:\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?(?:mcg|mui|miu|mg|ml|cl|kg|ui|iu|µg|ug|g|l|%))*/giu;
const ATC_PATTERN = /^[A-Z]\d{2}[A-Z]{2}\d{2}$/u;
const REGISTRATION_PATTERN = /\d{2,4}\s*\/\s*\d{2}\s*[A-Z]/u;

/**
 * Naive baseline: fold case and accents, drop strength tokens and form words,
 * compact, compare with a compact label. It knows ATC codes and registration
 * numbers because those are structured identifiers, not names.
 */
function baselineResolve(query: string, entries: readonly NameIndexEntry[]): BaselineResult {
  const trimmed = query.trim();
  const upper = trimmed.toUpperCase();
  if (ATC_PATTERN.test(upper)) {
    const ids = entries
      .filter((entry) => entry.kind === "class" && entry.label.toUpperCase() === upper)
      .map((entry) => entry.id);
    return {
      ids: ids.sort(),
      verdict: ids.length === 0 ? "not_found" : ids.length === 1 ? "resolved" : "ambiguous",
    };
  }
  if (REGISTRATION_PATTERN.test(trimmed)) {
    const target = fold(trimmed);
    const ids = entries
      .filter(
        (entry) =>
          entry.kind === "product" && entry.aliases.some((alias) => fold(alias) === target),
      )
      .map((entry) => entry.id);
    return {
      ids: ids.sort(),
      verdict: ids.length === 0 ? "not_found" : ids.length === 1 ? "resolved" : "ambiguous",
    };
  }

  const fragments = [...trimmed.matchAll(STRENGTH_PATTERN)].map((match) => match[0]);
  const strengths = fragments.map((fragment) => strengthSignature(fragment)[0] ?? "");
  let name = trimmed;
  for (const fragment of fragments) name = name.replace(fragment, " ");
  const words = fold(name)
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 0 && !FORM_WORDS.has(word));
  const target = words.join("");
  if (target.length === 0) return { ids: [], verdict: "not_found" };

  const ids = entries
    .filter((entry) => {
      if (compact(entry.label) === target) return true;
      if (entry.kind === "dossier" && compact(baseBeforeParenthesis(entry.label)) === target) {
        return true;
      }
      return false;
    })
    .filter((entry) => {
      if (entry.kind !== "product" || strengths.length === 0) return true;
      const signature = strengthSignature(entry.dosage ?? "");
      return (
        signature.length >= strengths.length &&
        strengths.every((strength, index) => signature[index] === strength)
      );
    })
    .map((entry) => entry.id)
    .sort();

  return {
    ids,
    verdict: ids.length === 0 ? "not_found" : ids.length === 1 ? "resolved" : "ambiguous",
  };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[middle]!;
  return (ordered[middle - 1]! + ordered[middle]!) / 2;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  const index = Math.min(ordered.length - 1, Math.max(0, Math.ceil(fraction * ordered.length) - 1));
  return ordered[index]!;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${round(value * 100)}%`;
}

function categoryBlocks(cases: readonly CaseMeasurement[]): readonly CategoryBlock[] {
  const categories = [...new Set(cases.map((item) => item.category))].sort();
  return categories.map((category) => ({
    category,
    ...metricBlock(
      cases.filter((item) => item.category === category),
      "resolver",
    ),
  }));
}

function evaluateEquivalence(
  samples: readonly EquivalenceSample[],
  entries: readonly NameIndexEntry[],
): { summary: EquivalenceSummary; measurements: readonly EquivalenceMeasurement[] } {
  const measurements = samples.map((sample): EquivalenceMeasurement => {
    const group = findEquivalentProducts(sample.productId, entries);
    const returned = group?.productIds ?? [];
    const expected = sample.expectedIds;
    const truePositives = overlap(returned, expected);
    const precision = ratio(truePositives, returned.length);
    const recall = ratio(truePositives, expected.length);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    const expectedSet = new Set(expected);
    const returnedSet = new Set(returned);
    return {
      productId: sample.productId,
      brand: sample.brand,
      why: sample.why,
      expected: expected.length,
      returned: returned.length,
      truePositives,
      precision,
      recall,
      f1,
      exact:
        returnedSet.size === expectedSet.size &&
        [...returnedSet].every((id) => expectedSet.has(id)),
      extraIds: returned.filter((id) => !expectedSet.has(id)),
      missingIds: expected.filter((id) => !returnedSet.has(id)),
    };
  });

  const totals = measurements.reduce(
    (accumulator, item) => ({
      tp: accumulator.tp + item.truePositives,
      returned: accumulator.returned + item.returned,
      expected: accumulator.expected + item.expected,
    }),
    { tp: 0, returned: 0, expected: 0 },
  );
  const microPrecision = ratio(totals.tp, totals.returned);
  const microRecall = ratio(totals.tp, totals.expected);

  return {
    summary: {
      samples: measurements.length,
      exactMatches: measurements.filter((item) => item.exact).length,
      microPrecision,
      microRecall,
      microF1:
        microPrecision + microRecall === 0
          ? 0
          : (2 * microPrecision * microRecall) / (microPrecision + microRecall),
      macroF1:
        measurements.length === 0
          ? 0
          : measurements.reduce((sum, item) => sum + item.f1, 0) / measurements.length,
      resolverGroups: groupEquivalentProducts(entries).length,
    },
    measurements,
  };
}

function renderMarkdown(
  report: MeasurementReport,
  datasetPath: string,
  equivalencePath: string,
): string {
  const lines: string[] = [
    "# Register-name resolution — measured result",
    "",
    `- **Generated:** ${report.generatedAt}`,
    `- **Resolver:** \`${report.resolverVersion}\``,
    `- **Dataset:** \`${datasetPath}\` (${report.dataset.id}, sha256 \`${report.dataset.sha256}\`, ${report.dataset.cases} cases)`,
    `- **Equivalence:** \`${equivalencePath}\` (${report.equivalence.samples} samples)`,
    `- **Artifact:** schema ${report.artifact.schemaVersion} buildId \`${report.artifact.buildId}\``,
    `- **Index:** ${report.index.entries} entries (${report.index.products} products, ${report.index.substances} substances, ${report.index.classes} classes, ${report.index.dossiers} dossiers, ${report.index.organizations} organizations)`,
    "",
    "## Summary",
    "",
    "| Metric | Resolver | Exact-fold baseline |",
    "| ------ | -------: | ------------------: |",
    `| Verdict accuracy | ${pct(report.summary.verdictAccuracy)} | ${pct(report.baseline.verdictAccuracy)} |`,
    `| Top-1 accuracy | ${pct(report.summary.top1Accuracy)} | ${pct(report.baseline.top1Accuracy)} |`,
    `| Top-${report.settings.topK} recall | ${pct(report.summary.top3Recall)} | ${pct(report.baseline.top3Recall)} |`,
    `| Top-${report.settings.topK} precision | ${pct(report.summary.topKPrecision)} | ${pct(report.baseline.topKPrecision)} |`,
    `| Exact-set rate | ${pct(report.summary.exactSetRate)} | ${pct(report.baseline.exactSetRate)} |`,
    `| Silent resolutions | ${report.summary.silentResolutions} | — |`,
    `| False resolutions | ${report.summary.falseResolutions} | — |`,
    "",
    `- **Ambiguity flag rate:** ${pct(report.summary.ambiguityFlagRate)} of cases whose fixture verdict is \`ambiguous\``,
    `- **Typo recovery:** ${pct(report.summary.typoRecoveryRate)} of typo cases`,
    `- **Conflict flag rate:** ${pct(report.summary.conflictFlagRate)} of conflict cases`,
    `- **Fuzzy corrections:** ${report.summary.fuzzyCorrections}; **cases with a near match:** ${report.summary.nearMatchCases}`,
    `- **Latency:** median ${round(report.summary.latencyMs.median)} ms, p95 ${round(report.summary.latencyMs.p95)} ms, max ${round(report.summary.latencyMs.max)} ms`,
    "",
    "## Per category",
    "",
    "| Category | Cases | Verdict | Top-1 | Top-3 recall | Top-3 precision | Exact set | Silent |",
    "| -------- | ----: | ------: | ----: | -----------: | --------------: | --------: | -----: |",
  ];

  for (const block of report.categories) {
    lines.push(
      `| ${block.category} | ${block.cases} | ${pct(block.verdictAccuracy)} | ${pct(block.top1Accuracy)} | ${pct(block.top3Recall)} | ${pct(block.topKPrecision)} | ${pct(block.exactSetRate)} | ${block.silentResolutions} |`,
    );
  }

  lines.push(
    "",
    "## Equivalence",
    "",
    `- **Exact matches:** ${report.equivalence.exactMatches}/${report.equivalence.samples}`,
    `- **Micro precision:** ${round(report.equivalence.microPrecision)}`,
    `- **Micro recall:** ${round(report.equivalence.microRecall)}`,
    `- **Micro F1:** ${round(report.equivalence.microF1)}`,
    `- **Macro F1:** ${round(report.equivalence.macroF1)}`,
    `- **Resolver groups:** ${report.equivalence.resolverGroups}`,
    "",
    "| Brand | Expected | Returned | P | R | F1 | Exact |",
    "| ----- | -------: | -------: | -: | -: | -: | :---: |",
  );
  for (const sample of report.equivalenceSamples) {
    lines.push(
      `| ${sample.brand} | ${sample.expected} | ${sample.returned} | ${round(sample.precision)} | ${round(sample.recall)} | ${round(sample.f1)} | ${sample.exact ? "yes" : "no"} |`,
    );
  }

  lines.push(
    "",
    "## Cases",
    "",
    "| Case | Category | Query | Verdict | Top-3 | Basis | Exact |",
    "| ---- | -------- | ----- | ------- | ----- | ----- | :---: |",
  );
  for (const item of report.cases) {
    lines.push(
      `| ${item.caseId} | ${item.category} | ${item.query.replace(/\|/gu, "\\|")} | ${item.verdict}${item.verdictCorrect ? "" : " ✗"} | ${item.topIds.length} | ${item.basis ?? "—"} | ${item.exactSet === null ? "n/a" : item.exactSet ? "yes" : "no"} |`,
    );
  }

  if (report.thresholdFailures.length > 0) {
    lines.push("", "## Threshold failures", "");
    for (const failure of report.thresholdFailures) lines.push(`- ${failure}`);
  }

  lines.push(
    "",
    "## Limits",
    "",
    "- Expected ids come from register fields through an independent fixture, not from pharmacist relevance judgement; the fixture is marked `pending_human_spot_check`.",
    "- Top-1 is reported only when the fixture has at least one expected id; an ambiguous case is correct when every candidate is expected and no expected id is dropped.",
    "- A silent resolution is a case the fixture expects to be ambiguous or not found that the resolver returns as a single winner; it is the failure this eval exists to catch.",
    "- Durations are single-run wall-clock measurements on one host, not a load test.",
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

  const [artifactText, datasetText, equivalenceText, manifestText] = await Promise.all([
    readFile(options.artifact, "utf8"),
    readFile(options.dataset, "utf8"),
    readFile(options.equivalence, "utf8"),
    readFile(options.manifest, "utf8"),
  ]);
  const manifest = requireRecord(JSON.parse(manifestText), "manifest");
  const artifactRecord = requireRecord(manifest.artifact, "manifest.artifact");
  const datasetRecord = requireRecord(manifest.dataset, "manifest.dataset");
  const evaluationRecord = requireRecord(manifest.evaluation, "manifest.evaluation");
  const thresholds = (isRecord(manifest.thresholds) ? manifest.thresholds : {}) as Thresholds;

  const { entries, identity } = buildIndex(artifactText);
  if (artifactRecord.build_id !== identity.buildId) {
    throw new Error(
      `manifest artifact.build_id ${String(artifactRecord.build_id)} does not match artifact ${identity.buildId}`,
    );
  }
  if (artifactRecord.artifact_sha256 !== identity.sha256) {
    throw new Error(
      `manifest artifact.artifact_sha256 ${String(artifactRecord.artifact_sha256)} does not match artifact ${identity.sha256}`,
    );
  }
  const datasetHash = createHash("sha256").update(datasetText, "utf8").digest("hex");
  if (datasetRecord.sha256 !== datasetHash) {
    throw new Error(
      `manifest dataset.sha256 ${String(datasetRecord.sha256)} does not match dataset ${datasetHash}`,
    );
  }

  const candidateLimit = Number(evaluationRecord.candidate_limit ?? 20);
  const maxEditDistance = Number(evaluationRecord.max_edit_distance ?? 2);
  const topK = Number(evaluationRecord.top_k ?? 3);
  const fuzzy = evaluationRecord.fuzzy !== false;
  const cases = loadCases(datasetText);
  const samples = loadEquivalence(equivalenceText);

  const measured: CaseMeasurement[] = [];
  for (const item of cases) {
    const startedAt = performance.now();
    const result = resolveMedicineName(item.query, entries, {
      limit: candidateLimit,
      maxEditDistance,
      fuzzy,
    });
    const durationMs = performance.now() - startedAt;
    measured.push(
      evaluateCase(item, result, baselineResolve(item.query, entries), durationMs, topK),
    );
  }

  const summaryBase = metricBlock(measured, "resolver");
  const baselines = metricBlock(measured, "baseline");
  const durations = measured.map((item) => item.durationMs);
  const ambiguousCases = measured.filter((item) => item.expectVerdict === "ambiguous");
  const typoCases = measured.filter((item) => item.category === "typo");
  const conflictCases = measured.filter((item) => item.category === "ambiguous_conflict");
  const categories = categoryBlocks(measured);
  const equivalence = evaluateEquivalence(samples, entries);

  const thresholdFailures: string[] = [];
  if (
    thresholds.min_top1_accuracy !== undefined &&
    (summaryBase.top1Accuracy ?? 0) < thresholds.min_top1_accuracy
  ) {
    thresholdFailures.push(
      `top-1 accuracy ${pct(summaryBase.top1Accuracy)} < ${pct(thresholds.min_top1_accuracy)}`,
    );
  }
  if (
    thresholds.min_top3_recall !== undefined &&
    (summaryBase.top3Recall ?? 0) < thresholds.min_top3_recall
  ) {
    thresholdFailures.push(
      `top-${topK} recall ${pct(summaryBase.top3Recall)} < ${pct(thresholds.min_top3_recall)}`,
    );
  }
  if (
    thresholds.min_topk_precision !== undefined &&
    (summaryBase.topKPrecision ?? 0) < thresholds.min_topk_precision
  ) {
    thresholdFailures.push(
      `top-${topK} precision ${pct(summaryBase.topKPrecision)} < ${pct(thresholds.min_topk_precision)}`,
    );
  }
  if (
    thresholds.min_verdict_accuracy !== undefined &&
    summaryBase.verdictAccuracy < thresholds.min_verdict_accuracy
  ) {
    thresholdFailures.push(
      `verdict accuracy ${pct(summaryBase.verdictAccuracy)} < ${pct(thresholds.min_verdict_accuracy)}`,
    );
  }
  if (
    thresholds.min_exact_set_rate !== undefined &&
    (summaryBase.exactSetRate ?? 0) < thresholds.min_exact_set_rate
  ) {
    thresholdFailures.push(
      `exact-set rate ${pct(summaryBase.exactSetRate)} < ${pct(thresholds.min_exact_set_rate)}`,
    );
  }
  if (
    thresholds.max_silent_resolutions !== undefined &&
    summaryBase.silentResolutions > thresholds.max_silent_resolutions
  ) {
    thresholdFailures.push(
      `silent resolutions ${summaryBase.silentResolutions} > ${thresholds.max_silent_resolutions}`,
    );
  }
  if (
    thresholds.max_false_resolutions !== undefined &&
    summaryBase.falseResolutions > thresholds.max_false_resolutions
  ) {
    thresholdFailures.push(
      `false resolutions ${summaryBase.falseResolutions} > ${thresholds.max_false_resolutions}`,
    );
  }
  if (
    thresholds.min_equivalence_exact_matches !== undefined &&
    equivalence.summary.exactMatches < thresholds.min_equivalence_exact_matches
  ) {
    thresholdFailures.push(
      `equivalence exact matches ${equivalence.summary.exactMatches} < ${thresholds.min_equivalence_exact_matches}`,
    );
  }

  const report: MeasurementReport = {
    reportVersion: "register-names-measurement-v1",
    generatedAt: new Date().toISOString(),
    resolverVersion: NAME_RESOLUTION_VERSION,
    dataset: {
      id: String(manifest.dataset_id ?? "register-names-v1"),
      sha256: datasetHash,
      cases: cases.length,
    },
    artifact: identity,
    index: {
      entries: entries.length,
      products: entries.filter((entry) => entry.kind === "product").length,
      substances: entries.filter((entry) => entry.kind === "substance").length,
      classes: entries.filter((entry) => entry.kind === "class").length,
      dossiers: entries.filter((entry) => entry.kind === "dossier").length,
      organizations: entries.filter((entry) => entry.kind === "organization").length,
    },
    settings: { candidateLimit, maxEditDistance, topK, fuzzy },
    summary: {
      ...summaryBase,
      latencyMs: {
        median: median(durations),
        p95: percentile(durations, 0.95),
        max: durations.length === 0 ? 0 : Math.max(...durations),
      },
      ambiguityFlagRate: ratio(
        ambiguousCases.filter((item) => item.verdict === "ambiguous").length,
        ambiguousCases.length,
      ),
      typoRecoveryRate: ratio(
        typoCases.filter((item) => item.top1Hit === true).length,
        typoCases.length,
      ),
      conflictFlagRate: ratio(
        conflictCases.filter(
          (item) =>
            item.verdict === "ambiguous" &&
            item.candidateIds.every((id) => item.expectedIds.includes(id)),
        ).length,
        conflictCases.length,
      ),
      fuzzyCorrections: measured.filter((item) => item.fuzzyBasis).length,
      nearMatchCases: measured.filter((item) => item.nearMatches.length > 0).length,
    },
    baseline: baselines,
    categories,
    cases: measured,
    equivalence: equivalence.summary,
    equivalenceSamples: equivalence.measurements,
    thresholds,
    thresholdFailures,
  };

  const date = report.generatedAt.slice(0, 10);
  const outPath = options.out ?? `${DEFAULT_OUT_DIR}/names-${date}.json`;
  const markdownPath = outPath.replace(/\.json$/u, ".md");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(
    markdownPath,
    renderMarkdown(report, options.dataset, options.equivalence),
    "utf8",
  );

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      `register names: ${cases.length} cases, verdict ${pct(report.summary.verdictAccuracy)}, ` +
        `top-1 ${pct(report.summary.top1Accuracy)}, top-${topK} recall ${pct(report.summary.top3Recall)}, ` +
        `precision ${pct(report.summary.topKPrecision)}, exact set ${pct(report.summary.exactSetRate)}, ` +
        `silent ${report.summary.silentResolutions}, ` +
        `false ${report.summary.falseResolutions}, equivalence ${report.equivalence.exactMatches}/${report.equivalence.samples}\n`,
    );
    process.stdout.write(
      `  baseline: verdict ${pct(report.baseline.verdictAccuracy)}, top-1 ${pct(report.baseline.top1Accuracy)}, ` +
        `top-${topK} ${pct(report.baseline.top3Recall)}, exact set ${pct(report.baseline.exactSetRate)}\n`,
    );
    process.stdout.write(`  json: ${outPath}\n  markdown: ${markdownPath}\n`);
  }

  if (thresholdFailures.length > 0) {
    for (const failure of thresholdFailures) process.stderr.write(`threshold: ${failure}\n`);
    if (options.assert) process.exitCode = 1;
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Register name measurement failed: ${message}`);
    process.exitCode = 1;
  });
}
