/**
 * Read-only verifier for the pharmacist source-disagreement annotation record.
 *
 *   bun tooling/rules/scripts/verify-source-disagreements.ts
 *   bun tooling/rules/scripts/verify-source-disagreements.ts --json
 *   bun tooling/rules/scripts/verify-source-disagreements.ts \
 *     --manifest <path> --annotations <path>
 *
 * The verifier never writes. It validates the manifest and the annotation
 * JSONL, and it can only PASS when at least ten annotated records cover ten
 * distinct medicine/section pairs. An empty or short file is reported as
 * INSUFFICIENT_ANNOTATIONS, never PASS. It does not generate annotations: a
 * pharmacist must spot and label every disagreement.
 *
 * Authority comes from the source registry scale, where 1 is the highest
 * authority. A record may retain a source that is not the higher-authority one
 * only when it documents `authorityOverrideReason`.
 */

import { readFile } from "node:fs/promises";

const DEFAULT_MANIFEST = "tooling/rules/eval/disagreements/manifest.json";
const DEFAULT_ANNOTATIONS = "tooling/rules/eval/disagreements/annotations.jsonl";

const SCHEMA_VERSION = 1;
/** Course requirement: at least ten real disagreements. The manifest may raise it, never lower it. */
const MINIMUM_RECORDS = 10;

const REVIEW_STATUSES = [
  "pending_pharmacist_annotation",
  "pharmacist_annotated",
  "reviewed",
] as const;

/** A PASS needs the record to be marked as completed by the pharmacist. */
const COMPLETED_REVIEW_STATUSES: ReadonlySet<string> = new Set([
  "pharmacist_annotated",
  "reviewed",
]);

const CLAIM_TYPES = ["max_dose", "contraindication", "interaction_level", "other"] as const;

/** The clinical conflict kinds the record must be able to classify. */
const REQUIRED_CLAIM_TYPES = ["max_dose", "contraindication", "interaction_level"] as const;

export interface DisagreementProblem {
  readonly where: string;
  readonly message: string;
}

export interface DisagreementCounts {
  readonly records: number;
  readonly distinctMedicineSectionPairs: number;
  readonly claimTypes: Readonly<Record<string, number>>;
  readonly retainedByHigherAuthority: number;
  readonly retainedByOverride: number;
}

export type DisagreementVerdict = "PASS" | "INSUFFICIENT_ANNOTATIONS" | "FAIL";

export interface DisagreementReport {
  readonly verdict: DisagreementVerdict;
  readonly datasetId: string | null;
  readonly reviewStatus: string | null;
  readonly requiredRecords: number;
  readonly counts: DisagreementCounts;
  readonly problems: readonly DisagreementProblem[];
  readonly notes: readonly string[];
}

interface ManifestShape {
  readonly datasetId: string;
  readonly reviewStatus: string;
  readonly claimTypes: readonly string[];
  readonly minRecords: number;
  readonly declaredAnnotated: number;
  readonly declaredPairs: number;
}

interface AuthoritySource {
  readonly chunkId: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly citation: string;
}

interface ValidatedRecord {
  readonly line: number;
  readonly recordId: string;
  readonly claimType: string;
  readonly sourceA: AuthoritySource;
  readonly sourceB: AuthoritySource;
  readonly retainedSource: "A" | "B";
  readonly authorityOverrideReason: string;
}

interface AnnotationRead {
  readonly objectLines: number;
  readonly pairs: readonly { readonly pair: string; readonly line: number }[];
  readonly records: readonly ValidatedRecord[];
}

interface Options {
  readonly manifest: string;
  readonly annotations: string;
  readonly json: boolean;
  readonly help: boolean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const PLACEHOLDER_WORDS =
  /^(?:|todo|tbd|fixme|placeholder|n\/a|na|none|null|unknown|xxx+|\.{3})$/iu;
const PLACEHOLDER_PREFIX = /^(?:todo|tbd|fixme)\b/iu;

/** Empty strings, template tokens and TODO-style values are not annotations. */
function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return (
    PLACEHOLDER_WORDS.test(trimmed) ||
    /^<[^>]*>$/u.test(trimmed) ||
    PLACEHOLDER_PREFIX.test(trimmed)
  );
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function normalizeValue(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLowerCase();
}

function annotationText(
  value: unknown,
  where: string,
  label: string,
  problems: DisagreementProblem[],
): string | null {
  if (typeof value !== "string") {
    problems.push({ where, message: `${label} must be a string` });
    return null;
  }
  if (isPlaceholder(value)) {
    problems.push({ where, message: `${label} is empty or a placeholder` });
    return null;
  }
  return value.trim();
}

function readManifest(text: string, problems: DisagreementProblem[]): ManifestShape | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    problems.push({ where: "manifest", message: `not valid JSON: ${describe(error)}` });
    return null;
  }
  if (!isRecord(raw)) {
    problems.push({ where: "manifest", message: "must be a JSON object" });
    return null;
  }

  const before = problems.length;
  if (raw.schema_version !== SCHEMA_VERSION) {
    problems.push({
      where: "manifest.schema_version",
      message: `must be ${SCHEMA_VERSION}`,
    });
  }

  const datasetId = typeof raw.dataset_id === "string" ? raw.dataset_id.trim() : "";
  if (datasetId.length === 0) {
    problems.push({ where: "manifest.dataset_id", message: "must be a non-empty string" });
  }

  const reviewStatus = typeof raw.review_status === "string" ? raw.review_status : "";
  if (!(REVIEW_STATUSES as readonly string[]).includes(reviewStatus)) {
    problems.push({
      where: "manifest.review_status",
      message: `must be one of ${REVIEW_STATUSES.join(", ")}`,
    });
  }

  if (typeof raw.annotation_file !== "string" || raw.annotation_file.trim().length === 0) {
    problems.push({
      where: "manifest.annotation_file",
      message: "must name the annotation JSONL file",
    });
  }

  if (raw.annotator_requirement !== "pharmacist") {
    problems.push({
      where: "manifest.annotator_requirement",
      message: 'must be "pharmacist"',
    });
  }

  const claimTypes = Array.isArray(raw.claim_types)
    ? raw.claim_types.filter((value): value is string => typeof value === "string")
    : [];
  if (claimTypes.length === 0) {
    problems.push({
      where: "manifest.claim_types",
      message: "must declare at least one claim type",
    });
  }
  for (const required of REQUIRED_CLAIM_TYPES) {
    if (!claimTypes.includes(required)) {
      problems.push({
        where: "manifest.claim_types",
        message: `must include "${required}"`,
      });
    }
  }

  const thresholds = isRecord(raw.thresholds) ? raw.thresholds : {};
  const minRecords = thresholds.min_records;
  if (
    typeof minRecords !== "number" ||
    !Number.isInteger(minRecords) ||
    minRecords < MINIMUM_RECORDS
  ) {
    problems.push({
      where: "manifest.thresholds.min_records",
      message: `must be an integer of at least ${MINIMUM_RECORDS}`,
    });
  }
  if (thresholds.require_distinct_medicine_section_pairs !== true) {
    problems.push({
      where: "manifest.thresholds.require_distinct_medicine_section_pairs",
      message: "must be true; one record per medicine/section pair",
    });
  }
  if (thresholds.authority_override_requires_reason === false) {
    problems.push({
      where: "manifest.thresholds.authority_override_requires_reason",
      message: "cannot be false; an authority override always needs a documented reason",
    });
  }

  const counts = isRecord(raw.record_counts) ? raw.record_counts : {};
  const declaredAnnotated = counts.annotated;
  const declaredPairs = counts.distinct_medicine_section_pairs;
  if (
    typeof declaredAnnotated !== "number" ||
    !Number.isInteger(declaredAnnotated) ||
    declaredAnnotated < 0
  ) {
    problems.push({
      where: "manifest.record_counts.annotated",
      message: "must be a non-negative integer",
    });
  }
  if (typeof declaredPairs !== "number" || !Number.isInteger(declaredPairs) || declaredPairs < 0) {
    problems.push({
      where: "manifest.record_counts.distinct_medicine_section_pairs",
      message: "must be a non-negative integer",
    });
  }

  if (problems.length > before) return null;

  return {
    datasetId,
    reviewStatus,
    claimTypes,
    minRecords: minRecords as number,
    declaredAnnotated: declaredAnnotated as number,
    declaredPairs: declaredPairs as number,
  };
}

function readSource(
  value: unknown,
  where: string,
  problems: DisagreementProblem[],
): AuthoritySource | null {
  if (!isRecord(value)) {
    problems.push({ where, message: "must be an object" });
    return null;
  }
  const chunkId = annotationText(value.chunkId, `${where}.chunkId`, "chunkId", problems);
  const sourceId = annotationText(value.sourceId, `${where}.sourceId`, "sourceId", problems);
  const citation = annotationText(value.citation, `${where}.citation`, "citation", problems);
  let authorityLevel: number | null = null;
  if (
    typeof value.authorityLevel !== "number" ||
    !Number.isInteger(value.authorityLevel) ||
    value.authorityLevel < 1
  ) {
    problems.push({
      where: `${where}.authorityLevel`,
      message: "must be a positive integer copied from the source registry",
    });
  } else {
    authorityLevel = value.authorityLevel;
  }
  if (chunkId === null || sourceId === null || citation === null || authorityLevel === null) {
    return null;
  }
  return { chunkId, sourceId, authorityLevel, citation };
}

function readAnnotationLines(
  text: string,
  claimTypes: ReadonlySet<string>,
  problems: DisagreementProblem[],
): AnnotationRead {
  const records: ValidatedRecord[] = [];
  const pairs: { pair: string; line: number }[] = [];
  const recordIds = new Map<string, number>();
  let objectLines = 0;

  const lines = text.split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    const lineNumber = index + 1;
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const where = `annotations.jsonl:${lineNumber}`;

    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch (error) {
      problems.push({ where, message: `not valid JSON: ${describe(error)}` });
      continue;
    }
    if (!isRecord(raw)) {
      problems.push({ where, message: "record must be a JSON object" });
      continue;
    }
    objectLines += 1;

    const medicineId = typeof raw.medicineId === "string" ? raw.medicineId.trim() : "";
    const sectionCode = typeof raw.sectionCode === "string" ? raw.sectionCode.trim() : "";
    if (
      medicineId.length > 0 &&
      sectionCode.length > 0 &&
      !isPlaceholder(medicineId) &&
      !isPlaceholder(sectionCode)
    ) {
      pairs.push({ pair: `${medicineId}\u0000${sectionCode}`, line: lineNumber });
    }

    if (raw.schemaVersion !== SCHEMA_VERSION) {
      problems.push({
        where: `${where}.schemaVersion`,
        message: `must be ${SCHEMA_VERSION}`,
      });
    }

    const recordId = annotationText(raw.recordId, `${where}.recordId`, "recordId", problems);
    if (recordId !== null) {
      const previous = recordIds.get(recordId);
      if (previous !== undefined) {
        problems.push({
          where: `${where}.recordId`,
          message: `duplicate record id ${recordId} (also on line ${previous})`,
        });
      } else {
        recordIds.set(recordId, lineNumber);
      }
    }

    annotationText(raw.medicineId, `${where}.medicineId`, "medicineId", problems);
    annotationText(raw.sectionCode, `${where}.sectionCode`, "sectionCode", problems);

    const claimType = annotationText(raw.claimType, `${where}.claimType`, "claimType", problems);
    if (claimType !== null && !claimTypes.has(claimType)) {
      problems.push({
        where: `${where}.claimType`,
        message: `"${claimType}" is not declared in the manifest claim types`,
      });
    }
    if (claimType === "other") {
      annotationText(raw.claimTypeNote, `${where}.claimTypeNote`, "claimTypeNote", problems);
    }

    const sourceA = readSource(raw.sourceA, `${where}.sourceA`, problems);
    const sourceB = readSource(raw.sourceB, `${where}.sourceB`, problems);
    if (sourceA !== null && sourceB !== null && sourceA.chunkId === sourceB.chunkId) {
      problems.push({
        where: `${where}`,
        message: "sourceA and sourceB reference the same chunk; a disagreement needs two passages",
      });
    }

    if (!isRecord(raw.conflictingValues)) {
      problems.push({
        where: `${where}.conflictingValues`,
        message: "must be an object with sourceA and sourceB values",
      });
    } else {
      const valueA = annotationText(
        raw.conflictingValues.sourceA,
        `${where}.conflictingValues.sourceA`,
        "sourceA value",
        problems,
      );
      const valueB = annotationText(
        raw.conflictingValues.sourceB,
        `${where}.conflictingValues.sourceB`,
        "sourceB value",
        problems,
      );
      if (valueA !== null && valueB !== null && normalizeValue(valueA) === normalizeValue(valueB)) {
        problems.push({
          where: `${where}.conflictingValues`,
          message:
            "sourceA and sourceB state the same value; a disagreement needs two different values",
        });
      }
    }

    let retainedSource: "A" | "B" | null = null;
    if (raw.retainedSource === "A" || raw.retainedSource === "B") {
      retainedSource = raw.retainedSource;
    } else {
      problems.push({
        where: `${where}.retainedSource`,
        message: 'must be "A" or "B"',
      });
    }

    annotationText(raw.retentionReason, `${where}.retentionReason`, "retentionReason", problems);

    let authorityOverrideReason = "";
    const overrideRaw = raw.authorityOverrideReason;
    if (typeof overrideRaw === "string") {
      if (isPlaceholder(overrideRaw)) {
        if (overrideRaw.trim().length > 0) {
          problems.push({
            where: `${where}.authorityOverrideReason`,
            message: "is a placeholder; leave it empty or document the override",
          });
        }
      } else {
        authorityOverrideReason = overrideRaw.trim();
      }
    } else if (overrideRaw !== undefined && overrideRaw !== null) {
      problems.push({
        where: `${where}.authorityOverrideReason`,
        message: "must be a string when present",
      });
    }

    if (sourceA !== null && sourceB !== null && retainedSource !== null) {
      const retained = retainedSource === "A" ? sourceA : sourceB;
      const other = retainedSource === "A" ? sourceB : sourceA;
      if (retained.authorityLevel >= other.authorityLevel && authorityOverrideReason.length === 0) {
        problems.push({
          where: `${where}.authorityOverrideReason`,
          message:
            retained.authorityLevel === other.authorityLevel
              ? "sources have equal authority; document why the retained source wins"
              : "the retained source has lower authority than the other source; document why",
        });
      }
    }

    annotationText(raw.annotator, `${where}.annotator`, "annotator", problems);
    if (raw.annotatorRole !== "pharmacist") {
      problems.push({
        where: `${where}.annotatorRole`,
        message: 'must be "pharmacist"',
      });
    }
    const annotationDate = typeof raw.annotationDate === "string" ? raw.annotationDate.trim() : "";
    if (!isValidDate(annotationDate)) {
      problems.push({
        where: `${where}.annotationDate`,
        message: "must be a real date in YYYY-MM-DD form",
      });
    }

    if (
      recordId !== null &&
      claimType !== null &&
      sourceA !== null &&
      sourceB !== null &&
      retainedSource !== null
    ) {
      records.push({
        line: lineNumber,
        recordId,
        claimType,
        sourceA,
        sourceB,
        retainedSource,
        authorityOverrideReason,
      });
    }
  }

  return { objectLines, pairs, records };
}

/**
 * Pure verification: manifest JSON text plus annotation JSONL text in, report
 * out. The test suite drives this function with temporary in-memory fixtures.
 */
export function verifyDisagreementTexts(
  manifestText: string,
  annotationText: string,
): DisagreementReport {
  const problems: DisagreementProblem[] = [];
  const notes: string[] = [];
  const manifest = readManifest(manifestText, problems);
  const claimTypes = new Set<string>(manifest?.claimTypes ?? CLAIM_TYPES);
  const read = readAnnotationLines(annotationText, claimTypes, problems);

  const pairLines = new Map<string, number[]>();
  for (const entry of read.pairs) {
    const lines = pairLines.get(entry.pair) ?? [];
    lines.push(entry.line);
    pairLines.set(entry.pair, lines);
  }
  for (const [pair, lines] of pairLines) {
    if (lines.length > 1) {
      problems.push({
        where: pair.replace("\u0000", " / "),
        message: `medicine/section pair appears on lines ${lines.join(", ")}; each disagreement must cover a distinct pair`,
      });
    }
  }
  const distinctPairs = pairLines.size;

  if (manifest !== null) {
    if (manifest.declaredAnnotated !== read.objectLines) {
      problems.push({
        where: "manifest.record_counts.annotated",
        message: `declares ${manifest.declaredAnnotated} but the annotation file has ${read.objectLines} record(s)`,
      });
    }
    if (manifest.declaredPairs !== distinctPairs) {
      problems.push({
        where: "manifest.record_counts.distinct_medicine_section_pairs",
        message: `declares ${manifest.declaredPairs} but the annotation file has ${distinctPairs} distinct pair(s)`,
      });
    }
  }

  const claimTypeCounts = new Map<string, number>();
  let retainedByHigherAuthority = 0;
  let retainedByOverride = 0;
  for (const record of read.records) {
    claimTypeCounts.set(record.claimType, (claimTypeCounts.get(record.claimType) ?? 0) + 1);
    const retained = record.retainedSource === "A" ? record.sourceA : record.sourceB;
    const other = record.retainedSource === "A" ? record.sourceB : record.sourceA;
    if (retained.authorityLevel < other.authorityLevel) {
      retainedByHigherAuthority += 1;
    } else if (record.authorityOverrideReason.length > 0) {
      retainedByOverride += 1;
    }
  }

  const required = manifest?.minRecords ?? MINIMUM_RECORDS;
  let verdict: DisagreementVerdict;
  if (problems.length > 0) {
    verdict = "FAIL";
  } else if (read.objectLines < required || distinctPairs < required) {
    verdict = "INSUFFICIENT_ANNOTATIONS";
    notes.push(
      `at least ${required} pharmacist-annotated disagreements over ${required} distinct medicine/section pairs are required; nothing is generated or inferred`,
    );
  } else if (manifest !== null && !COMPLETED_REVIEW_STATUSES.has(manifest.reviewStatus)) {
    problems.push({
      where: "manifest.review_status",
      message: `is "${manifest.reviewStatus}"; set it to "pharmacist_annotated" once the pharmacist completes the record`,
    });
    verdict = "FAIL";
  } else {
    verdict = "PASS";
  }

  if (read.objectLines === 0) {
    notes.push("the annotation file is empty; no disagreement has been labelled");
  }
  notes.push(
    "the verifier checks the record, not the annotator's credentials, and it does not resolve chunk ids against the corpus",
  );

  return {
    verdict,
    datasetId: manifest?.datasetId ?? null,
    reviewStatus: manifest?.reviewStatus ?? null,
    requiredRecords: required,
    counts: {
      records: read.objectLines,
      distinctMedicineSectionPairs: distinctPairs,
      claimTypes: Object.fromEntries([...claimTypeCounts.entries()].sort()),
      retainedByHigherAuthority,
      retainedByOverride,
    },
    problems,
    notes,
  };
}

function parseArgs(argv: readonly string[]): Options {
  const options = {
    manifest: DEFAULT_MANIFEST,
    annotations: DEFAULT_ANNOTATIONS,
    json: false,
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
    if (arg === "--manifest") options.manifest = valueAt((index += 1), arg);
    else if (arg === "--annotations") options.annotations = valueAt((index += 1), arg);
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function usage(): string {
  return [
    "Verify the pharmacist source-disagreement annotation record (read-only).",
    "",
    "Usage:",
    "  bun tooling/rules/scripts/verify-source-disagreements.ts [options]",
    "",
    "Options:",
    `  --manifest <path>     manifest.json (default: ${DEFAULT_MANIFEST})`,
    `  --annotations <path>  annotations.jsonl (default: ${DEFAULT_ANNOTATIONS})`,
    "  --json                print the report instead of the summary",
    "  --help                show this text",
    "",
    "Exit codes: 0 PASS, 1 FAIL, 2 INSUFFICIENT_ANNOTATIONS.",
  ].join("\n");
}

function renderReport(report: DisagreementReport): string {
  const lines: string[] = [];
  lines.push(`source-disagreement record: ${report.verdict}`);
  lines.push(
    `dataset ${report.datasetId ?? "<invalid>"} review_status ${report.reviewStatus ?? "<invalid>"}`,
  );
  lines.push(
    `records ${report.counts.records}/${report.requiredRecords} distinct medicine/section pairs ${report.counts.distinctMedicineSectionPairs}/${report.requiredRecords}`,
  );
  const claimTypes = Object.entries(report.counts.claimTypes)
    .map(([type, count]) => `${type}=${count}`)
    .join(" ");
  if (claimTypes.length > 0) lines.push(`claim types ${claimTypes}`);
  lines.push(
    `retained by higher authority ${report.counts.retainedByHigherAuthority}, by documented override ${report.counts.retainedByOverride}`,
  );
  for (const note of report.notes) lines.push(`note: ${note}`);
  for (const problem of report.problems) lines.push(`  ${problem.where}: ${problem.message}`);
  if (report.verdict === "INSUFFICIENT_ANNOTATIONS") {
    lines.push(
      "insufficient annotations: a pharmacist must add real, labelled disagreements before this can pass.",
    );
  }
  return lines.join("\n");
}

async function main(argv: readonly string[]): Promise<void> {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const [manifestText, annotationText] = await Promise.all([
    readFile(options.manifest, "utf8"),
    readFile(options.annotations, "utf8"),
  ]);
  const report = verifyDisagreementTexts(manifestText, annotationText);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderReport(report)}\n`);
  }
  process.exitCode =
    report.verdict === "PASS" ? 0 : report.verdict === "INSUFFICIENT_ANNOTATIONS" ? 2 : 1;
}

if (import.meta.main) {
  void main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`source-disagreement verification failed: ${describe(error)}`);
    process.exitCode = 1;
  });
}
