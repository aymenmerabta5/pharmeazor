import { readFile } from "node:fs/promises";
import { join } from "node:path";

interface SyntheticScenarioBase {
  readonly fixture_id: string;
  readonly synthetic: true;
}

export interface SyntheticLifecycle {
  readonly publicationState: string;
  readonly reviewState: string;
  readonly observationState: string;
  readonly schemaVersion: string;
}

export interface SyntheticConflictClaim {
  readonly claim_id: string;
  readonly subject: string;
  readonly field: string;
  readonly value: string;
  readonly source_id: string;
  readonly authority_level: number;
  readonly row_reference: string;
  readonly gate: SyntheticLifecycle;
}

export interface SyntheticScenarioEdge {
  readonly edge_id: string;
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly gate: SyntheticLifecycle;
  readonly expected_gate_decision: "filtered_by_publication_gate" | "edge_type_not_allowed";
}

export interface SyntheticRS05Fixture extends SyntheticScenarioBase {
  readonly scenario_id: "RS-05";
  readonly expected_verdict: "conflict";
  readonly claims: readonly SyntheticConflictClaim[];
}

export interface SyntheticRS06Fixture extends SyntheticScenarioBase {
  readonly scenario_id: "RS-06";
  readonly expected_verdicts: readonly ["excluded_unpublished", "disallowed_relationship"];
  readonly edges: readonly [SyntheticScenarioEdge, SyntheticScenarioEdge];
}

export interface SyntheticRS12Fixture extends SyntheticScenarioBase {
  readonly scenario_id: "RS-12";
  readonly evidence_bundle: readonly { readonly bundle_id: string; readonly ref: string }[];
  readonly llm_output: {
    readonly text: string;
    readonly citations: readonly string[];
  };
  readonly invalid_citations: readonly ["class:N02BE01"];
  readonly expected_fallback_reason: "invalid_citation";
  readonly allowed_final_verdicts: readonly ("evidence_only" | "insufficient_evidence")[];
}

export type SyntheticScenarioFixture =
  | SyntheticRS05Fixture
  | SyntheticRS06Fixture
  | SyntheticRS12Fixture;

type SyntheticScenarioId = SyntheticScenarioFixture["scenario_id"];

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const FIXTURES_PATH = join(
  REPO_ROOT,
  "tooling",
  "retrieval-lab",
  "eval",
  "reasoning-scenarios",
  "synthetic-fixtures.json",
);

export function readSyntheticScenarioFixture(scenarioId: "RS-05"): Promise<SyntheticRS05Fixture>;
export function readSyntheticScenarioFixture(scenarioId: "RS-06"): Promise<SyntheticRS06Fixture>;
export function readSyntheticScenarioFixture(scenarioId: "RS-12"): Promise<SyntheticRS12Fixture>;
export async function readSyntheticScenarioFixture(
  scenarioId: SyntheticScenarioId,
): Promise<SyntheticScenarioFixture> {
  const file = JSON.parse(await readFile(FIXTURES_PATH, "utf8")) as {
    readonly fixtures: readonly SyntheticScenarioFixture[];
  };
  const fixture = file.fixtures.find((entry) => entry.scenario_id === scenarioId);
  if (!fixture) throw new Error(`Missing synthetic reasoning fixture for ${scenarioId}`);
  return fixture;
}
