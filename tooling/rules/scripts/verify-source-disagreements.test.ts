import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { verifyDisagreementTexts } from "./verify-source-disagreements";

/**
 * Every fixture below is built in memory by this test. None of it is a real
 * annotation and none of it is written to the committed annotation file.
 */

const FIXTURE_DIR = resolve(import.meta.dir, "../eval/disagreements");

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
  test("the empty annotation file is insufficient, never PASS", async () => {
    const [manifestText, annotationText] = await Promise.all([
      readFile(resolve(FIXTURE_DIR, "manifest.json"), "utf8"),
      readFile(resolve(FIXTURE_DIR, "annotations.jsonl"), "utf8"),
    ]);
    const report = verifyDisagreementTexts(manifestText, annotationText);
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
