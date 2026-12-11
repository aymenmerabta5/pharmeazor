import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { verifyDisagreementTexts } from "./verify-source-disagreements";

/**
 * Every fixture below is built in memory by this test. None of it is a real
 * annotation and none of it is written to the committed annotation file.
 */

const FIXTURE_DIR = resolve(import.meta.dir, "../eval/disagreements");
const REPO_ROOT = resolve(import.meta.dir, "../../..");

/** Reads the cleaned corpus from the repository root, like the CLI does. */
function corpusResolver(path: string): string | null {
  try {
    return readFileSync(resolve(REPO_ROOT, path), "utf8");
  } catch {
    return null;
  }
}

async function committed(): Promise<{ manifestText: string; annotationText: string }> {
  const [manifestText, annotationText] = await Promise.all([
    readFile(resolve(FIXTURE_DIR, "manifest.json"), "utf8"),
    readFile(resolve(FIXTURE_DIR, "annotations.jsonl"), "utf8"),
  ]);
  return { manifestText, annotationText };
}

/** Rewrites one committed record; the rest of the file is untouched. */
async function mutateRecord(
  index: number,
  mutate: (record: Record<string, unknown>) => void,
): Promise<string> {
  const { annotationText } = await committed();
  const lines = annotationText.trim().split("\n");
  const record = JSON.parse(lines[index]!) as Record<string, unknown>;
  mutate(record);
  lines[index] = JSON.stringify(record);
  return `${lines.join("\n")}\n`;
}

function manifest(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 1,
    dataset_id: "source-disagreements-v1",
    review_status: "pharmacist_annotated",
    annotation_file: "annotations.jsonl",
    template_file: "annotation-template.jsonl",
    annotator_requirement: "pharmacist",
    claim_types: ["max_dose", "contraindication", "interaction_level", "other"],
    thresholds: {
      min_records: 10,
      require_distinct_medicine_section_pairs: true,
      authority_override_requires_reason: true,
    },
    record_counts: { annotated: 10, distinct_medicine_section_pairs: 10 },
    ...overrides,
  });
}

function sampleRecord(
  index: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const n = String(index).padStart(2, "0");
  const claimType = ["max_dose", "contraindication", "interaction_level"][index % 3];
  return {
    schemaVersion: 1,
    recordId: `DA-${n}`,
    medicineId: `MED${n}`,
    sectionCode: `section-${n}`,
    claimType,
    claimTypeNote: "",
    sourceA: {
      chunkId: `chunk:test-a-${n}`,
      sourceId: "ANPP_RCP",
      authorityLevel: 1,
      citation: `TEST FIXTURE source A ${n}`,
    },
    sourceB: {
      chunkId: `chunk:test-b-${n}`,
      sourceId: "BDPM_FR",
      authorityLevel: 3,
      citation: `TEST FIXTURE source B ${n}`,
    },
    conflictingValues: { sourceA: `value A ${n}`, sourceB: `value B ${n}` },
    retainedSource: "A",
    retentionReason: `TEST FIXTURE reason ${n}`,
    authorityOverrideReason: "",
    annotator: "TEST FIXTURE Pharmacist",
    annotatorRole: "pharmacist",
    annotationDate: "2026-12-10",
    ...overrides,
  };
}

function sample(count: number): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => sampleRecord(index + 1));
}

function jsonl(records: readonly unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

describe("committed scaffold", () => {
  test("an empty annotation file is insufficient, never PASS", () => {
    const report = verifyDisagreementTexts(
      manifest({ record_counts: { annotated: 0, distinct_medicine_section_pairs: 0 } }),
      "",
    );
    expect(report.verdict).toBe("INSUFFICIENT_ANNOTATIONS");
    expect(report.problems).toEqual([]);
    expect(report.counts.records).toBe(0);
    expect(report.counts.distinctMedicineSectionPairs).toBe(0);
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

describe("committed machine-assisted record", () => {
  test("every quote verifies against the corpus and the verdict never claims pharmacist review", async () => {
    const { manifestText, annotationText } = await committed();
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.problems).toEqual([]);
    expect(report.verdict).toBe("PASS_PENDING_PHARMACIST_REVIEW");
    expect(report.reviewStatus).toBe("machine_annotated_pending_pharmacist_review");
    expect(report.counts.records).toBe(11);
    expect(report.counts.distinctMedicineSectionPairs).toBe(11);
    expect(report.counts.evidenceQuotesVerified).toBe(22);
    expect(report.counts.retainedByHigherAuthority).toBe(11);
    expect(report.counts.retainedByOverride).toBe(0);
  });

  test("a quote that is not the file text at the recorded offsets fails", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      const source = record.sourceA as Record<string, unknown>;
      source.quote = `X${source.quote as string}`;
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".sourceA.quote"))).toBe(true);
  });

  test("an authority level the document does not declare fails", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      const source = record.sourceA as Record<string, unknown>;
      source.authorityLevel = 2;
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.where.endsWith(".sourceA.authorityLevel")),
    ).toBe(true);
  });

  test("differing comparability fields need an equivalence note", async () => {
    const { manifestText } = await committed();
    const withoutNote = await mutateRecord(0, (record) => {
      record.routeB = "rectal";
      record.equivalenceNote = "";
    });
    const failed = verifyDisagreementTexts(manifestText, withoutNote, {
      resolveSourceFile: corpusResolver,
    });
    expect(failed.verdict).toBe("FAIL");
    expect(failed.problems.some((problem) => problem.message.includes("equivalenceNote"))).toBe(
      true,
    );

    const withNote = await mutateRecord(0, (record) => {
      record.routeB = "rectal";
      record.equivalenceNote = "TEST FIXTURE: the same systemic claim despite the route label.";
    });
    const passed = verifyDisagreementTexts(manifestText, withNote, {
      resolveSourceFile: corpusResolver,
    });
    expect(passed.verdict).toBe("PASS_PENDING_PHARMACIST_REVIEW");
    expect(passed.problems).toEqual([]);
  });

  test("a quoted passage contained in the other is a subset, not a disagreement", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      const sourceA = record.sourceA as Record<string, unknown>;
      const sourceB = record.sourceB as Record<string, unknown>;
      sourceB.quote = `${sourceA.quote as string} extra`;
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("contained in the other")),
    ).toBe(true);
  });

  test("a product-level record rejects a comparability difference even with a note", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      record.parameterClass = "product";
      record.routeB = "rectal";
      record.equivalenceNote = "TEST FIXTURE: a note cannot relax a product-level record.";
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("product-level record")),
    ).toBe(true);
  });

  test("a missing refutation attempt fails", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      delete record.refutationAttempt;
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".refutationAttempt"))).toBe(
      true,
    );
  });

  test("a value that is not in its quoted passage fails", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      const values = record.conflictingValues as Record<string, unknown>;
      values.sourceA = "not in the quote";
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.where.endsWith(".conflictingValues.sourceA")),
    ).toBe(true);
  });

  test("a machine record that claims a pharmacist role fails", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      record.annotatorRole = "pharmacist";
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".annotatorRole"))).toBe(true);
  });

  test("an omission whose text is present in B's section fails", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(8, (record) => {
      record.omittedTextB = "hypersensibilité";
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.where.endsWith(".omittedTextB"))).toBe(true);
  });

  test("a contradiction cannot carry omission fields", async () => {
    const { manifestText } = await committed();
    const annotationText = await mutateRecord(0, (record) => {
      record.omittedTextA = "some text";
      record.display = "A states X; B is silent.";
    });
    const report = verifyDisagreementTexts(manifestText, annotationText, {
      resolveSourceFile: corpusResolver,
    });
    expect(report.verdict).toBe("FAIL");
    expect(
      report.problems.some((problem) => problem.message.includes("belongs only to an omission")),
    ).toBe(true);
  });

  test("the same two passages cannot be annotated twice", async () => {
    const { manifestText, annotationText } = await committed();
    const lines = annotationText.trim().split("\n");
    const duplicate = JSON.parse(lines[0]!) as Record<string, unknown>;
    duplicate.recordId = "DA-99";
    const report = verifyDisagreementTexts(
      manifestText,
      `${lines.join("\n")}\n${JSON.stringify(duplicate)}\n`,
      { resolveSourceFile: corpusResolver },
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("same two passages"))).toBe(
      true,
    );
  });
});

describe("complete annotation record", () => {
  test("ten records over ten distinct medicine/section pairs pass", () => {
    const records = sample(10);
    records[9] = sampleRecord(10, {
      retainedSource: "B",
      authorityOverrideReason: "TEST FIXTURE: the foreign label is more recent and specific.",
    });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("PASS");
    expect(report.problems).toEqual([]);
    expect(report.counts.records).toBe(10);
    expect(report.counts.distinctMedicineSectionPairs).toBe(10);
    expect(report.counts.retainedByHigherAuthority).toBe(9);
    expect(report.counts.retainedByOverride).toBe(1);
  });

  test("nine records are insufficient", () => {
    const report = verifyDisagreementTexts(
      manifest({ record_counts: { annotated: 9, distinct_medicine_section_pairs: 9 } }),
      jsonl(sample(9)),
    );
    expect(report.verdict).toBe("INSUFFICIENT_ANNOTATIONS");
    expect(report.problems).toEqual([]);
  });

  test("pending review status blocks PASS even with ten records", () => {
    const report = verifyDisagreementTexts(
      manifest({ review_status: "pending_pharmacist_annotation" }),
      jsonl(sample(10)),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain("manifest.review_status");
  });
});

describe("rejected annotations", () => {
  test("an empty annotator is a placeholder", () => {
    const records = sample(10);
    records[0] = sampleRecord(1, { annotator: "" });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:1.annotator",
    );
  });

  test("a TODO retention reason is a placeholder", () => {
    const records = sample(10);
    records[2] = sampleRecord(3, { retentionReason: "TODO" });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:3.retentionReason",
    );
  });

  test("identical values on both sides are not a disagreement", () => {
    const records = sample(10);
    records[4] = sampleRecord(5, {
      conflictingValues: { sourceA: "4 g/day", sourceB: "4 g/day" },
    });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("same value"))).toBe(true);
  });

  test("retaining the lower-authority source needs a documented reason", () => {
    const records = sample(10);
    records[0] = sampleRecord(1, { retainedSource: "B", authorityOverrideReason: "" });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:1.authorityOverrideReason",
    );
  });

  test("retaining the lower-authority source with a reason passes", () => {
    const records = sample(10);
    records[0] = sampleRecord(1, {
      retainedSource: "B",
      authorityOverrideReason:
        "TEST FIXTURE: the lower-authority source carries the recent correction.",
    });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("PASS");
    expect(report.counts.retainedByOverride).toBe(1);
  });

  test("equal authority also needs a documented reason", () => {
    const records = sample(10);
    records[0] = sampleRecord(1);
    records[0]!.sourceB = {
      chunkId: "chunk:test-b-01",
      sourceId: "SANTE_MSP",
      authorityLevel: 1,
      citation: "TEST FIXTURE source B 01",
    };
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "annotations.jsonl:1.authorityOverrideReason",
    );
  });

  test("the same chunk on both sides is rejected", () => {
    const records = sample(10);
    records[0] = sampleRecord(1, {
      sourceB: {
        chunkId: "chunk:test-a-01",
        sourceId: "BDPM_FR",
        authorityLevel: 3,
        citation: "TEST FIXTURE source B 01",
      },
    });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("same chunk"))).toBe(true);
  });

  test("a duplicated medicine/section pair is rejected", () => {
    const records = sample(10);
    records[1] = sampleRecord(2, { medicineId: "MED01", sectionCode: "section-01" });
    const report = verifyDisagreementTexts(manifest(), jsonl(records));
    expect(report.verdict).toBe("FAIL");
    expect(report.counts.distinctMedicineSectionPairs).toBe(9);
    expect(report.problems.some((problem) => problem.message.includes("appears on lines"))).toBe(
      true,
    );
  });

  test("a manifest count that drifts from the file is rejected", () => {
    const report = verifyDisagreementTexts(
      manifest({ record_counts: { annotated: 0, distinct_medicine_section_pairs: 0 } }),
      jsonl(sample(10)),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "manifest.record_counts.annotated",
    );
  });

  test("an invalid JSONL line is rejected", () => {
    const report = verifyDisagreementTexts(manifest(), `${jsonl(sample(10))}{not json}\n`);
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.some((problem) => problem.message.includes("not valid JSON"))).toBe(
      true,
    );
  });

  test("a manifest threshold below ten is rejected", () => {
    const report = verifyDisagreementTexts(
      manifest({
        thresholds: {
          min_records: 3,
          require_distinct_medicine_section_pairs: true,
          authority_override_requires_reason: true,
        },
      }),
      jsonl(sample(10)),
    );
    expect(report.verdict).toBe("FAIL");
    expect(report.problems.map((problem) => problem.where)).toContain(
      "manifest.thresholds.min_records",
    );
  });
});
