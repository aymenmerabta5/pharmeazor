import { describe, expect, it } from "bun:test";
import {
  answerDisplayText,
  extractSources,
  fallbackConversationTitle,
  groupAgentConversations,
  isAdminAccount,
  messageAttachments,
  messageTrace,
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
