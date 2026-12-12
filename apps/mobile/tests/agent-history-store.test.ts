import { describe, expect, test } from "bun:test";
import {
  agentConversationSnapshotFor,
  agentConversationStorageKey,
  clearAgentConversationFor,
  hydrateAgentConversationFor,
  parseAgentConversationSnapshot,
  saveAgentConversationFor,
  type AgentConversationSnapshot,
} from "../src/features/agent/conversation-store";
import { groupAgentConversations } from "../src/features/agent/model";

const CONV_A = "wrun_aaaaaaaaaaaaaaaaaaaa";
const CONV_B = "wrun_bbbbbbbbbbbbbbbbbbbb";

function snapshot(sessionId: string, text: string): AgentConversationSnapshot {
  return {
    session: { sessionId, nextIndex: 7 },
    messages: [{ id: 1, role: "user", text }],
  };
}

describe("agent conversation storage keys", () => {
  test("keeps the historic legacy key when no conversation is named", () => {
    expect(agentConversationStorageKey("user 1", null)).toBe(
      "pharmeazor:agent-conversation:v1:user%201",
    );
  });

  test("keys each conversation separately inside its auth scope", () => {
    const a = agentConversationStorageKey("user-1", CONV_A);
    const b = agentConversationStorageKey("user-1", CONV_B);
    const otherScope = agentConversationStorageKey("user-2", CONV_A);
    expect(a).not.toBe(b);
    expect(a).not.toBe(otherScope);
    expect(a).toContain(encodeURIComponent(CONV_A));
  });
});

describe("agent conversation snapshots per conversation", () => {
  test("stores each conversation window under its own id and mirrors the last active one", () => {
    const scope = "history-store-scope-main";
    saveAgentConversationFor(scope, CONV_A, snapshot(CONV_A, "first"));
    expect(agentConversationSnapshotFor(scope, CONV_A).messages[0]?.text).toBe("first");
    // The legacy slot always holds the last active window for a relaunch.
    expect(agentConversationSnapshotFor(scope, null).session?.sessionId).toBe(CONV_A);

    saveAgentConversationFor(scope, CONV_B, snapshot(CONV_B, "second"));
    expect(agentConversationSnapshotFor(scope, CONV_B).messages[0]?.text).toBe("second");
    expect(agentConversationSnapshotFor(scope, CONV_A).messages[0]?.text).toBe("first");
    expect(agentConversationSnapshotFor(scope, null).session?.sessionId).toBe(CONV_B);
  });

  test("isolates windows across auth scopes", () => {
    saveAgentConversationFor("history-store-scope-one", CONV_A, snapshot(CONV_A, "one"));
    expect(agentConversationSnapshotFor("history-store-scope-two", CONV_A).messages).toEqual([]);
  });

  test("a save made before hydration wins over the slower stored read", async () => {
    const scope = "history-store-scope-dirty";
    saveAgentConversationFor(scope, CONV_A, snapshot(CONV_A, "in-flight"));
    const restored = await hydrateAgentConversationFor(scope, CONV_A);
    expect(restored.messages[0]?.text).toBe("in-flight");
    expect(restored.session?.sessionId).toBe(CONV_A);
  });

  test("clearing a conversation forgets it and the legacy mirror, keeping the others", () => {
    const scope = "history-store-scope-clear";
    saveAgentConversationFor(scope, CONV_A, snapshot(CONV_A, "first"));
    saveAgentConversationFor(scope, CONV_B, snapshot(CONV_B, "second"));
    clearAgentConversationFor(scope, CONV_B);
    expect(agentConversationSnapshotFor(scope, CONV_B)).toEqual({ session: null, messages: [] });
    expect(agentConversationSnapshotFor(scope, null)).toEqual({ session: null, messages: [] });
    expect(agentConversationSnapshotFor(scope, CONV_A).messages[0]?.text).toBe("first");
  });
});

describe("stored snapshot parsing", () => {
  test("parses a legacy snapshot without attachments", () => {
    const parsed = parseAgentConversationSnapshot(
      JSON.stringify({
        session: { sessionId: CONV_A, nextIndex: 3 },
        messages: [{ id: 1, role: "user", text: "hello" }],
      }),
    );
    expect(parsed?.session).toEqual({ sessionId: CONV_A, nextIndex: 3 });
    expect(parsed?.messages[0]).toEqual({ id: 1, role: "user", text: "hello" });
  });

  test("preserves user attachments and drops malformed entries", () => {
    const parsed = parseAgentConversationSnapshot(
      JSON.stringify({
        session: null,
        messages: [
          {
            id: 1,
            role: "user",
            text: "",
            attachments: [
              { name: "leaflet.pdf", mediaType: "application/pdf", size: 2048 },
              { name: "scan.png", mediaType: "image/png" },
              { mediaType: "image/png" },
              "junk",
            ],
          },
          { id: "x", role: "user", text: "bad id" },
          { id: 2, role: "system", text: "bad role" },
        ],
      }),
    );
    expect(parsed?.messages).toHaveLength(1);
    expect(parsed?.messages[0]?.attachments).toEqual([
      { name: "leaflet.pdf", mediaType: "application/pdf", size: 2048 },
      { name: "scan.png", mediaType: "image/png" },
    ]);
  });

  test("returns null for a blob that is not a snapshot", () => {
    expect(parseAgentConversationSnapshot("not json")).toBeNull();
    expect(parseAgentConversationSnapshot(JSON.stringify([1, 2]))).toBeNull();
    expect(parseAgentConversationSnapshot(JSON.stringify("text"))).toBeNull();
  });
});

describe("conversation history grouping", () => {
  test("splits today from earlier by local day, keeping server order", () => {
    const now = new Date(2026, 11, 12, 15, 0, 0);
    const groups = groupAgentConversations(
      [
        { id: "old", title: "Old", updatedAt: new Date(2026, 11, 10, 9).toISOString() },
        { id: "fresh", title: "Fresh", updatedAt: new Date(2026, 11, 12, 8).toISOString() },
        { id: "broken", title: "Broken", updatedAt: "not-a-date" },
      ],
      now.getTime(),
    );
    expect(groups.today.map((item) => item.id)).toEqual(["fresh"]);
    expect(groups.earlier.map((item) => item.id)).toEqual(["old", "broken"]);
  });
});
