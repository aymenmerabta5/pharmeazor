import { describe, expect, it } from "bun:test";
import { computeCitationCompleteness } from "../../src/evaluation/citation-completeness";
import type { EvidencePassage } from "../../src/dataset/schema";

function passage(evidence_id: string, text: string): EvidencePassage {
  return {
    evidence_id,
    text,
    source_id: "SRC_TEST",
    source_name: "Test source",
    section_code: "indications",
    chunk_id: null,
  };
}

const EVIDENCE = [
  passage("E1", "Amlodipine is a calcium channel blocker indicated for hypertension and angina."),
  passage("E2", "Ibuprofen is a nonsteroidal anti-inflammatory drug."),
];

describe("computeCitationCompleteness", () => {
  it("is not applicable when the arm was given no evidence", () => {
    const result = computeCitationCompleteness({
      answer: "Amlodipine is a calcium channel blocker [E1].",
      question: "What is amlodipine?",
      evidence: [],
      expectedFacts: ["calcium channel blocker"],
    });
    expect(result.applicable).toBe(false);
    expect(result.precision.rate).toBeNull();
    expect(result.coverage.fact_rate).toBeNull();
  });

  it("separates supported, unsupported, invalid and unverifiable markers", () => {
    const result = computeCitationCompleteness({
      answer: [
        "Amlodipine is a calcium channel blocker [E1].",
        "Ibuprofen is a corticosteroid [E2].",
        "Something specific about the drug [E9].",
        "الأملوديبين هو حاصر قنوات الكالسيوم [E1].",
        "Merci [E1].",
      ].join(" "),
      question: "What is the mechanism of amlodipine?",
      evidence: EVIDENCE,
      expectedFacts: ["calcium channel blocker"],
    });
    expect(result.precision.supported).toBe(1);
    expect(result.precision.unsupported).toBe(1);
    expect(result.precision.invalid).toBe(1);
    expect(result.precision.unverifiable).toBe(1);
    expect(result.precision.not_a_claim).toBe(1);
    expect(result.precision.rate).toBeCloseTo(1 / 3, 10);
    expect(result.precision.verifiable_rate).toBe(0.5);
  });

  it("rejects a citation whose passage misses the claim's numbers or unit", () => {
    const result = computeCitationCompleteness({
      answer: "The maximum daily dose is 4000 mg [E1].",
      question: "What is the maximum dose?",
      evidence: [passage("E1", "Maximum daily dose: 4 g.")],
      expectedFacts: [],
    });
    const marker = result.markers[0]!;
    expect(marker.outcome).toBe("unsupported");
    expect(marker.missing_numbers).toEqual(["mg:4000"]);
  });

  it("measures coverage over stated facts only", () => {
    const result = computeCitationCompleteness({
      answer: "Amlodipine is a calcium channel blocker [E1].",
      question: "What is amlodipine?",
      evidence: EVIDENCE,
      expectedFacts: ["calcium channel blocker", "hypertension"],
    });
    expect(result.coverage.expected_facts_stated).toBe(1);
    expect(result.coverage.expected_facts_cited).toBe(1);
    expect(result.coverage.fact_rate).toBe(1);
    expect(result.coverage.citable_claims).toBe(1);
    expect(result.coverage.claim_rate).toBe(1);
  });

  it("does not count an uncited fact as covered", () => {
    const result = computeCitationCompleteness({
      answer: "Amlodipine is a calcium channel blocker.",
      question: "What is amlodipine?",
      evidence: EVIDENCE,
      expectedFacts: ["calcium channel blocker"],
    });
    expect(result.coverage.expected_facts_stated).toBe(1);
    expect(result.coverage.expected_facts_cited).toBe(0);
    expect(result.coverage.fact_rate).toBe(0);
  });
});
