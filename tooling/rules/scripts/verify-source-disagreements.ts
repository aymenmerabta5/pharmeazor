/**
 * Read-only verifier for the source-disagreement annotation record.
 *
 *   bun tooling/rules/scripts/verify-source-disagreements.ts
 *   bun tooling/rules/scripts/verify-source-disagreements.ts --json
 *   bun tooling/rules/scripts/verify-source-disagreements.ts \
 *     --manifest <path> --annotations <path>
 *
 * The verifier never writes. It validates the manifest and the annotation
 * JSONL, and it can only PASS when at least ten annotated records cover ten
 * distinct medicine/section pairs. An empty or short file is reported as
 * INSUFFICIENT_ANNOTATIONS, never PASS.
 *
 * When the manifest sets `annotation_mode: "machine_assisted"` (or
 * `thresholds.require_source_evidence: true`), every record must carry a file,
 * a verbatim quote and character offsets for both passages. The verifier then
 * re-reads each file and checks that the quote is exactly the text at those
 * offsets, that the recorded source id and authority level are the document's
 * own front matter, that the chunk id derives from its artifact id, and that
 * the medicine is declared by the document. A machine-assisted record can
 * never claim a pharmacist reviewed it: its verdict is
 * PASS_PENDING_PHARMACIST_REVIEW, not PASS.
 *
 * Authority comes from the source registry scale, where 1 is the highest
 * authority. A record may retain a source that is not the higher-authority one
 * only when it documents `authorityOverrideReason`.
 */

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const DEFAULT_MANIFEST = "tooling/rules/eval/disagreements/manifest.json";
const DEFAULT_ANNOTATIONS = "tooling/rules/eval/disagreements/annotations.jsonl";

const SCHEMA_VERSION = 1;
/** Course requirement: at least ten real disagreements. The manifest may raise it, never lower it. */
const MINIMUM_RECORDS = 10;

const REVIEW_STATUSES = [
  "pending_pharmacist_annotation",
  "machine_annotated_pending_pharmacist_review",
  "pharmacist_annotated",
  "reviewed",
] as const;

/**
 * A record completed by a machine is never a completed pharmacist review. It
 * gets its own verdict so a passing machine-stage check cannot be read as a
 * claim that a pharmacist reviewed the annotations.
 */
const MACHINE_REVIEW_STATUS = "machine_annotated_pending_pharmacist_review";

/** A PASS needs the record to be marked as completed by the pharmacist. */
const COMPLETED_REVIEW_STATUSES: ReadonlySet<string> = new Set([
  "pharmacist_annotated",
  "reviewed",
]);

const ANNOTATION_MODES = ["pharmacist", "machine_assisted"] as const;
type AnnotationMode = (typeof ANNOTATION_MODES)[number];

const MACHINE_ANNOTATOR = "machine-assisted";

/** Mirrors `ClaimScope` in `@repo/contracts` (`retrieval-claim-scope.ts`). */
const CLAIM_SCOPES = ["clinical", "registration"] as const;

/** Mirrors `RETRIEVAL_CONFLICT_TYPES` in `@repo/contracts` (`retrieval.ts`). */
const CONFLICT_TYPES = ["numeric", "complementary", "opinion", "freshness", "authority"] as const;

/**
 * Comparability vocabulary. A disagreement is only like-for-like when both
 * passages come from the same route, form and population; anything else needs
 * an explicit equivalence note.
 */
const COMPARABILITY_ROUTES = [
  "oral",
  "rectal",
  "topical",
  "intravenous",
  "ophthalmic",
  "inhalation",
  "sublingual",
  "transdermal",
] as const;
const COMPARABILITY_FORMS = [
  "tablet",
  "capsule",
  "suppository",
  "gel",
  "suspension",
  "solution",
  "injection",
  "cream",
  "ointment",
  "powder",
] as const;
const COMPARABILITY_POPULATIONS = [
  "adult",
  "child",
  "pregnant",
  "breastfeeding",
  "general",
] as const;
const COMPARABILITY_FIELDS = [
  { name: "route", vocabulary: COMPARABILITY_ROUTES },
  { name: "form", vocabulary: COMPARABILITY_FORMS },
  { name: "strength", vocabulary: null },
  { name: "population", vocabulary: COMPARABILITY_POPULATIONS },
] as const;

/**
 * A substance-level parameter (max daily dose, contraindication in a
 * population, pregnancy threshold, interaction level) is a property of the
 * molecule, so the product presentation may differ between the two sources as
 * long as each context is stated and the difference is justified. A
 * product-specific parameter needs matched route, form, strength and
 * population instead.
 */
const PARAMETER_CLASSES = ["substance", "product"] as const;

/**
 * How the two passages diverge. `contradiction` means both state the same
 * parameter with different values. `omission` means A states a restriction or
 * an approved indication and B's complete corresponding section does not state
 * it at all - which is a documentary divergence, never evidence of safety.
 */
const DIVERGENCE_TYPES = ["contradiction", "omission"] as const;

/** The value B carries in an omission record: it says nothing on the claim. */
const OMISSION_SILENT_VALUE = "silent";

const CLAIM_TYPES = [
  "max_dose",
  "contraindication",
  "interaction_level",
  "indication",
  "other",
] as const;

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
  /** Passages whose quote, offsets and front matter were re-checked against the file. */
  readonly evidenceQuotesVerified: number;
}

export type DisagreementVerdict =
  | "PASS"
  | "PASS_PENDING_PHARMACIST_REVIEW"
  | "INSUFFICIENT_ANNOTATIONS"
  | "FAIL";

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
  readonly annotationMode: AnnotationMode;
  /** Evidence is mandatory in machine-assisted mode and when the manifest asks for it. */
  readonly requireSourceEvidence: boolean;
}

interface AuthoritySource {
  readonly chunkId: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly citation: string;
  readonly file: string | null;
  readonly quote: string | null;
  readonly start: number | null;
  readonly end: number | null;
  readonly sectionStart: number | null;
  readonly sectionEnd: number | null;
}

interface ValidatedRecord {
  readonly line: number;
  readonly recordId: string;
  readonly medicineId: string;
  readonly sectionCode: string;
  readonly claimType: string;
  readonly claimScope: string | null;
  readonly conflictType: string | null;
  readonly sourceA: AuthoritySource;
  readonly sourceB: AuthoritySource;
  readonly retainedSource: "A" | "B";
  readonly retainedSourceId: string | null;
  readonly authorityOverrideReason: string;
}

interface AnnotationRules {
  readonly claimTypes: ReadonlySet<string>;
  readonly annotationMode: AnnotationMode;
  readonly requireSourceEvidence: boolean;
}

/** Resolves a repository-relative path to its UTF-8 text, or null when unreadable. */
export type SourceFileResolver = (path: string) => string | null;

export interface VerifyOptions {
  readonly resolveSourceFile?: SourceFileResolver;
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

/** Case- and diacritic-insensitive text used for the omission absence check. */
function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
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

/** Like annotationText, but returns the string unchanged: a quote is exact evidence. */
function annotationVerbatim(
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
  return value;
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

  let annotationMode: AnnotationMode = "pharmacist";
  if (raw.annotation_mode !== undefined) {
    if (
      typeof raw.annotation_mode !== "string" ||
      !(ANNOTATION_MODES as readonly string[]).includes(raw.annotation_mode)
    ) {
      problems.push({
        where: "manifest.annotation_mode",
        message: `must be one of ${ANNOTATION_MODES.join(", ")}`,
      });
    } else {
      annotationMode = raw.annotation_mode as AnnotationMode;
    }
  }
  if (
    thresholds.require_source_evidence !== undefined &&
    typeof thresholds.require_source_evidence !== "boolean"
  ) {
    problems.push({
      where: "manifest.thresholds.require_source_evidence",
      message: "must be a boolean when present",
    });
  }
  const requireSourceEvidence =
    annotationMode === "machine_assisted" || thresholds.require_source_evidence === true;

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
    annotationMode,
    requireSourceEvidence,
  };
}

function readSource(
  value: unknown,
  where: string,
  problems: DisagreementProblem[],
  requireEvidence: boolean,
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

  const hasEvidence =
    value.file !== undefined ||
    value.quote !== undefined ||
    value.start !== undefined ||
    value.end !== undefined;
  let file: string | null = null;
  let quote: string | null = null;
  let start: number | null = null;
  let end: number | null = null;
  if (hasEvidence || requireEvidence) {
    file = annotationText(value.file, `${where}.file`, "file", problems);
    if (file !== null) {
      const normalized = file.replace(/\\/gu, "/");
      if (
        normalized.startsWith("/") ||
        /^[a-z]:\//iu.test(normalized) ||
        normalized.split("/").includes("..")
      ) {
        problems.push({
          where: `${where}.file`,
          message: "must be a repository-relative path without .. segments",
        });
        file = null;
      } else {
        file = normalized;
      }
    }
    quote = annotationVerbatim(value.quote, `${where}.quote`, "quote", problems);

    for (const [field, raw] of [
      ["start", value.start],
      ["end", value.end],
    ] as const) {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
        problems.push({
          where: `${where}.${field}`,
          message: "must be a non-negative integer character offset",
        });
      }
    }
    if (
      typeof value.start === "number" &&
      Number.isInteger(value.start) &&
      value.start >= 0 &&
      typeof value.end === "number" &&
      Number.isInteger(value.end) &&
      value.end >= 0
    ) {
      start = value.start;
      end = value.end;
      if (end <= start) {
        problems.push({
          where: `${where}.end`,
          message: "must be greater than start",
        });
        start = null;
        end = null;
      }
    }
  }

  let sectionStart: number | null = null;
  let sectionEnd: number | null = null;
  for (const [field, raw] of [
    ["sectionStart", value.sectionStart],
    ["sectionEnd", value.sectionEnd],
  ] as const) {
    if (raw === undefined) continue;
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
      problems.push({
        where: `${where}.${field}`,
        message: "must be a non-negative integer character offset",
      });
    } else if (field === "sectionStart") {
      sectionStart = raw;
    } else {
      sectionEnd = raw;
    }
  }
  if (sectionStart !== null && sectionEnd !== null && sectionEnd <= sectionStart) {
    problems.push({
      where: `${where}.sectionEnd`,
      message: "must be greater than sectionStart",
    });
    sectionStart = null;
    sectionEnd = null;
  }

  if (chunkId === null || sourceId === null || citation === null || authorityLevel === null) {
    return null;
  }
  return {
    chunkId,
    sourceId,
    authorityLevel,
    citation,
    file,
    quote,
    start,
    end,
    sectionStart,
    sectionEnd,
  };
}

function readAnnotationLines(
  text: string,
  rules: AnnotationRules,
  problems: DisagreementProblem[],
): AnnotationRead {
  const { claimTypes, annotationMode, requireSourceEvidence } = rules;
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

    let divergenceType: string | null = null;
    if (raw.divergenceType !== undefined || annotationMode === "machine_assisted") {
      divergenceType = annotationText(
        raw.divergenceType,
        `${where}.divergenceType`,
        "divergenceType",
        problems,
      );
      if (
        divergenceType !== null &&
        !(DIVERGENCE_TYPES as readonly string[]).includes(divergenceType)
      ) {
        problems.push({
          where: `${where}.divergenceType`,
          message: `must be one of ${DIVERGENCE_TYPES.join(", ")}`,
        });
      }
    }

    let claimScope: string | null = null;
    if (raw.claimScope !== undefined || annotationMode === "machine_assisted") {
      claimScope = annotationText(raw.claimScope, `${where}.claimScope`, "claimScope", problems);
      if (claimScope !== null && !(CLAIM_SCOPES as readonly string[]).includes(claimScope)) {
        problems.push({
          where: `${where}.claimScope`,
          message: `must be one of ${CLAIM_SCOPES.join(", ")}`,
        });
      }
    }

    if (raw.claimSection !== undefined || annotationMode === "machine_assisted") {
      const claimSection = annotationText(
        raw.claimSection,
        `${where}.claimSection`,
        "claimSection",
        problems,
      );
      if (claimSection !== null && claimSection !== sectionCode) {
        problems.push({
          where: `${where}.claimSection`,
          message: "must equal sectionCode; the pair key is the medicine and the claim section",
        });
      }
    }

    if (annotationMode === "machine_assisted") {
      const readField = (field: string): string | null =>
        annotationText(raw[field], `${where}.${field}`, field, problems);
      let parameterClass: string | null = annotationText(
        raw.parameterClass,
        `${where}.parameterClass`,
        "parameterClass",
        problems,
      );
      if (
        parameterClass !== null &&
        !(PARAMETER_CLASSES as readonly string[]).includes(parameterClass)
      ) {
        problems.push({
          where: `${where}.parameterClass`,
          message: `must be one of ${PARAMETER_CLASSES.join(", ")}`,
        });
        parameterClass = null;
      }
      for (const dimension of COMPARABILITY_FIELDS) {
        const valueA = readField(`${dimension.name}A`);
        const valueB = readField(`${dimension.name}B`);
        for (const [side, value] of [
          ["A", valueA],
          ["B", valueB],
        ] as const) {
          if (
            value !== null &&
            dimension.vocabulary !== null &&
            !dimension.vocabulary.includes(value)
          ) {
            problems.push({
              where: `${where}.${dimension.name}${side}`,
              message: `must be one of ${dimension.vocabulary.join(", ")}`,
            });
          }
        }
        if (valueA !== null && valueB !== null && valueA !== valueB) {
          if (parameterClass === "product") {
            problems.push({
              where: `${where}.${dimension.name}A`,
              message: `differs from ${dimension.name}B (${valueA} vs ${valueB}); a product-level record requires matched route, form, strength and population`,
            });
          } else {
            const note = typeof raw.equivalenceNote === "string" ? raw.equivalenceNote.trim() : "";
            if (note.length === 0 || isPlaceholder(note)) {
              problems.push({
                where: `${where}.${dimension.name}A`,
                message: `differs from ${dimension.name}B (${valueA} vs ${valueB}); an equivalenceNote must justify the comparison`,
              });
            }
          }
        }
      }
      annotationText(
        raw.refutationAttempt,
        `${where}.refutationAttempt`,
        "refutationAttempt",
        problems,
      );
    }

    let conflictType: string | null = null;
    if (raw.conflictType !== undefined || annotationMode === "machine_assisted") {
      conflictType = annotationText(
        raw.conflictType,
        `${where}.conflictType`,
        "conflictType",
        problems,
      );
      if (conflictType !== null && !(CONFLICT_TYPES as readonly string[]).includes(conflictType)) {
        problems.push({
          where: `${where}.conflictType`,
          message: `must be one of ${CONFLICT_TYPES.join(", ")}`,
        });
      }
    }

    const sourceA = readSource(raw.sourceA, `${where}.sourceA`, problems, requireSourceEvidence);
    const sourceB = readSource(raw.sourceB, `${where}.sourceB`, problems, requireSourceEvidence);
    if (sourceA !== null && sourceB !== null && sourceA.chunkId === sourceB.chunkId) {
      problems.push({
        where: `${where}`,
        message: "sourceA and sourceB reference the same chunk; a disagreement needs two passages",
      });
    }
    if (
      sourceA !== null &&
      sourceB !== null &&
      sourceA.file !== null &&
      sourceB.file !== null &&
      sourceA.file === sourceB.file
    ) {
      problems.push({
        where: `${where}`,
        message: "sourceA and sourceB quote the same file; a disagreement needs two documents",
      });
    }

    let valueA: string | null = null;
    let valueB: string | null = null;
    if (!isRecord(raw.conflictingValues)) {
      problems.push({
        where: `${where}.conflictingValues`,
        message: "must be an object with sourceA and sourceB values",
      });
    } else {
      valueA = annotationText(
        raw.conflictingValues.sourceA,
        `${where}.conflictingValues.sourceA`,
        "sourceA value",
        problems,
      );
      valueB = annotationText(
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

    if (valueA !== null && sourceA !== null && sourceA.quote !== null) {
      if (!normalizeValue(sourceA.quote).includes(normalizeValue(valueA))) {
        problems.push({
          where: `${where}.conflictingValues.sourceA`,
          message: "is not contained in the quoted passage",
        });
      }
    }
    if (
      valueB !== null &&
      sourceB !== null &&
      sourceB.quote !== null &&
      divergenceType !== "omission"
    ) {
      if (!normalizeValue(sourceB.quote).includes(normalizeValue(valueB))) {
        problems.push({
          where: `${where}.conflictingValues.sourceB`,
          message: "is not contained in the quoted passage",
        });
      }
    }

    // A subset is not a disagreement: neither quote may contain the other,
    // and neither value may be stated by the other source's quote.
    if (sourceA !== null && sourceB !== null && sourceA.quote !== null && sourceB.quote !== null) {
      const quoteA = normalizeValue(sourceA.quote);
      const quoteB = normalizeValue(sourceB.quote);
      if (quoteA.includes(quoteB) || quoteB.includes(quoteA)) {
        problems.push({
          where: `${where}.sourceB.quote`,
          message:
            "one quoted passage is contained in the other; that is a subset, not a disagreement",
        });
      }
      if (valueA !== null && valueB !== null) {
        const normalizedA = normalizeValue(valueA);
        const normalizedB = normalizeValue(valueB);
        if (
          (normalizedA.length >= 6 && quoteB.includes(normalizedA)) ||
          (normalizedB.length >= 6 && quoteA.includes(normalizedB))
        ) {
          problems.push({
            where: `${where}.conflictingValues`,
            message:
              "one value is stated by the other source's quoted passage; that is agreement, not a disagreement",
          });
        }
      }
    }

    if (divergenceType === "omission") {
      const omittedA = annotationText(
        raw.omittedTextA,
        `${where}.omittedTextA`,
        "omittedTextA",
        problems,
      );
      const omittedB = annotationText(
        raw.omittedTextB,
        `${where}.omittedTextB`,
        "omittedTextB",
        problems,
      );
      const display = annotationText(raw.display, `${where}.display`, "display", problems);
      for (const [label, side] of [
        ["A", sourceA],
        ["B", sourceB],
      ] as const) {
        if (side === null || side.sectionStart === null || side.sectionEnd === null) {
          problems.push({
            where: `${where}.source${label}`,
            message: "an omission record needs the complete section span (sectionStart/sectionEnd)",
          });
        }
      }
      if (
        sourceA !== null &&
        sourceA.sectionStart !== null &&
        sourceA.sectionEnd !== null &&
        sourceA.start !== null &&
        sourceA.end !== null
      ) {
        if (sourceA.start < sourceA.sectionStart || sourceA.end > sourceA.sectionEnd) {
          problems.push({
            where: `${where}.sourceA.quote`,
            message: "must lie inside the recorded section span",
          });
        }
      }
      if (sourceB !== null && sourceB.sectionStart !== null && sourceB.sectionEnd !== null) {
        if (sourceB.start !== sourceB.sectionStart || sourceB.end !== sourceB.sectionEnd) {
          problems.push({
            where: `${where}.sourceB`,
            message:
              "must quote the complete section: start/end must equal sectionStart/sectionEnd",
          });
        }
      }
      if (omittedA !== null && sourceA !== null && sourceA.quote !== null) {
        if (!foldText(sourceA.quote).includes(foldText(omittedA))) {
          problems.push({
            where: `${where}.omittedTextA`,
            message: "must appear in source A's quote",
          });
        }
      }
      if (omittedB !== null && sourceB !== null && sourceB.quote !== null) {
        if (foldText(sourceB.quote).includes(foldText(omittedB))) {
          problems.push({
            where: `${where}.omittedTextB`,
            message: "must be absent from source B's complete section",
          });
        }
      }
      if (display !== null) {
        if (!/b is silent/iu.test(display)) {
          problems.push({
            where: `${where}.display`,
            message: 'must say "B is silent"; never imply that B found the claim safe',
          });
        }
        if (/\b(safe|safety|no risk|risk-free|harmless)\b/iu.test(display)) {
          problems.push({
            where: `${where}.display`,
            message: "must not imply that the omission means safety",
          });
        }
      }
      if (valueB !== null && normalizeValue(valueB) !== OMISSION_SILENT_VALUE) {
        problems.push({
          where: `${where}.conflictingValues.sourceB`,
          message: `must be "${OMISSION_SILENT_VALUE}" for an omission record`,
        });
      }
    } else if (divergenceType === "contradiction") {
      for (const field of ["omittedTextA", "omittedTextB", "display"] as const) {
        if (raw[field] !== undefined) {
          problems.push({
            where: `${where}.${field}`,
            message: "belongs only to an omission record",
          });
        }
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

    let retainedSourceId: string | null = null;
    if (raw.retainedSourceId !== undefined || annotationMode === "machine_assisted") {
      retainedSourceId = annotationText(
        raw.retainedSourceId,
        `${where}.retainedSourceId`,
        "retainedSourceId",
        problems,
      );
      if (
        retainedSourceId !== null &&
        retainedSource !== null &&
        sourceA !== null &&
        sourceB !== null
      ) {
        const expected = retainedSource === "A" ? sourceA.sourceId : sourceB.sourceId;
        if (retainedSourceId !== expected) {
          problems.push({
            where: `${where}.retainedSourceId`,
            message: `must be ${expected}, the sourceId of the retained passage`,
          });
        }
      }
    }

    if (raw.rationale !== undefined || annotationMode === "machine_assisted") {
      annotationText(raw.rationale, `${where}.rationale`, "rationale", problems);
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

    const annotator = annotationText(raw.annotator, `${where}.annotator`, "annotator", problems);
    if (annotationMode === "machine_assisted") {
      if (annotator !== null && annotator !== MACHINE_ANNOTATOR) {
        problems.push({
          where: `${where}.annotator`,
          message: `must be "${MACHINE_ANNOTATOR}" in a machine-assisted record`,
        });
      }
      if (raw.annotatorRole !== MACHINE_ANNOTATOR) {
        problems.push({
          where: `${where}.annotatorRole`,
          message: `must be "${MACHINE_ANNOTATOR}" in a machine-assisted record`,
        });
      }
      if (raw.reviewStatus !== MACHINE_REVIEW_STATUS) {
        problems.push({
          where: `${where}.reviewStatus`,
          message: `must be "${MACHINE_REVIEW_STATUS}"; a machine never claims pharmacist review`,
        });
      }
    } else {
      if (raw.annotatorRole !== "pharmacist") {
        problems.push({
          where: `${where}.annotatorRole`,
          message: 'must be "pharmacist"',
        });
      }
      if (raw.reviewStatus !== undefined && raw.reviewStatus !== MACHINE_REVIEW_STATUS) {
        problems.push({
          where: `${where}.reviewStatus`,
          message: `must be "${MACHINE_REVIEW_STATUS}" when present on a machine-assisted record`,
        });
      }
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
      retainedSource !== null &&
      medicineId.length > 0 &&
      sectionCode.length > 0 &&
      !isPlaceholder(medicineId) &&
      !isPlaceholder(sectionCode)
    ) {
      records.push({
        line: lineNumber,
        recordId,
        medicineId,
        sectionCode,
        claimType,
        claimScope,
        conflictType,
        sourceA,
        sourceB,
        retainedSource,
        retainedSourceId,
        authorityOverrideReason,
      });
    }
  }

  return { objectLines, pairs, records };
}

interface FrontMatterFacts {
  readonly sourceId: string | null;
  readonly authorityLevel: number | null;
  readonly artifactId: string | null;
  readonly medicineIds: readonly string[];
}

/** Minimal front-matter reader: the cleaned corpus documents are a fixed YAML shape. */
function frontMatterFacts(text: string): FrontMatterFacts {
  const lines = text.split("\n");
  let dashes = 0;
  let end = 0;
  let consumed = 0;
  for (const line of lines) {
    consumed += line.length + 1;
    if (line.trim() === "---") {
      dashes += 1;
      if (dashes === 2) {
        end = consumed;
        break;
      }
    }
  }
  const front = text.slice(0, end);
  const scalar = (key: string): string | null => {
    const match = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "mu"));
    if (!match) return null;
    return match[1]!.trim().replace(/^['"]|['"]$/gu, "");
  };
  const authorityRaw = scalar("authority_level");
  const idsBlock = front.match(/^medicine_ids:\n((?:- .*\n?)*)/mu)?.[1] ?? "";
  const medicineIds = idsBlock
    .split("\n")
    .map((line) => line.replace(/^- /u, "").trim())
    .filter((id) => id.length > 0);
  return {
    sourceId: scalar("source_id"),
    authorityLevel:
      authorityRaw !== null && /^\d+$/u.test(authorityRaw) ? Number(authorityRaw) : null,
    artifactId: scalar("artifact_id"),
    medicineIds,
  };
}

/**
 * Re-reads the source file and checks the annotation against it: the quote is
 * exactly the file text at the recorded offsets, the source id and authority
 * level are the document's own, the chunk id derives from its artifact id, and
 * the medicine is one the document declares.
 */
function verifySourceEvidence(
  where: string,
  medicineId: string,
  source: AuthoritySource,
  resolver: SourceFileResolver,
  problems: DisagreementProblem[],
): boolean {
  if (
    source.file === null ||
    source.quote === null ||
    source.start === null ||
    source.end === null
  ) {
    problems.push({ where, message: "has no complete file/quote/start/end evidence" });
    return false;
  }
  const text = resolver(source.file);
  if (text === null) {
    problems.push({ where: `${where}.file`, message: `cannot read ${source.file}` });
    return false;
  }
  if (source.end > text.length) {
    problems.push({
      where: `${where}.end`,
      message: `is past the end of ${source.file} (${text.length} characters)`,
    });
    return false;
  }
  if (text.slice(source.start, source.end) !== source.quote) {
    problems.push({
      where: `${where}.quote`,
      message: `does not match ${source.file} at offsets ${source.start}-${source.end}`,
    });
    return false;
  }
  const facts = frontMatterFacts(text);
  if (facts.sourceId !== source.sourceId) {
    problems.push({
      where: `${where}.sourceId`,
      message: `is "${source.sourceId}" but ${source.file} declares "${facts.sourceId ?? "<none>"}"`,
    });
  }
  if (facts.authorityLevel !== source.authorityLevel) {
    problems.push({
      where: `${where}.authorityLevel`,
      message: `is ${source.authorityLevel} but ${source.file} declares ${facts.authorityLevel ?? "<none>"}`,
    });
  }
  if (facts.artifactId !== null && source.chunkId !== `${facts.artifactId}@${source.start}`) {
    problems.push({
      where: `${where}.chunkId`,
      message: `must be "${facts.artifactId}@${source.start}" (the document artifact id and the quote offset)`,
    });
  }
  if (facts.medicineIds.length > 0 && !facts.medicineIds.includes(medicineId)) {
    problems.push({
      where: `${where}`,
      message: `${source.file} does not declare medicine ${medicineId}`,
    });
  }
  return true;
}

/**
 * Pure verification: manifest JSON text plus annotation JSONL text in, report
 * out. The test suite drives this function with temporary in-memory fixtures.
 * When a source-file resolver is supplied, every recorded quote is re-read from
 * the corpus and checked at its offsets.
 */
export function verifyDisagreementTexts(
  manifestText: string,
  annotationText: string,
  options: VerifyOptions = {},
): DisagreementReport {
  const problems: DisagreementProblem[] = [];
  const notes: string[] = [];
  const manifest = readManifest(manifestText, problems);
  const claimTypes = new Set<string>(manifest?.claimTypes ?? CLAIM_TYPES);
  const read = readAnnotationLines(
    annotationText,
    {
      claimTypes,
      annotationMode: manifest?.annotationMode ?? "pharmacist",
      requireSourceEvidence: manifest?.requireSourceEvidence ?? false,
    },
    problems,
  );
  const resolver = options.resolveSourceFile;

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
    if (
      manifest.annotationMode === "machine_assisted" &&
      manifest.reviewStatus !== MACHINE_REVIEW_STATUS
    ) {
      problems.push({
        where: "manifest.review_status",
        message: `must be "${MACHINE_REVIEW_STATUS}" while annotation_mode is machine_assisted`,
      });
    }
    if (
      manifest.reviewStatus === MACHINE_REVIEW_STATUS &&
      manifest.annotationMode !== "machine_assisted"
    ) {
      problems.push({
        where: "manifest.annotation_mode",
        message: `must be "machine_assisted" while review_status is "${MACHINE_REVIEW_STATUS}"`,
      });
    }
    if (manifest.requireSourceEvidence && resolver === undefined) {
      problems.push({
        where: "annotations",
        message: "the manifest requires source evidence but no source-file resolver was supplied",
      });
    }
  }

  let evidenceQuotesVerified = 0;
  const sourcePairLines = new Map<string, number>();
  for (const record of read.records) {
    const pairKey = [record.sourceA.chunkId, record.sourceB.chunkId].sort().join("\u0000");
    const previous = sourcePairLines.get(pairKey);
    if (previous !== undefined) {
      problems.push({
        where: `annotations.jsonl:${record.line}`,
        message: `the same two passages are already annotated on line ${previous}`,
      });
    } else {
      sourcePairLines.set(pairKey, record.line);
    }
    if (resolver !== undefined) {
      if (
        record.sourceA.file !== null &&
        verifySourceEvidence(
          `annotations.jsonl:${record.line}.sourceA`,
          record.medicineId,
          record.sourceA,
          resolver,
          problems,
        )
      ) {
        evidenceQuotesVerified += 1;
      }
      if (
        record.sourceB.file !== null &&
        verifySourceEvidence(
          `annotations.jsonl:${record.line}.sourceB`,
          record.medicineId,
          record.sourceB,
          resolver,
          problems,
        )
      ) {
        evidenceQuotesVerified += 1;
      }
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
  } else if (manifest !== null && manifest.reviewStatus === MACHINE_REVIEW_STATUS) {
    verdict = "PASS_PENDING_PHARMACIST_REVIEW";
    notes.push(
      "the machine-assisted annotations are valid, but a pharmacist has not reviewed them; this is not a pharmacist PASS",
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
  if (resolver !== undefined) {
    notes.push(
      "every recorded quote was re-read from its corpus file: offsets, source id, authority level, chunk id and medicine id are checked",
    );
  } else {
    notes.push(
      "the verifier checks the record, not the annotator's credentials, and it does not resolve chunk ids against the corpus",
    );
  }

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
      evidenceQuotesVerified,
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
    "Exit codes: 0 PASS or PASS_PENDING_PHARMACIST_REVIEW, 1 FAIL, 2 INSUFFICIENT_ANNOTATIONS.",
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
  lines.push(`evidence quotes verified ${report.counts.evidenceQuotesVerified}`);
  for (const note of report.notes) lines.push(`note: ${note}`);
  for (const problem of report.problems) lines.push(`  ${problem.where}: ${problem.message}`);
  if (report.verdict === "INSUFFICIENT_ANNOTATIONS") {
    lines.push(
      "insufficient annotations: a pharmacist must add real, labelled disagreements before this can pass.",
    );
  }
  if (report.verdict === "PASS_PENDING_PHARMACIST_REVIEW") {
    lines.push(
      "pending pharmacist review: the machine-assisted record is valid, but no pharmacist has reviewed it.",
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
  const report = verifyDisagreementTexts(manifestText, annotationText, {
    resolveSourceFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    },
  });
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderReport(report)}\n`);
  }
  process.exitCode =
    report.verdict === "PASS" || report.verdict === "PASS_PENDING_PHARMACIST_REVIEW"
      ? 0
      : report.verdict === "INSUFFICIENT_ANNOTATIONS"
        ? 2
        : 1;
}

if (import.meta.main) {
  void main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`source-disagreement verification failed: ${describe(error)}`);
    process.exitCode = 1;
  });
}
