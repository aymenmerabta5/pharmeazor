import { describe, expect, it } from "bun:test";

import type {
  ReasoningConclusion,
  ReasoningConclusionVerdict,
  ReasoningEvidenceBundle,
  ReasoningEvidencePort,
} from "@repo/modules/retrieval";

import { createReasoningService } from "../src/reasoning/service";
import {
  conflictingBundle,
  validBundle,
  validModelOutput,
} from "../../modules/tests/reasoning-fixtures";

class FakeModel {
  calls = 0;
  async complete(): Promise<{ text: string; model: string }> {
    this.calls += 1;
    return { text: JSON.stringify(validModelOutput()), model: "fake" };
  }
}

class FakeEvidence implements ReasoningEvidencePort {
  constructor(private readonly bundle: ReasoningEvidenceBundle) {}
  async loadBundle(): Promise<ReasoningEvidenceBundle> {
    return this.bundle;
  }
}

const VERDICT_IDS: Record<ReasoningConclusionVerdict, string> = {
  supported: "V-01",
  not_recorded: "V-03",
  conflict: "V-07",
  excluded_unpublished: "V-08",
  disallowed_relationship: "V-09",
  unsupported_depth: "V-11",
};

function conclusion(
  verdict: ReasoningConclusionVerdict | null,
  options: { readonly abstained?: boolean; readonly reasonCode?: string | null } = {},
): ReasoningConclusion {
  return {
    verdict,
    verdictId: verdict === null ? null : VERDICT_IDS[verdict],
    abstained: options.abstained ?? verdict === null,
    reasonCode: options.reasonCode ?? null,
    appliedRule: "R-01",
    message: "Deterministic test conclusion.",
    question: null,
    pathValidation: null,
    absence: null,
    evidence: {
      valid: true,
      claims: [],
      items: [],
      conflicts: [],
      blockedConflicts: [],
      counts: { claims: 0, complete: 0, incomplete: 0, unverifiable: 0, excluded: 0 },
      issues: [],
    },
    input: { claims: [] },
  } as unknown as ReasoningConclusion;
}

describe("reasoning service deterministic conclusion", () => {
  it("returns a model answer only when the deterministic supported verdict agrees", async () => {
    const bundle = { ...validBundle(), conclusion: conclusion("supported") };
    const model = new FakeModel();
    const result = await createReasoningService({
      evidence: new FakeEvidence(bundle),
      model,
      warn: () => undefined,
    }).answer({ question: bundle.question, principalId: "user_1" });

    expect(model.calls).toBe(1);
    expect(result.source).toBe("model");
    expect(result.verdict).toBe("supported");
    expect(result.limitations.join(" ")).toContain("Deterministic rule R-01");
  });

  for (const verdict of [
    "supported",
    "not_recorded",
    "excluded_unpublished",
    "disallowed_relationship",
    "unsupported_depth",
  ] as const) {
    it(`preserves the ${verdict} verdict through the fallback`, async () => {
      const bundle = { ...validBundle(), conclusion: conclusion(verdict) };
      const result = await createReasoningService({
        evidence: new FakeEvidence(bundle),
        model: null,
        warn: () => undefined,
      }).answer({ question: bundle.question, principalId: "user_1" });

      expect(result.source).toBe("fallback");
      expect(result.verdict).toBe(verdict);
      expect(result.limitations.join(" ")).toContain("Deterministic rule R-01");
    });
  }

  it("does not preserve supported when a supported conclusion has no verified evidence", async () => {
    const empty = {
      ...validBundle(),
      facts: [],
      textEvidence: [],
      claims: [],
      allowedSourceUrls: [],
      conclusion: conclusion("supported"),
    };
    const result = await createReasoningService({
      evidence: new FakeEvidence(empty),
      model: null,
      warn: () => undefined,
    }).answer({ question: empty.question, principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.verdict).toBe("insufficient_evidence");
    expect(result.fallbackReason).toBe("no_verified_evidence");
  });

  it("preserves an exclusion verdict even when no evidence item verified", async () => {
    const empty = {
      ...validBundle(),
      facts: [],
      textEvidence: [],
      claims: [],
      allowedSourceUrls: [],
      conclusion: conclusion("excluded_unpublished"),
    };
    const result = await createReasoningService({
      evidence: new FakeEvidence(empty),
      model: null,
      warn: () => undefined,
    }).answer({ question: empty.question, principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.verdict).toBe("excluded_unpublished");
  });

  it("preserves a conflict and its claims", async () => {
    const bundle = { ...conflictingBundle(), conclusion: conclusion("conflict") };
    const result = await createReasoningService({
      evidence: new FakeEvidence(bundle),
      model: null,
      warn: () => undefined,
    }).answer({ question: bundle.question, principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.verdict).toBe("conflict");
    expect(result.conflict?.claims).toHaveLength(2);
  });

  it("turns a deterministic abstention into a safe insufficient-evidence fallback", async () => {
    const bundle = { ...validBundle(), conclusion: conclusion(null, { abstained: true }) };
    const result = await createReasoningService({
      evidence: new FakeEvidence(bundle),
      model: null,
      warn: () => undefined,
    }).answer({ question: bundle.question, principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.verdict).toBe("insufficient_evidence");
    expect(result.fallbackReason).toBe("deterministic_abstention");
  });

  it("rejects a conclusion that claims a conflict the bundle does not contain", async () => {
    const bundle = { ...validBundle(), conclusion: conclusion("conflict") };
    const result = await createReasoningService({
      evidence: new FakeEvidence(bundle),
      model: null,
      warn: () => undefined,
    }).answer({ question: bundle.question, principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("evidence_unavailable");
    expect(result.verdict).toBe("insufficient_evidence");
  });
});
