/**
 * Machine-assisted builder for the source-disagreement annotation record.
 *
 *   bun tooling/rules/scripts/build-source-disagreements.ts
 *   bun tooling/rules/scripts/build-source-disagreements.ts --check
 *
 * The record specs live in `tooling/rules/eval/disagreements/record-specs.json`.
 * Each spec names two cleaned-corpus documents and the marker text that starts
 * and ends the quoted passage. The builder reads the files, computes the exact
 * offsets (JavaScript string indices into the file read as UTF-8), and refuses
 * to write anything unless:
 *
 * - both markers resolve unambiguously inside the file,
 * - the conflicting values are literal substrings of their quotes,
 * - the medicine is declared by both documents,
 * - the two documents have different source ids and authority levels.
 *
 * It writes `tooling/rules/eval/disagreements/annotations.jsonl`. It does not
 * judge the clinical decision: the retained source, the rationale and the
 * retention reason are part of the spec and are reviewed by a pharmacist
 * later. `--check` regenerates in memory and fails on drift instead of writing.
 */
import { readFileSync, writeFileSync } from "node:fs";

const ANNOTATIONS = "tooling/rules/eval/disagreements/annotations.jsonl";
const SPECS = "tooling/rules/eval/disagreements/record-specs.json";
const MACHINE_REVIEW_STATUS = "machine_annotated_pending_pharmacist_review";
const MAX_SPAN = 1600;

interface SourceSpec {
  readonly file: string;
  readonly startMarker?: string;
  readonly endMarker?: string;
  /** Must be a literal substring of the resolved quote. */
  readonly value: string;
  /** What the record shows as this side's conflicting value; defaults to `value`. */
  readonly conflictingValue?: string;
  /** Front-matter section code whose complete span is recorded. */
  readonly sectionCode?: string;
  /** `section`: the quote is the complete section span instead of markers. */
  readonly quoteMode?: "section";
}

interface RecordSpec {
  readonly recordId: string;
  readonly medicineId: string;
  readonly sectionCode: string;
  readonly claimType: string;
  readonly claimTypeNote?: string;
  readonly claimScope: "clinical" | "registration";
  readonly parameterClass: "substance" | "product";
  readonly divergenceType: "contradiction" | "omission";
  readonly omittedTextA?: string;
  readonly omittedTextB?: string;
  readonly display?: string;
  readonly conflictType: "numeric" | "complementary" | "opinion" | "freshness" | "authority";
  readonly routeA: string;
  readonly routeB: string;
  readonly formA: string;
  readonly formB: string;
  readonly strengthA: string;
  readonly strengthB: string;
  readonly populationA: string;
  readonly populationB: string;
  readonly equivalenceNote: string;
  readonly refutationAttempt: string;
  readonly sourceA: SourceSpec;
  readonly sourceB: SourceSpec;
  readonly retainedSource: "A" | "B";
  readonly retentionReason: string;
  readonly rationale: string;
}

const RECORDS = JSON.parse(readFileSync(SPECS, "utf8")) as readonly RecordSpec[];

interface Facts {
  readonly artifactId: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly medicineIds: readonly string[];
  readonly bodyStart: number;
  readonly sections: readonly {
    readonly code: string;
    readonly start: number;
    readonly end: number;
  }[];
}

function frontMatter(text: string): Facts {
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
  const scalar = (key: string): string => {
    const match = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "mu"));
    return match?.[1]?.trim().replace(/^['"]|['"]$/gu, "") ?? "";
  };
  const idsBlock = front.match(/^medicine_ids:\n((?:- .*\n?)*)/mu)?.[1] ?? "";
  const medicineIds = idsBlock
    .split("\n")
    .map((line) => line.replace(/^- /u, "").trim())
    .filter((id) => id.length > 0);

  const sections: { code: string; start: number; end: number }[] = [];
  let current: { code?: string; start?: number; end?: number } = {};
  for (const line of front.split("\n")) {
    const code = line.match(/^- code: (.*)$/u);
    if (code) {
      if (current.code && current.start !== undefined && current.end !== undefined) {
        sections.push({ code: current.code, start: current.start, end: current.end });
      }
      current = { code: code[1]!.trim() };
      continue;
    }
    const start = line.match(/^ {2}start_char: (\d+)$/u);
    if (start) current.start = Number(start[1]);
    const end = line.match(/^ {2}end_char: (\d+)$/u);
    if (end) current.end = Number(end[1]);
  }
  if (current.code && current.start !== undefined && current.end !== undefined) {
    sections.push({ code: current.code, start: current.start, end: current.end });
  }

  return {
    artifactId: scalar("artifact_id"),
    sourceId: scalar("source_id"),
    authorityLevel: Number(scalar("authority_level")),
    medicineIds,
    bodyStart: end,
    sections,
  };
}

interface Resolved {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly quote: string;
  readonly sectionStart: number | null;
  readonly sectionEnd: number | null;
}

function resolve(spec: SourceSpec): Resolved {
  const text = readFileSync(spec.file, "utf8");
  const facts = frontMatter(text);
  let start: number;
  let end: number;
  if (spec.quoteMode === "section") {
    if (!spec.sectionCode) {
      throw new Error(`${spec.file}: quoteMode "section" needs a sectionCode`);
    }
    const matches = facts.sections.filter((section) => section.code === spec.sectionCode);
    if (matches.length !== 1) {
      throw new Error(
        `${spec.file}: expected exactly one "${spec.sectionCode}" section, found ${matches.length}`,
      );
    }
    start = facts.bodyStart + matches[0]!.start;
    end = facts.bodyStart + matches[0]!.end;
  } else {
    let from = 0;
    let found: { start: number; end: number } | null = null;
    for (;;) {
      const candidate = text.indexOf(spec.startMarker ?? "", from);
      if (candidate < 0) break;
      const endIndex = text.indexOf(spec.endMarker ?? "", candidate);
      if (endIndex >= 0 && endIndex - candidate <= MAX_SPAN) {
        found = { start: candidate, end: endIndex + (spec.endMarker ?? "").length };
        break;
      }
      from = candidate + 1;
    }
    if (found === null) {
      throw new Error(`${spec.file}: markers not found within ${MAX_SPAN} characters`);
    }
    start = found.start;
    end = found.end;
  }
  const quote = text.slice(start, end);
  if (!quote.includes(spec.value)) {
    throw new Error(
      `${spec.file}: value ${JSON.stringify(spec.value)} is not a literal substring of ${JSON.stringify(quote.slice(0, 120))}...`,
    );
  }
  let sectionStart: number | null = null;
  let sectionEnd: number | null = null;
  if (spec.sectionCode) {
    const containing = facts.sections.filter(
      (section) =>
        section.code === spec.sectionCode &&
        facts.bodyStart + section.start <= start &&
        facts.bodyStart + section.end >= end,
    );
    if (containing.length === 0) {
      throw new Error(`${spec.file}: no "${spec.sectionCode}" section contains the quote`);
    }
    const smallest = containing.reduce((left, right) =>
      right.end - right.start < left.end - left.start ? right : left,
    );
    sectionStart = facts.bodyStart + smallest.start;
    sectionEnd = facts.bodyStart + smallest.end;
  }
  return { text, start, end, quote, sectionStart, sectionEnd };
}

function buildRecord(spec: RecordSpec): Record<string, unknown> {
  const a = resolve(spec.sourceA);
  const b = resolve(spec.sourceB);
  const factsA = frontMatter(a.text);
  const factsB = frontMatter(b.text);
  if (factsA.sourceId === factsB.sourceId) {
    throw new Error(`${spec.recordId}: both passages come from ${factsA.sourceId}`);
  }
  if (factsA.authorityLevel === factsB.authorityLevel) {
    throw new Error(`${spec.recordId}: both sources have authority ${factsA.authorityLevel}`);
  }
  for (const [label, facts] of [
    ["A", factsA],
    ["B", factsB],
  ] as const) {
    if (!facts.medicineIds.includes(spec.medicineId)) {
      throw new Error(`${spec.recordId}: source ${label} does not declare ${spec.medicineId}`);
    }
  }
  const source = (resolved: Resolved, facts: Facts, file: string) => ({
    chunkId: `${facts.artifactId}@${resolved.start}`,
    sourceId: facts.sourceId,
    authorityLevel: facts.authorityLevel,
    citation: `${facts.artifactId} · ${spec.sectionCode} · ${resolved.start}-${resolved.end}`,
    file,
    quote: resolved.quote,
    start: resolved.start,
    end: resolved.end,
    ...(resolved.sectionStart !== null && resolved.sectionEnd !== null
      ? { sectionStart: resolved.sectionStart, sectionEnd: resolved.sectionEnd }
      : {}),
  });
  const sourceA = source(a, factsA, spec.sourceA.file);
  const sourceB = source(b, factsB, spec.sourceB.file);
  if (spec.divergenceType === "omission") {
    if (sourceA.sectionStart === undefined || sourceB.sectionStart === undefined) {
      throw new Error(`${spec.recordId}: an omission needs section spans on both sources`);
    }
    if (!spec.omittedTextA || !spec.omittedTextB || !spec.display) {
      throw new Error(`${spec.recordId}: an omission needs omittedTextA, omittedTextB and display`);
    }
    if (!sourceA.quote.includes(spec.omittedTextA)) {
      throw new Error(`${spec.recordId}: omittedTextA is not in source A's quote`);
    }
    const folded = (value: string) =>
      value
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();
    if (folded(sourceB.quote).includes(folded(spec.omittedTextB))) {
      throw new Error(`${spec.recordId}: omittedTextB is present in source B's section`);
    }
  }
  const retained = spec.retainedSource === "A" ? sourceA : sourceB;
  return {
    schemaVersion: 1,
    recordId: spec.recordId,
    medicineId: spec.medicineId,
    sectionCode: spec.sectionCode,
    claimSection: spec.sectionCode,
    claimScope: spec.claimScope,
    parameterClass: spec.parameterClass,
    divergenceType: spec.divergenceType,
    ...(spec.omittedTextA ? { omittedTextA: spec.omittedTextA } : {}),
    ...(spec.omittedTextB ? { omittedTextB: spec.omittedTextB } : {}),
    ...(spec.display ? { display: spec.display } : {}),
    routeA: spec.routeA,
    routeB: spec.routeB,
    formA: spec.formA,
    formB: spec.formB,
    strengthA: spec.strengthA,
    strengthB: spec.strengthB,
    populationA: spec.populationA,
    populationB: spec.populationB,
    equivalenceNote: spec.equivalenceNote,
    refutationAttempt: spec.refutationAttempt,
    claimType: spec.claimType,
    ...(spec.claimTypeNote ? { claimTypeNote: spec.claimTypeNote } : {}),
    sourceA,
    sourceB,
    conflictingValues: {
      sourceA: spec.sourceA.conflictingValue ?? spec.sourceA.value,
      sourceB: spec.sourceB.conflictingValue ?? spec.sourceB.value,
    },
    conflictType: spec.conflictType,
    retainedSource: spec.retainedSource,
    retainedSourceId: retained.sourceId,
    retentionReason: spec.retentionReason,
    rationale: spec.rationale,
    authorityOverrideReason: "",
    annotator: "machine-assisted",
    annotatorRole: "machine-assisted",
    reviewStatus: MACHINE_REVIEW_STATUS,
    annotationDate: "2026-12-10",
  };
}

const output = `${RECORDS.map((spec) => JSON.stringify(buildRecord(spec))).join("\n")}\n`;
const check = process.argv.includes("--check");
if (check) {
  const current = readFileSync(ANNOTATIONS, "utf8");
  if (current !== output) {
    console.error(`${ANNOTATIONS} is out of date; run without --check to rewrite it`);
    process.exitCode = 1;
  } else {
    console.log(`${ANNOTATIONS} is up to date (${RECORDS.length} records)`);
  }
} else {
  writeFileSync(ANNOTATIONS, output);
  console.log(`wrote ${ANNOTATIONS} (${RECORDS.length} records)`);
}
