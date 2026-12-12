import { afterEach, describe, expect, it } from "bun:test";

import { answerWithheldCopy } from "@repo/contracts";
import {
  fetchEveSessionTurns,
  getAgentConversationShare,
  normalizeShareTranscript,
  parseEveSessionTurns,
  resolveAgentConversationShareForFork,
  sanitizeShareTranscript,
} from "../src/harness/shares";
import { forkHistory } from "../src/harness/shares-http";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** One NDJSON fact batch, shaped like an Eve stream replay record. */
function batch(facts: unknown[]): string {
  return JSON.stringify({ at: "2026-11-08T10:00:00.000Z", facts });
}

const VALID_ANSWER = "Voici une réponse générale.";
const BLOCKED_ANSWER = "Prenez 999 mg par jour.";

/**
 * A two-turn session: turn 1 searched the corpus and answered without an
 * unsupported claim; turn 2 ran no tool and stated a number nothing grounds.
 */
function streamText(): string {
  return [
    batch([
      {
        type: "delivery.consumed",
        data: {
          deliveryId: "d_1",
          turnId: "turn_1",
          parts: [{ kind: "text", text: "Quelle dose ?" }],
        },
      },
      {
        type: "call.requested",
        scope: { turnId: "turn_1", runId: "run_1" },
        data: {
          callId: "call_1",
          capability: { kind: "tool", name: "search_medical_corpus" },
          input: { query: "dose" },
        },
      },
      {
        type: "call.settled",
        scope: { turnId: "turn_1", runId: "run_1" },
        data: {
          callId: "call_1",
          outcome: "completed",
          output: {
            chunks: [
              {
                chunkId: "chunk-1",
                title: "Paracetamol",
                sourceName: "ANSM",
                citationStamp: "ANSM",
                content: "La dose habituelle est de 500 mg.",
              },
            ],
          },
        },
      },
      {
        type: "content.completed",
        scope: { turnId: "turn_1", runId: "run_1" },
        data: { partId: "part_1", kind: "text", phase: "reply", value: VALID_ANSWER },
      },
      {
        type: "turn.settled",
        scope: { turnId: "turn_1" },
        data: { turnId: "turn_1", outcome: "completed", reply: ["part_1"] },
      },
    ]),
    batch([
      {
        type: "delivery.consumed",
        data: {
          deliveryId: "d_2",
          turnId: "turn_2",
          parts: [{ kind: "text", text: "Et pour un enfant ?" }],
        },
      },
      {
        type: "content.completed",
        scope: { turnId: "turn_2", runId: "run_2" },
        data: { partId: "part_2", kind: "text", phase: "reply", value: BLOCKED_ANSWER },
      },
      {
        type: "turn.settled",
        scope: { turnId: "turn_2" },
        data: { turnId: "turn_2", outcome: "completed", reply: ["part_2"] },
      },
    ]),
  ].join("\n");
}

function rawTranscript(): unknown[] {
  return [
    { role: "user", text: "Quelle dose ?" },
    // The client claims not blocked; the server derivation must win.
    { role: "assistant", text: VALID_ANSWER, blocked: false },
    { role: "user", text: "Et pour un enfant ?" },
    // Raw blocked text with no flag at all; still replaced server-side.
    { role: "assistant", text: BLOCKED_ANSWER },
  ];
}

describe("parseEveSessionTurns", () => {
  it("reconstructs turns with their completed tool outputs", () => {
    const turns = parseEveSessionTurns(streamText());
    expect(turns).toHaveLength(2);
    expect(turns[0]?.userText).toBe("Quelle dose ?");
    expect(turns[0]?.assistantText).toBe(VALID_ANSWER);
    expect(turns[0]?.outputs.searchOutputs).toHaveLength(1);
    expect(turns[1]?.userText).toBe("Et pour un enfant ?");
    expect(turns[1]?.outputs.searchOutputs).toEqual([]);
  });
});

describe("sanitizeShareTranscript", () => {
  it("replaces a server-derived blocked entry even when the client sends raw text with blocked:false", () => {
    const normalized = normalizeShareTranscript(rawTranscript());
    expect(normalized).not.toBeNull();
    const sanitized = sanitizeShareTranscript(
      normalized!,
      parseEveSessionTurns(streamText()),
      "en",
    );
    expect(sanitized[0]).toMatchObject({ role: "user", text: "Quelle dose ?" });
    expect(sanitized[1]).toMatchObject({ role: "assistant", text: VALID_ANSWER, blocked: false });
    expect(sanitized[2]).toMatchObject({ role: "user", text: "Et pour un enfant ?" });
    expect(sanitized[3]?.blocked).toBe(true);
    expect(sanitized[3]?.text).toBe(answerWithheldCopy("en"));
    expect(sanitized[3]?.text).not.toContain("999");
  });

  it("localizes the placeholder from the given locale", () => {
    const normalized = normalizeShareTranscript(rawTranscript())!;
    const sanitized = sanitizeShareTranscript(
      normalized,
      parseEveSessionTurns(streamText()),
      "fr-FR",
    );
    expect(sanitized[3]?.text).toBe(answerWithheldCopy("fr-FR"));
    expect(sanitized[1]?.text).toBe(VALID_ANSWER);
  });

  it("honors a client blocked:true claim (defense in depth) and preserves canonical French copy", () => {
    const normalized = normalizeShareTranscript([
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: VALID_ANSWER, blocked: true },
      { role: "assistant", text: answerWithheldCopy("fr") },
    ])!;
    const sanitized = sanitizeShareTranscript(normalized, parseEveSessionTurns(streamText()), "en");
    expect(sanitized[1]).toMatchObject({ blocked: true, text: answerWithheldCopy("en") });
    expect(sanitized[2]).toMatchObject({ blocked: true, text: answerWithheldCopy("fr") });
  });

  it("withholds an assistant entry that matches no server turn (fail closed)", () => {
    const normalized = normalizeShareTranscript([
      { role: "assistant", text: "Réponse introuvable de 42 mg." },
    ])!;
    const sanitized = sanitizeShareTranscript(normalized, [], "en");
    expect(sanitized[0]).toMatchObject({ blocked: true, text: answerWithheldCopy("en") });
  });

  it("leaves valid entries untouched, including user entries", () => {
    const normalized = normalizeShareTranscript(rawTranscript())!;
    const sanitized = sanitizeShareTranscript(normalized, parseEveSessionTurns(streamText()), "en");
    expect(sanitized.filter((entry) => entry.role === "user")).toEqual([
      expect.objectContaining({ text: "Quelle dose ?" }),
      expect.objectContaining({ text: "Et pour un enfant ?" }),
    ]);
    expect(sanitized[0]?.blocked).toBeUndefined();
  });
});

describe("normalizeShareTranscript", () => {
  it("keeps only a true blocked claim and rejects malformed snapshots", () => {
    const normalized = normalizeShareTranscript([
      { role: "assistant", text: "Ok.", blocked: true },
      { role: "assistant", text: "Fine.", blocked: "yes" },
    ]);
    expect(normalized?.[0]?.blocked).toBe(true);
    expect(normalized?.[1]?.blocked).toBeUndefined();
    expect(normalizeShareTranscript([{ role: "assistant", text: "  " }])).toBeNull();
    expect(normalizeShareTranscript("nope")).toBeNull();
  });
});

describe("forkHistory", () => {
  it("never resurrects blocked text into the forked history", () => {
    const history = forkHistory([
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: BLOCKED_ANSWER, blocked: true },
      { role: "assistant", text: VALID_ANSWER, blocked: false },
    ]);
    expect(history.map((entry) => entry.text)).not.toContain(BLOCKED_ANSWER);
    expect(history[1]?.text).toBe(answerWithheldCopy("en"));
    expect(history[2]?.text).toBe(VALID_ANSWER);
  });

  it("keeps an already-canonical placeholder verbatim", () => {
    const history = forkHistory([
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: answerWithheldCopy("ar-EG"), blocked: true },
    ]);
    expect(history[1]?.text).toBe(answerWithheldCopy("ar"));
  });
});

describe("invalid share tokens", () => {
  // Malformed tokens must resolve null from the pattern guard alone, before
  // any database read or Eve replay, so unknown tokens answer 404 upstream.
  const malformed = ["not-a-real-token", "", "short", "!".repeat(40), "a".repeat(65)];

  it("getAgentConversationShare returns null without touching storage", async () => {
    for (const token of malformed) {
      await expect(getAgentConversationShare(token)).resolves.toBeNull();
    }
  });

  it("resolveAgentConversationShareForFork returns null without touching storage", async () => {
    for (const token of malformed) {
      await expect(resolveAgentConversationShareForFork(token)).resolves.toBeNull();
    }
  });
});

describe("fetchEveSessionTurns", () => {
  it("reads the durable stream with the proxy credential and parses turns", async () => {
    const seen: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(streamText(), {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
    }) as typeof fetch;
    const turns = await fetchEveSessionTurns("wrun_test123");
    expect(turns).toHaveLength(2);
    expect(seen[0]).toContain("/eve/v1/session/wrun_test123/stream?startIndex=0");
  });

  it("returns null on an upstream failure so callers fail closed", async () => {
    globalThis.fetch = (async () => new Response("no", { status: 500 })) as typeof fetch;
    await expect(fetchEveSessionTurns("wrun_test123")).resolves.toBeNull();
  });
});
