import { describe, expect, test } from "bun:test";
import { agentTrace, conversationReducer } from "../src/features/agent/model";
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
      label: "Search medical corpus",
      state: "completed",
      details: [
        { kind: "query", text: "paracetamol 500 mg" },
        { kind: "count", noun: "passage", value: 3 },
      ],
      error: null,
    });
    expect(steps[2]).toMatchObject({
      id: "c2",
      label: "Reading the leaflet",
      state: "failed",
      error: "The file is not a PDF.",
    });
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

describe("agent conversation reducer", () => {
  test("replaces a streamed assistant turn instead of appending it again", () => {
    const first = conversationReducer([], { kind: "assistant", id: 2, text: "Hel", trace: [] });
    const second = conversationReducer(first, {
      kind: "assistant",
      id: 2,
      text: "Hello",
      trace: [],
    });
    expect(second).toHaveLength(1);
    expect(second[0]?.text).toBe("Hello");
  });
});
