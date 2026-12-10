import { describe, expect, test } from "bun:test";
import { agentDisplayText, agentTrace, conversationReducer } from "../src/features/agent/model";
import type { EveTraceEntry } from "../src/lib/eve-protocol";

describe("agent trace", () => {
  test("keeps reasoning and calls in order and drops bookkeeping", () => {
    const entries: EveTraceEntry[] = [
      { type: "reasoning", id: "r0", text: "First thought", streaming: false },
      {
        type: "call",
        id: "c0",
        kind: "control",
        name: "wait",
        label: null,
        state: "completed",
        hidden: false,
        input: null,
        inputText: "",
        output: null,
        error: null,
      },
      {
        type: "call",
        id: "c1",
        kind: "tool",
        name: "search_medical_corpus",
        label: null,
        state: "completed",
        hidden: false,
        input: { query: "  paracetamol   500 mg " },
        inputText: "",
        output: { chunks: [{}, {}, {}] },
        error: null,
      },
      {
        type: "call",
        id: "c2",
        kind: "tool",
        name: "extract_document",
        label: "Reading the leaflet",
        state: "failed",
        hidden: false,
        input: null,
        inputText: "",
        output: null,
        error: "The file is not a PDF.",
      },
      {
        type: "call",
        id: "c3",
        kind: "tool",
        name: "hidden_tool",
        label: null,
        state: "completed",
        hidden: true,
        input: null,
        inputText: "",
        output: null,
        error: null,
      },
    ];

    const steps = agentTrace(entries);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toEqual({
      type: "reasoning",
      id: "r0",
      text: "First thought",
      streaming: false,
    });
    expect(steps[1]).toEqual({
      type: "call",
      id: "c1",
      kind: "tool",
      name: "search_medical_corpus",
      label: "Search medical corpus",
      state: "completed",
      details: [
        { kind: "query", text: "paracetamol 500 mg" },
        { kind: "count", noun: "passage", value: 3 },
      ],
      overlaps: [],
      error: null,
    });
    expect(steps[2]).toMatchObject({
      id: "c2",
      label: "Reading the leaflet",
      state: "failed",
      error: "The file is not a PDF.",
    });
  });

  test("states the retrieval stages and the validated verdict", () => {
    const entries: EveTraceEntry[] = [
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "search_medical_corpus",
        label: null,
        state: "completed",
        hidden: false,
        input: { query: "paracetamol" },
        inputText: "",
        output: {
          chunks: [{}],
          diagnostics: { graph: "applied", rerank: "applied", elapsedMs: 321.6 },
        },
        error: null,
      },
      {
        type: "call",
        id: "c1",
        kind: "tool",
        name: "reason_with_verified_evidence",
        label: null,
        state: "completed",
        hidden: false,
        input: null,
        inputText: "",
        output: { verdict: "supported" },
        error: null,
      },
    ];

    const steps = agentTrace(entries);
    expect(steps[0]).toMatchObject({
      details: [
        { kind: "query", text: "paracetamol" },
        { kind: "count", noun: "passage", value: 1 },
        { kind: "status", label: "graph", value: "applied" },
        { kind: "status", label: "rerank", value: "applied" },
        { kind: "duration", ms: 322 },
      ],
    });
    expect(steps[1]).toMatchObject({
      details: [{ kind: "status", label: "verdict", value: "supported" }],
    });
  });

  test("hides model reasoning on a turn that used the verified reasoning tool", () => {
    const steps = agentTrace([
      { type: "reasoning", id: "r0", text: "Unvalidated reasoning", streaming: false },
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "reason_with_verified_evidence",
        label: null,
        state: "completed",
        hidden: false,
        input: null,
        inputText: "",
        output: null,
        error: null,
      },
    ]);

    expect(steps.some((step) => step.type === "reasoning")).toBe(false);
    expect(steps.some((step) => step.type === "call")).toBe(true);
  });

  test("reads the query from the streamed input preview when the request omits it", () => {
    const steps = agentTrace([
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "search_medical_corpus",
        label: null,
        state: "requested",
        hidden: false,
        input: undefined,
        inputText: '{"query":"amoxicilline"}',
        output: null,
        error: null,
      },
    ]);
    expect(steps[0]).toMatchObject({ details: [{ kind: "query", text: "amoxicilline" }] });
  });
});

describe("validated reasoning display", () => {
  test("uses the validated tool output instead of model prose", () => {
    const entries: EveTraceEntry[] = [
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "reason_with_verified_evidence",
        label: null,
        state: "completed",
        hidden: false,
        input: null,
        inputText: "",
        output: {
          ok: true,
          wireVersion: 1,
          validated: true,
          bundleId: "bundle:test",
          verdict: "supported",
          answer: "DOLIPRANE contains PARACETAMOL.",
          explanation: "The verified composition edge supports it.",
          citations: [],
          sourceUrls: ["https://example.test/source"],
          limitations: [],
          conflict: null,
          confidence: "high",
          source: "model",
          fallbackReason: null,
          truncated: false,
          diagnostics: {
            verifiedFacts: 1,
            unverifiedFacts: 0,
            verifiedTextEvidence: 0,
            unverifiedTextEvidence: 0,
            verifiedClaims: 0,
            unverifiedClaims: 0,
            blockers: [],
            invalidCitations: [],
            invalidSourceUrls: [],
            invalidRelationships: [],
          },
        },
        error: null,
      },
    ];

    expect(agentDisplayText(entries, "Unvalidated model prose")).toBe(
      "DOLIPRANE contains PARACETAMOL.\n\nThe verified composition edge supports it.\n\nhttps://example.test/source",
    );
  });

  test("hides model prose while the reasoning call is running", () => {
    const entries: EveTraceEntry[] = [
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "reason_with_verified_evidence",
        label: null,
        state: "running",
        hidden: false,
        input: null,
        inputText: "",
        output: null,
        error: null,
      },
    ];

    expect(agentDisplayText(entries, "Unvalidated model prose")).toBe("");
  });

  test("does not fall back to model prose when the reasoning call failed", () => {
    const entries: EveTraceEntry[] = [
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "reason_with_verified_evidence",
        label: null,
        state: "failed",
        hidden: false,
        input: null,
        inputText: "",
        output: null,
        error: "reasoning failed",
      },
    ];

    expect(agentDisplayText(entries, "Unvalidated model prose")).toBe("");
  });

  test("does not display malformed tool output even when it claims validation", () => {
    const entries: EveTraceEntry[] = [
      {
        type: "call",
        id: "c0",
        kind: "tool",
        name: "reason_with_verified_evidence",
        label: null,
        state: "completed",
        hidden: false,
        input: null,
        inputText: "",
        output: { validated: true, answer: "Malformed but displayed" },
        error: null,
      },
    ];

    expect(agentDisplayText(entries, "Unvalidated model prose")).toBe("");
  });

  test("keeps ordinary answers that never used the reasoning tool", () => {
    expect(agentDisplayText([], "Ordinary answer")).toBe("Ordinary answer");
  });
});

describe("agent conversation reducer", () => {
  test("replaces a streamed assistant turn instead of appending it again", () => {
    const first = conversationReducer([], {
      kind: "assistant",
      id: 2,
      text: "Hel",
      trace: [],
      evidence: null,
    });
    const second = conversationReducer(first, {
      kind: "assistant",
      id: 2,
      text: "Hello",
      trace: [],
      evidence: null,
    });
    expect(second).toHaveLength(1);
    expect(second[0]?.text).toBe("Hello");
  });
});
