import { describe, expect, it } from "bun:test";

import type { ReasoningEvidenceBundle, ReasoningEvidencePort } from "@repo/modules/retrieval";

import { GroqReasoningError, type ReasoningModelPort } from "../src/adapters/reasoning/groq";
import { GraphReasoningPatternError } from "../src/adapters/retrieval/graph-reasoning";
import { createReasoningService } from "../src/reasoning/service";
import {
  conflictingBundle,
  validBundle,
  validModelOutput,
} from "../../modules/tests/reasoning-fixtures";

class FakeEvidence implements ReasoningEvidencePort {
  calls = 0;
  constructor(private readonly bundle: ReasoningEvidenceBundle | Error) {}
  async loadBundle(): Promise<ReasoningEvidenceBundle> {
    this.calls += 1;
    if (this.bundle instanceof Error) throw this.bundle;
    return this.bundle;
  }
}

class FakeModel implements ReasoningModelPort {
  calls = 0;
  constructor(private readonly response: string | Error) {}
  async complete(): Promise<{ text: string; model: string }> {
    this.calls += 1;
    if (this.response instanceof Error) throw this.response;
    return { text: this.response, model: "fake" };
  }
}

function service(evidence: ReasoningEvidencePort | null, model: ReasoningModelPort | null) {
  return createReasoningService({ evidence, model, warn: () => undefined });
}

describe("reasoning service", () => {
  it("returns a validated model answer when every check passes", async () => {
    const result = await service(
      new FakeEvidence(validBundle()),
      new FakeModel(JSON.stringify(validModelOutput())),
    ).answer({ question: validBundle().question, principalId: "user_1" });

    expect(result.validated).toBe(true);
    expect(result.source).toBe("model");
    expect(result.fallbackReason).toBeNull();
    expect(result.citations.length).toBeGreaterThan(0);
  });

  it("falls back when the model returns malformed JSON", async () => {
    const result = await service(new FakeEvidence(validBundle()), new FakeModel("not json")).answer(
      { question: validBundle().question, principalId: "user_1" },
    );

    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("invalid_structure");
    expect(result.answer).not.toContain("not json");
  });

  it("discards a model answer with an invalid citation", async () => {
    const model = new FakeModel(
      JSON.stringify({
        ...validModelOutput(),
        answer: "SECRET MODEL PROSE [class:N02BE01]",
        citations: ["class:N02BE01"],
      }),
    );
    const result = await service(new FakeEvidence(validBundle()), model).answer({
      question: validBundle().question,
      principalId: "user_1",
    });

    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("invalid_citation");
    expect(result.answer).not.toContain("SECRET MODEL PROSE");
    expect(result.diagnostics.invalidCitations).toHaveLength(1);
    expect(result.diagnostics.invalidCitations[0]).toStartWith("redacted_");
  });

  it("falls back on a Groq timeout", async () => {
    const result = await service(
      new FakeEvidence(validBundle()),
      new FakeModel(new GroqReasoningError("timeout", "timed out")),
    ).answer({ question: validBundle().question, principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("model_timeout");
  });

  it("returns the disallowed-relationship verdict when the allowlist rejects the pattern", async () => {
    const result = await service(
      new FakeEvidence(
        new GraphReasoningPatternError("TREATS is not an approved reasoning pattern"),
      ),
      new FakeModel(JSON.stringify(validModelOutput())),
    ).answer({ question: "Is ACTIFED related to N02BE01?", principalId: "user_1" });

    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("unsupported_relationship");
    expect(result.verdict).toBe("disallowed_relationship");
  });

  it("does not call the model when no evidence passed validation", async () => {
    const empty: ReasoningEvidenceBundle = {
      ...validBundle(),
      bundleId: "bundle:empty",
      buildId: null,
      facts: [],
      textEvidence: [],
      claims: [],
      verdict: "insufficient_evidence",
    };
    const model = new FakeModel(JSON.stringify(validModelOutput()));
    const result = await service(new FakeEvidence(empty), model).answer({
      question: "What is the route of DOLIPRANE?",
      principalId: "user_1",
    });

    expect(model.calls).toBe(0);
    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("no_verified_evidence");
    expect(result.verdict).toBe("insufficient_evidence");
  });

  it("falls back safely when the evidence loader fails", async () => {
    const model = new FakeModel(JSON.stringify(validModelOutput()));
    const result = await service(
      new FakeEvidence(new Error("Neo4j stack trace with secrets")),
      model,
    ).answer({ question: "Which substance does DOLIPRANE contain?", principalId: "user_1" });

    expect(model.calls).toBe(0);
    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("evidence_unavailable");
    expect(result.answer).not.toContain("Neo4j stack trace");
  });

  it("fails closed when the bundle identity or schema is invalid", async () => {
    const model = new FakeModel(JSON.stringify(validModelOutput()));
    const result = await service(
      new FakeEvidence({ ...validBundle(), schemaVersion: "kg-v2" }),
      model,
    ).answer({ question: "Which substance does DOLIPRANE contain?", principalId: "user_1" });

    expect(model.calls).toBe(0);
    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("evidence_unavailable");
  });

  it("falls back when the model omits a verified conflict", async () => {
    const model = new FakeModel(
      JSON.stringify({
        ...validModelOutput(),
        answer: "DOLIPRANE is registered.",
        verdict: "supported",
      }),
    );
    const result = await service(new FakeEvidence(conflictingBundle()), model).answer({
      question: "What is the registration status of DOLIPRANE?",
      principalId: "user_1",
    });

    expect(result.source).toBe("fallback");
    expect(result.verdict).toBe("conflict");
    expect(result.conflict?.claims).toHaveLength(2);
    expect(result.answer).not.toContain("DOLIPRANE is registered.");
  });

  it("returns a safe fallback when the graph is not configured", async () => {
    const model = new FakeModel(JSON.stringify(validModelOutput()));
    const result = await service(null, model).answer({
      question: "Which substance does DOLIPRANE contain?",
      principalId: "user_1",
    });

    expect(model.calls).toBe(0);
    expect(result.source).toBe("fallback");
    expect(result.fallbackReason).toBe("graph_unavailable");
    expect(result.validated).toBe(true);
  });
});
