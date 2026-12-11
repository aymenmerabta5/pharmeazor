import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { verifyDisagreementTexts, type SourceFileResolver } from "./verify-source-disagreements";

/**
 * These tests are self-contained: they build a small fixture corpus (source
 * documents with front matter plus annotation records) in a temporary
 * directory and drive the verifier against it. They never read
 * `tooling/cleaning-lab/output`, which is gitignored and absent in CI.
 *
 * The real annotation record is verified against the real corpus by the
 * separate integration entry point:
 *
 *   bun tooling/rules/scripts/verify-source-disagreements.ts
 *
 * That command fails closed when the corpus is missing (the verifier reports
 * "cannot read" for every quoted file); it is not part of this unit test run.
 */

const FIXTURE_DIR = resolve(import.meta.dir, "../eval/disagreements");
const CORPUS = mkdtempSync(join(tmpdir(), "wp2-disagreements-"));
mkdirSync(join(CORPUS, "fixtures"), { recursive: true });

afterAll(() => {
  rmSync(CORPUS, { recursive: true, force: true });
});

const resolver: SourceFileResolver = (path) => {
  try {
    return readFileSync(join(CORPUS, path), "utf8");
  } catch {
    return null;
  }
};

interface FixtureFacts {
  readonly artifactId: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly medicineIds: readonly string[];
  readonly sections?: readonly { readonly code: string; readonly marker: string }[];
}

/** Writes a fixture document and returns its text and section spans. */
function writeDocument(path: string, facts: FixtureFacts, body: string): string {
  const sections = (facts.sections ?? []).map((section) => {
    const start = body.indexOf(section.marker);
    if (start < 0) throw new Error(`section marker not found: ${section.marker}`);
    return { code: section.code, start, end: start + section.marker.length };
  });
  const lines = [
    "---",
    `artifact_id: ${facts.artifactId}`,
    `source_id: ${facts.sourceId}`,
    `authority_level: ${facts.authorityLevel}`,
    "medicine_ids:",
    ...facts.medicineIds.map((id) => `- ${id}`),
  ];
  if (sections.length > 0) {
    lines.push("sections:");
    for (const section of sections) {
      lines.push(
        `- code: ${section.code}`,
        `  heading: ${section.code}`,
        "  level: 1",
        `  start_char: ${section.start}`,
        `  end_char: ${section.end}`,
      );
    }
  }
  lines.push("---");
  const text = `${lines.join("\n")}\n${body}`;
  writeFileSync(join(CORPUS, path), text);
  return text;
}

function quoteAt(text: string, quote: string): number {
  const start = text.indexOf(quote);
  if (start < 0) throw new Error(`quote not found: ${quote}`);
  return start;
}

interface FixtureSet {
  readonly manifestText: string;
  readonly annotationText: string;
}

const REVIEW_STATUS = "machine_annotated_pending_pharmacist_review";

function manifest(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 1,
    dataset_id: "source-disagreements-fixture",
    review_status: REVIEW_STATUS,
    annotation_file: "annotations.jsonl",
    template_file: "annotation-template.jsonl",
    annotator_requirement: "pharmacist",
    annotation_mode: "machine_assisted",
    claim_types: ["max_dose", "contraindication", "interaction_level", "indication", "other"],
    thresholds: {
      min_records: 10,
      require_distinct_medicine_section_pairs: true,
      authority_override_requires_reason: true,
      require_source_evidence: true,
    },
    record_counts: { annotated: 10, distinct_medicine_section_pairs: 10 },
    ...overrides,
  });
}

/**
 * Ten valid records: nine contradictions and one omission. Every quoted file
 * is written to the temporary corpus and every offset is computed from it.
 */
function fixtures(): FixtureSet {
  const records: Record<string, unknown>[] = [];
  for (let index = 1; index <= 9; index += 1) {
    const medicineId = `MED90${index}`;
    const suffix = String(index).padStart(2, "0");
    const valueA = `${10 + index} mg`;
    const valueB = `${20 + index} mg`;
    const bodyA = `La dose maximale est de ${valueA} par jour.`;
    const bodyB = `La dose maximale est de ${valueB} par jour.`;
    const textA = writeDocument(
      `fixtures/A_${suffix}.md`,
      {
        artifactId: `FIX_A_${suffix}`,
        sourceId: "ANPP_RCP",
        authorityLevel: 1,
        medicineIds: [medicineId],
      },
      bodyA,
    );
    const textB = writeDocument(
      `fixtures/B_${suffix}.md`,
      {
        artifactId: `FIX_B_${suffix}`,
        sourceId: "BDPM_FR",
        authorityLevel: 3,
        medicineIds: [medicineId],
      },
      bodyB,
    );
    const startA = quoteAt(textA, bodyA);
    const startB = quoteAt(textB, bodyB);
    records.push({
      schemaVersion: 1,
      recordId: `DA-${suffix}`,
      medicineId,
      sectionCode: "dosage",
      claimSection: "dosage",
      claimScope: "clinical",
      parameterClass: "substance",
      divergenceType: "contradiction",
      routeA: "oral",
      routeB: "oral",
      formA: "tablet",
      formB: "tablet",
      strengthA: "100 mg tablet",
      strengthB: "100 mg tablet",
      populationA: "adult",
      populationB: "adult",
      equivalenceNote: "",
      claimType: "max_dose",
      sourceA: {
        chunkId: `FIX_A_${suffix}@${startA}`,
        sourceId: "ANPP_RCP",
        authorityLevel: 1,
        citation: `FIX_A_${suffix} · dosage · ${startA}`,
        file: `fixtures/A_${suffix}.md`,
        quote: bodyA,
        start: startA,
        end: startA + bodyA.length,
      },
      sourceB: {
        chunkId: `FIX_B_${suffix}@${startB}`,
        sourceId: "BDPM_FR",
        authorityLevel: 3,
        citation: `FIX_B_${suffix} · dosage · ${startB}`,
        file: `fixtures/B_${suffix}.md`,
        quote: bodyB,
        start: startB,
        end: startB + bodyB.length,
      },
      conflictingValues: { sourceA: valueA, sourceB: valueB },
      conflictType: "numeric",
      retainedSource: "A",
      retainedSourceId: "ANPP_RCP",
      retentionReason: "TEST FIXTURE: ANPP is the official Algerian source.",
      rationale: "TEST FIXTURE: the two documents state different maxima.",
      refutationAttempt: "TEST FIXTURE: searched both documents for the other value; absent.",
      authorityOverrideReason: "",
      annotator: "machine-assisted",
      annotatorRole: "machine-assisted",
      reviewStatus: REVIEW_STATUS,
      annotationDate: "2026-12-10",
    });
  }

  // Omission: A states a contraindication, B's complete section is silent.
  const medicineId = "MED910";
  const sectionMarkerA = "Contre-indication : hépatite aiguë.";
  const sectionMarkerB = "Contre-indication : hypersensibilité.";
  const bodyA = `## 4.3 Contre-indications\n\n${sectionMarkerA}\n\nFin de section A.`;
  const bodyB = `## 4.3 Contre-indications\n\n${sectionMarkerB}\n\nFin de section B.`;
  const textA = writeDocument(
    "fixtures/A_10.md",
    {
      artifactId: "FIX_A_10",
      sourceId: "ANPP_RCP",
      authorityLevel: 1,
      medicineIds: [medicineId],
      sections: [{ code: "contraindications", marker: sectionMarkerA }],
    },
    bodyA,
  );
  const textB = writeDocument(
    "fixtures/B_10.md",
    {
      artifactId: "FIX_B_10",
      sourceId: "BDPM_FR",
      authorityLevel: 3,
      medicineIds: [medicineId],
      sections: [{ code: "contraindications", marker: sectionMarkerB }],
    },
    bodyB,
  );
  const quoteA = sectionMarkerA;
  const startA = quoteAt(textA, quoteA);
  const bodyStartB = textB.indexOf(bodyB);
  const sectionStartB = bodyStartB + bodyB.indexOf(sectionMarkerB);
  const sectionEndB = sectionStartB + sectionMarkerB.length;
  const sectionStartA = textA.indexOf(sectionMarkerA);
  const sectionEndA = sectionStartA + sectionMarkerA.length;
  records.push({
    schemaVersion: 1,
    recordId: "DA-10",
    medicineId,
    sectionCode: "contraindications",
    claimSection: "contraindications",
    claimScope: "clinical",
    parameterClass: "substance",
    divergenceType: "omission",
    omittedTextA: "hépatite aiguë",
    omittedTextB: "hépatite aiguë",
    display: "A states that acute hepatitis is a contraindication; B is silent.",
    routeA: "oral",
    routeB: "rectal",
    formA: "tablet",
    formB: "suppository",
    strengthA: "100 mg tablet",
    strengthB: "100 mg suppository",
    populationA: "general",
    populationB: "general",
    equivalenceNote: "TEST FIXTURE: the restriction is systemic, not route-dependent.",
    claimType: "contraindication",
    sourceA: {
      chunkId: `FIX_A_10@${startA}`,
      sourceId: "ANPP_RCP",
      authorityLevel: 1,
      citation: `FIX_A_10 · contraindications · ${startA}`,
      file: "fixtures/A_10.md",
      quote: quoteA,
      start: startA,
      end: startA + quoteA.length,
      sectionStart: sectionStartA,
      sectionEnd: sectionEndA,
    },
    sourceB: {
      chunkId: `FIX_B_10@${sectionStartB}`,
      sourceId: "BDPM_FR",
      authorityLevel: 3,
      citation: `FIX_B_10 · contraindications · ${sectionStartB}`,
      file: "fixtures/B_10.md",
      quote: sectionMarkerB,
      start: sectionStartB,
      end: sectionEndB,
      sectionStart: sectionStartB,
      sectionEnd: sectionEndB,
    },
    conflictingValues: { sourceA: "hépatite aiguë", sourceB: "silent" },
    conflictType: "authority",
    retainedSource: "A",
    retainedSourceId: "ANPP_RCP",
    retentionReason: "TEST FIXTURE: ANPP is the official Algerian source.",
    rationale: "TEST FIXTURE: A states the restriction, B's complete section is silent.",
    refutationAttempt: "TEST FIXTURE: read B's complete section; the text is absent.",
    authorityOverrideReason: "",
    annotator: "machine-assisted",
    annotatorRole: "machine-assisted",
    reviewStatus: REVIEW_STATUS,
    annotationDate: "2026-12-10",
  });

  return {
    manifestText: manifest(),
    annotationText: `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
  };
}

function recordsOf(annotationText: string): Record<string, unknown>[] {
  return annotationText
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function jsonl(records: readonly Record<string, unknown>[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}

function verify(annotationText: string, manifestText: string = manifest()) {
  return verifyDisagreementTexts(manifestText, annotationText, {
    resolveSourceFile: resolver,
  });
}

describe("self-contained fixture corpus", () => {
  test("a complete valid fixture set is pending pharmacist review, never PASS", () => {
    const { manifestText, annotationText } = fixtures();
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: resolver,
    });
    expect(report.problems).toEqual([]);
    expect(report.verdict).toBe("PASS_PENDING_PHARMACIST_REVIEW");
    expect(report.counts.records).toBe(10);
    expect(report.counts.distinctMedicineSectionPairs).toBe(10);
    expect(report.counts.evidenceQuotesVerified).toBe(20);
    expect(report.counts.retainedByHigherAuthority).toBe(10);
    expect(report.counts.retainedByOverride).toBe(0);
  });

  test("an empty annotation file is insufficient, never PASS", () => {
    const report = verifyDisagreementTexts(
      manifest({ record_counts: { annotated: 0, distinct_medicine_section_pairs: 0 } }),
      "",
      { resolveSourceFile: resolver },
    );
    expect(report.verdict).toBe("INSUFFICIENT_ANNOTATIONS");
    expect(report.problems).toEqual([]);
    expect(report.counts.records).toBe(0);
    expect(report.counts.distinctMedicineSectionPairs).toBe(0);
  });

  test("nine records are insufficient", () => {
    const { annotationText } = fixtures();
    const nine = jsonl(recordsOf(annotationText).slice(0, 9));
    const report = verify(
      nine,
      manifest({ record_counts: { annotated: 9, distinct_medicine_section_pairs: 9 } }),
    );
    expect(report.verdict).toBe("INSUFFICIENT_ANNOTATIONS");
    expect(report.problems).toEqual([]);
  });

  test("pending pharmacist status blocks PASS even with ten records", () => {
    const { annotationText } = fixtures();
    const report = verify(
      annotationText,
      manifest({ review_status: "pending_pharmacist_annotation" }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain("manifest.review_status");
  });

  test("the template is unlabelled and cannot pass", async () => {
    const [manifestText, templateText] = await Promise.all([
      readFile(resolve(FIXTURE_DIR, "manifest.json"), "utf8"),
      readFile(resolve(FIXTURE_DIR, "annotation-template.jsonl"), "utf8"),
    ]);
    const report = verifyDisagreementTexts(manifestText, templateText);
    expect(report.verdict).toBe("FAIL");
  });
});

describe("rejected fixture annotations", () => {
  function mutate(index: number, change: (record: Record<string, unknown>) => void): string {
    const { annotationText } = fixtures();
    const records = recordsOf(annotationText);
    change(records[index]!);
    return jsonl(records);
  }

  test("an empty annotator is a placeholder", () => {
    const report = verify(mutate(0, (record) => (record.annotator = "")));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:1.annotator",
    );
  });

  test("a TODO retention reason is a placeholder", () => {
    const report = verify(mutate(2, (record) => (record.retentionReason = "TODO")));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:3.retentionReason",
    );
  });

  test("identical values on both sides are not a disagreement", () => {
    const report = verify(
      mutate(
        4,
        (record) => (record.conflictingValues = { sourceA: "4 g/day", sourceB: "4 g/day" }),
      ),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("same value"))).toBe(true);
  });

  test("retaining the lower-authority source needs a documented reason", () => {
    const report = verify(mutate(0, (record) => (record.retainedSource = "B")));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:1.authorityOverrideReason",
    );
  });

  test("retaining the lower-authority source with a reason passes", () => {
    const report = verify(
      mutate(0, (record) => {
        record.retainedSource = "B";
        record.retainedSourceId = "BDPM_FR";
        record.authorityOverrideReason =
          "TEST FIXTURE: the lower-authority source carries the correction.";
      }),
    );
    expect(report.verdict).toBe("PASS_PENDING_PHARMACIST_REVIEW");
    expect(report.counts.retainedByOverride).toBe(1);
  });

  test("a duplicated medicine/section pair is rejected", () => {
    const report = verify(
      mutate(1, (record) => {
        record.medicineId = "MED901";
        record.sectionCode = "dosage";
        record.claimSection = "dosage";
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("appears on lines"))).toBe(
      true,
    );
  });

  test("a manifest count that drifts from the file is rejected", () => {
    const { annotationText } = fixtures();
    const report = verify(
      annotationText,
      manifest({ record_counts: { annotated: 0, distinct_medicine_section_pairs: 0 } }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "manifest.record_counts.annotated",
    );
  });

  test("an invalid JSONL line is rejected", () => {
    const { annotationText } = fixtures();
    const report = verify(`${annotationText}{not json}\n`);
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("not valid JSON"))).toBe(
      true,
    );
  });

  test("a manifest threshold below ten is rejected", () => {
    const { annotationText } = fixtures();
    const report = verify(
      annotationText,
      manifest({
        thresholds: {
          min_records: 3,
          require_distinct_medicine_section_pairs: true,
          authority_override_requires_reason: true,
          require_source_evidence: true,
        },
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "manifest.thresholds.min_records",
    );
  });

  test("a tampered quote fails", () => {
    const report = verify(
      mutate(0, (record) => {
        const source = record.sourceA as Record<string, unknown>;
        source.quote = `X${source.quote as string}`;
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".sourceA.quote"))).toBe(true);
  });

  test("a tampered offset fails", () => {
    const report = verify(
      mutate(0, (record) => {
        const source = record.sourceA as Record<string, unknown>;
        source.start = (source.start as number) + 1;
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".sourceA.quote"))).toBe(true);
  });

  test("an authority level the document does not declare fails", () => {
    const report = verify(
      mutate(0, (record) => {
        const source = record.sourceA as Record<string, unknown>;
        source.authorityLevel = 2;
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.where.endsWith(".sourceA.authorityLevel")),
    ).toBe(true);
  });

  test("a chunk id that is not artifact@start fails", () => {
    const report = verify(
      mutate(0, (record) => {
        const source = record.sourceA as Record<string, unknown>;
        source.chunkId = `${String(source.chunkId).split("@")[0]}@999`;
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".sourceA.chunkId"))).toBe(
      true,
    );
  });

  test("a medicine the document does not declare fails", () => {
    const report = verify(mutate(0, (record) => (record.medicineId = "MED999")));
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("does not declare medicine")),
    ).toBe(true);
  });

  test("a value that is not in its quoted passage fails", () => {
    const report = verify(
      mutate(0, (record) => {
        const values = record.conflictingValues as Record<string, unknown>;
        values.sourceA = "not in the quote";
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.where.endsWith(".conflictingValues.sourceA")),
    ).toBe(true);
  });

  test("a machine record that claims a pharmacist role fails", () => {
    const report = verify(mutate(0, (record) => (record.annotatorRole = "pharmacist")));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".annotatorRole"))).toBe(true);
  });

  test("the same two passages cannot be annotated twice", () => {
    const { annotationText } = fixtures();
    const records = recordsOf(annotationText);
    const duplicate = { ...records[0]!, recordId: "DA-99" };
    const report = verify(jsonl([...records, duplicate]));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("same two passages"))).toBe(
      true,
    );
  });

  test("a comparability mismatch without an equivalence note fails", () => {
    const report = verify(
      mutate(0, (record) => {
        record.routeB = "rectal";
        record.equivalenceNote = "";
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("equivalenceNote"))).toBe(
      true,
    );
  });

  test("a comparability mismatch with an equivalence note passes", () => {
    const report = verify(
      mutate(0, (record) => {
        record.routeB = "rectal";
        record.equivalenceNote = "TEST FIXTURE: the same systemic claim despite the route label.";
      }),
    );
    expect(report.verdict).toBe("PASS_PENDING_PHARMACIST_REVIEW");
    expect(report.problems).toEqual([]);
  });

  test("a product-level record rejects a comparability difference even with a note", () => {
    const report = verify(
      mutate(0, (record) => {
        record.parameterClass = "product";
        record.routeB = "rectal";
        record.equivalenceNote = "TEST FIXTURE: a note cannot relax a product-level record.";
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("product-level record")),
    ).toBe(true);
  });

  test("a missing refutation attempt fails", () => {
    const report = verify(mutate(0, (record) => delete record.refutationAttempt));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".refutationAttempt"))).toBe(
      true,
    );
  });

  test("a quoted passage contained in the other is a subset, not a disagreement", () => {
    const report = verify(
      mutate(0, (record) => {
        const sourceA = record.sourceA as Record<string, unknown>;
        const sourceB = record.sourceB as Record<string, unknown>;
        sourceB.quote = `${sourceA.quote as string} extra`;
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("contained in the other")),
    ).toBe(true);
  });

  test("an omission whose text is present in B's section fails", () => {
    const report = verify(mutate(9, (record) => (record.omittedTextB = "hypersensibilité")));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".omittedTextB"))).toBe(true);
  });

  test("a contradiction cannot carry omission fields", () => {
    const report = verify(
      mutate(0, (record) => {
        record.omittedTextA = "some text";
        record.display = "A states X; B is silent.";
      }),
    );
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("belongs only to an omission")),
    ).toBe(true);
  });
});
