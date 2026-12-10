import { describe, expect, it } from "bun:test";
import {
  answerDisplayText,
  conversationDisplayText,
  extractSources,
  fallbackConversationTitle,
  groupAgentConversations,
  isAdminAccount,
  messageAttachments,
  messageAuthorityOverlaps,
  messageText,
  messageTrace,
  reasoningTurnText,
  planDisplayName,
  type AgentMessageLike,
} from "../src/features/agent/model";

describe("agent account badge", () => {
  it("recognises both administrator roles", () => {
    expect(isAdminAccount("admin")).toBe(true);
    expect(isAdminAccount("superAdmin")).toBe(true);
  });

  it("does not treat ordinary roles as administrators", () => {
    expect(isAdminAccount("user")).toBe(false);
    expect(isAdminAccount("viewer")).toBe(false);
    expect(isAdminAccount(null)).toBe(false);
    expect(isAdminAccount(undefined)).toBe(false);
  });

  it("names the sponsored entitlement instead of falling back to free", () => {
    expect(planDisplayName("sponsored")).toBe("Sponsored");
    expect(planDisplayName("pro-yearly")).toBe("Pro");
  });
});

describe("agent conversation history", () => {
  it("uses the first prompt as the immediate label and collapses whitespace", () => {
    expect(fallbackConversationTitle("  What is   the adult dose?  ")).toBe(
      "What is the adult dose?",
    );
    expect(fallbackConversationTitle("   ")).toBe("");
  });

  it("caps a long prompt with one trailing ellipsis", () => {
    const label = fallbackConversationTitle("a".repeat(80));
    expect(label.length).toBe(64);
    expect(label.endsWith("…")).toBe(true);
  });

  it("groups the newest-first history into today and earlier", () => {
    const now = new Date(2026, 10, 28, 18).getTime();
    const groups = groupAgentConversations(
      [
        {
          id: "today",
          title: "Today",
          updatedAt: new Date(2026, 10, 28, 9).toISOString(),
        },
        {
          id: "earlier",
          title: "Earlier",
          updatedAt: new Date(2026, 10, 27, 9).toISOString(),
        },
        { id: "invalid", title: "Invalid", updatedAt: "not-a-date" },
      ],
      now,
    );
    expect(groups.today.map((item) => item.id)).toEqual(["today"]);
    expect(groups.earlier.map((item) => item.id)).toEqual(["earlier", "invalid"]);
  });
});

describe("agent answer text", () => {
  it("ignores URLs that only appear inside code", () => {
    const sources = extractSources(
      "See [the leaflet](https://example.com/leaflet).\n\n```text\nhttps://example.com/code\n```",
    );
    expect(sources.map((source) => source.url)).toEqual(["https://example.com/leaflet"]);
  });

  it("produces readable copy text without Markdown markers", () => {
    expect(
      answerDisplayText("**Dose:** take `one` tablet.\n\n[Leaflet](https://example.com)"),
    ).toBe("Dose: take one tablet.\n\nLeaflet");
  });
});

describe("agent turn trace", () => {
  const message = (parts: AgentMessageLike["parts"]): AgentMessageLike => ({
    id: "m1",
    role: "assistant",
    parts,
  });

  it("keeps reasoning and calls in the order the turn produced them", () => {
    const trace = messageTrace(
      message([
        { type: "reasoning", id: "r0", state: "done", text: "Check the register." },
        { type: "tool", callId: "c0", kind: "control", name: "wait", state: "completed" },
        {
          type: "tool",
          callId: "c1",
          kind: "tool",
          name: "search_medical_corpus",
          state: "completed",
          input: { query: "paracetamol 500 mg" },
          output: { chunks: [{}, {}] },
        },
        {
          type: "tool",
          callId: "c2",
          kind: "tool",
          name: "extract_document",
          label: "Reading the leaflet",
          state: "failed",
          error: { message: "The file is not a PDF." },
        },
        { type: "tool", callId: "c3", kind: "tool", name: "hidden", hidden: true },
      ]),
    );
    expect(trace).toHaveLength(3);
    expect(trace[0]).toEqual({
      type: "reasoning",
      id: "r0",
      text: "Check the register.",
      streaming: false,
    });
    expect(trace[1]).toEqual({
      type: "call",
      id: "c1",
      kind: "tool",
      name: "search_medical_corpus",
      label: "Search medical corpus",
      state: "completed",
      details: [
        { kind: "query", text: "paracetamol 500 mg" },
        { kind: "count", noun: "passage", value: 2 },
      ],
      error: null,
    });
    expect(trace[2]).toMatchObject({
      id: "c2",
      label: "Reading the leaflet",
      error: "The file is not a PDF.",
    });
  });

  it("puts the reasoning that motivated a call before it in the same step", () => {
    const trace = messageTrace(
      message([
        {
          type: "tool",
          callId: "c0",
          kind: "tool",
          name: "search_medical_corpus",
          state: "completed",
          stepIndex: 0,
        },
        {
          type: "reasoning",
          id: "r0",
          state: "done",
          stepIndex: 0,
          text: "Check the register.",
        },
        {
          type: "reasoning",
          id: "r1",
          state: "done",
          stepIndex: 1,
          text: "The corpus returns a registered product.",
        },
      ]),
    );
    expect(trace.map((entry) => entry.id)).toEqual(["r0", "c0", "r1"]);
  });

  it("sorts steps even when the projection lists a later one first", () => {
    const trace = messageTrace(
      message([
        {
          type: "tool",
          callId: "later",
          kind: "tool",
          name: "search_medical_corpus",
          state: "completed",
          stepIndex: 2,
        },
        {
          type: "reasoning",
          id: "first",
          state: "done",
          stepIndex: 0,
          text: "Start with the register.",
        },
        {
          type: "tool",
          callId: "second",
          kind: "tool",
          name: "search_medical_corpus",
          state: "completed",
          stepIndex: 1,
        },
      ]),
    );
    expect(trace.map((entry) => entry.id)).toEqual(["first", "second", "later"]);
  });

  it("reports the register total when the returned page is shorter", () => {
    const trace = messageTrace(
      message([
        {
          type: "tool",
          callId: "c0",
          kind: "tool",
          name: "lookup_algerian_registry",
          state: "completed",
          input: { query: "paracetamol" },
          output: { products: [{}], total: 9 },
        },
      ]),
    );
    expect(trace[0]).toMatchObject({
      details: [
        { kind: "query", text: "paracetamol" },
        { kind: "count", noun: "row", value: 9 },
      ],
    });
  });

  it("states the retrieval stages and the validated verdict", () => {
    const trace = messageTrace(
      message([
        {
          type: "tool",
          callId: "c0",
          kind: "tool",
          name: "search_medical_corpus",
          state: "completed",
          input: { query: "paracetamol" },
          output: {
            chunks: [{}],
            diagnostics: { graph: "applied", rerank: "applied", elapsedMs: 321.6 },
          },
        },
        {
          type: "tool",
          callId: "c1",
          kind: "tool",
          name: "reason_with_verified_evidence",
          state: "completed",
          output: { verdict: "supported" },
        },
      ]),
    );

    expect(trace[0]).toMatchObject({
      details: [
        { kind: "query", text: "paracetamol" },
        { kind: "count", noun: "passage", value: 1 },
        { kind: "status", label: "graph", value: "applied" },
        { kind: "status", label: "rerank", value: "applied" },
        { kind: "duration", ms: 322 },
      ],
    });
    expect(trace[1]).toMatchObject({
      details: [{ kind: "status", label: "verdict", value: "supported" }],
    });
  });

  it("hides model reasoning on a turn that used the verified reasoning tool", () => {
    const trace = messageTrace(
      message([
        { type: "reasoning", id: "r0", state: "done", text: "Unvalidated reasoning" },
        {
          type: "tool",
          callId: "c0",
          kind: "tool",
          name: "reason_with_verified_evidence",
          state: "completed",
        },
      ]),
    );

    expect(trace.some((entry) => entry.type === "reasoning")).toBe(false);
    expect(trace.some((entry) => entry.type === "call")).toBe(true);
  });

  it("marks the reasoning block still arriving", () => {
    const trace = messageTrace(
      message([{ type: "reasoning", id: "r0", state: "streaming", text: "Thinking" }]),
    );
    expect(trace[0]).toEqual({
      type: "reasoning",
      id: "r0",
      text: "Thinking",
      streaming: true,
    });
  });
});

describe("validated reasoning display", () => {
  const assistant = (parts: AgentMessageLike["parts"]): AgentMessageLike => ({
    id: "m1",
    role: "assistant",
    parts,
  });

  it("renders only the validated tool output for a reasoning turn", () => {
    const text = messageText(
      assistant([
        { type: "text", text: "Unvalidated model prose" },
        {
          type: "tool",
          name: "reason_with_verified_evidence",
          state: "completed",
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
        },
      ]),
    );

    expect(text).toBe(
      "DOLIPRANE contains PARACETAMOL.\n\nThe verified composition edge supports it.\n\nhttps://example.test/source",
    );
    expect(text).not.toContain("Unvalidated model prose");
  });

  it("hides model prose while the reasoning call is still running", () => {
    const text = messageText(
      assistant([
        { type: "text", text: "Unvalidated model prose" },
        {
          type: "tool",
          name: "reason_with_verified_evidence",
          state: "running",
        },
      ]),
    );

    expect(text).toBe("");
  });

  it("does not fall back to model prose when the reasoning call failed", () => {
    const text = messageText(
      assistant([
        { type: "text", text: "Unvalidated model prose" },
        {
          type: "tool",
          name: "reason_with_verified_evidence",
          state: "failed",
        },
      ]),
    );

    expect(text).toBe("");
  });

  it("does not display malformed tool output even when it claims validation", () => {
    const text = messageText(
      assistant([
        {
          type: "tool",
          name: "reason_with_verified_evidence",
          state: "completed",
          output: { validated: true, answer: "Malformed but displayed" },
        },
      ]),
    );

    expect(text).toBe("");
  });

  it("uses validated text across a split Eve turn", () => {
    const turnId = "turn-1";
    const first = assistant([{ type: "text", text: "Unvalidated prose before the tool" }]);
    const second = assistant([
      {
        type: "tool",
        name: "reason_with_verified_evidence",
        state: "completed",
        output: {
          ok: true,
          wireVersion: 1,
          validated: true,
          bundleId: "bundle:test",
          verdict: "supported",
          answer: "DOLIPRANE contains PARACETAMOL.",
          explanation: "The verified composition edge supports it.",
          citations: [],
          sourceUrls: [],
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
      },
    ]);

    const messages = [
      { ...first, id: "m1", metadata: { turnId } },
      { ...second, id: "m2", metadata: { turnId } },
    ];
    expect(reasoningTurnText(messages)).toBe(
      "DOLIPRANE contains PARACETAMOL.\n\nThe verified composition edge supports it.",
    );

    const display = conversationDisplayText(messages);
    expect(display.texts.get("m1")).toBe("");
    expect(display.texts.get("m2")).toContain("DOLIPRANE contains PARACETAMOL.");
    expect(display.reasoningTurnIds.has(turnId)).toBe(true);
  });

  it("does not hide ordinary answers that never used the reasoning tool", () => {
    expect(messageText(assistant([{ type: "text", text: "Ordinary answer" }]))).toBe(
      "Ordinary answer",
    );
  });
});

describe("agent attachments", () => {
  const message = (parts: AgentMessageLike["parts"]): AgentMessageLike => ({
    id: "m1",
    role: "user",
    parts,
  });

  it("reads the files a person attached, in order", () => {
    const files = messageAttachments(
      message([
        { type: "text", text: "Summarise this leaflet" },
        {
          type: "file",
          id: "f0",
          filename: "notice.pdf",
          mediaType: "application/pdf",
          size: 2048,
        },
        { type: "file", mediaType: "text/csv" },
      ]),
    );
    expect(files).toEqual([
      { id: "f0", name: "notice.pdf", mediaType: "application/pdf", size: 2048 },
      { id: "file:2", name: "", mediaType: "text/csv", size: null },
    ]);
  });

  it("ignores messages without a file part", () => {
    expect(messageAttachments(message([{ type: "text", text: "Hello" }]))).toEqual([]);
  });
});

describe("agent source disagreements", () => {
  const message = (parts: AgentMessageLike["parts"]): AgentMessageLike => ({
    id: "m1",
    role: "assistant",
    parts,
  });
  const overlap = {
    medicineIds: ["MED001"],
    sectionCodes: ["dosage"],
    claimScope: "clinical",
    entries: [
      {
        chunkId: "a",
        sourceId: "ANPP_RCP",
        sourceName: "ANPP",
        authorityLevel: 1,
        authorityLabel: "Official",
        claimScope: "clinical",
      },
      {
        chunkId: "b",
        sourceId: "BDPM_FR",
        sourceName: "BDPM",
        authorityLevel: 3,
        authorityLabel: "Foreign",
        claimScope: "clinical",
      },
    ],
    preferredChunkId: "a",
    preferredAuthorityLevel: 1,
    authorityGap: 2,
    numericDivergence: ["500 mg"],
    numbersCompared: true,
  };

  it("reads authority overlaps from tool output", () => {
    const overlaps = messageAuthorityOverlaps(
      message([
        { type: "tool", name: "search_medical_corpus", output: { authorityOverlaps: [overlap] } },
      ]),
    );
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.entries.map((entry) => entry.authorityLevel)).toEqual([1, 3]);
  });

  it("deduplicates the same overlap reported twice", () => {
    expect(
      messageAuthorityOverlaps(
        message([
          {
            type: "tool",
            name: "search_medical_corpus",
            output: { authorityOverlaps: [overlap, overlap] },
          },
        ]),
      ),
    ).toHaveLength(1);
  });

  it("ignores tool output without overlaps", () => {
    expect(
      messageAuthorityOverlaps(
        message([{ type: "tool", name: "search_medical_corpus", output: { chunks: [] } }]),
      ),
    ).toEqual([]);
  });
});
