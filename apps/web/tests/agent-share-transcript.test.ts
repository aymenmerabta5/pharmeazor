import { describe, expect, it } from "bun:test";
import { answerWithheldCopy } from "../src/features/agent/answer-withheld-copy";
import {
  shareTranscript,
  type AgentMessageLike,
  type AgentMessagePartLike,
} from "../src/features/agent/model";

const CHUNK_ID = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const STAMP = "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21";

const VALID_ANSWER = `Donner 270 mg par prise. [${CHUNK_ID}] ${STAMP}.`;
const BLOCKED_ANSWER = "Donner 300 mg par prise, soit 900 mg par jour.";
const ABSTENTION_ANSWER = "Le corpus ne contient pas cette information.";

function chunk(): Record<string, unknown> {
  return {
    chunkId: CHUNK_ID,
    title: "PARACETAMOL 500 mg comprimé",
    sectionHeading: "Posologie",
    sectionPath: "smpc > dosage",
    sectionCodes: ["dosage"],
    sourceId: "ANPP_RCP",
    sourceName: "ANPP SmPC",
    documentType: "smpc",
    language: "fr",
    authorityLevel: 1,
    authority: { level: 1, label: "Official Algerian", official: true },
    medicineNames: ["Paracétamol"],
    sourceUrls: ["https://example.test/anpp/paracetamol"],
    publicationDate: "2021-11-29",
    collectedAt: "2026-11-21T10:00:00.000Z",
    extractedAt: "2026-11-21T10:00:00.000Z",
    citationStamp: STAMP,
    content: "Chez l'enfant de 18 kg, la dose est de 270 mg par prise.",
    contentTruncated: false,
  };
}

function searchPart(): AgentMessagePartLike {
  return {
    type: "tool",
    name: "search_medical_corpus",
    state: "completed",
    output: { ok: true, chunks: [chunk()], authorityOverlaps: [] },
  };
}

function turn(id: string, question: string, answer: string): AgentMessageLike[] {
  return [
    { id: `u-${id}`, role: "user", parts: [{ type: "text", text: question }] },
    {
      id: `a-${id}`,
      role: "assistant",
      parts: [searchPart(), { type: "text", text: answer }],
    },
  ];
}

function conversation(): AgentMessageLike[] {
  return [
    ...turn("1", "Quelle dose pour un enfant ?", VALID_ANSWER),
    ...turn("2", "Et la dose maximale ?", BLOCKED_ANSWER),
    ...turn("3", "Autre chose ?", ABSTENTION_ANSWER),
    {
      id: "a-4",
      role: "assistant",
      parts: [{ type: "text", text: "Bonjour." }],
    },
  ];
}

describe("web share transcript", () => {
  it("replaces a blocked assistant answer with the withheld placeholder", () => {
    const transcript = shareTranscript(conversation(), "en");

    expect(transcript.map((entry) => entry.text)).not.toContain(BLOCKED_ANSWER);
    expect(transcript.map((entry) => entry.text).join("\n")).not.toContain("300 mg");
    expect(transcript[3]).toEqual({ role: "assistant", text: answerWithheldCopy("en") });
  });

  it("localizes the withheld placeholder from the given locale", () => {
    const transcript = shareTranscript(conversation(), "fr-FR");

    expect(transcript[3]?.text).toBe(answerWithheldCopy("fr-FR"));
    expect(transcript[3]?.text).not.toBe(answerWithheldCopy("en"));
  });

  it("keeps valid, abstention and unevidenced entries unchanged", () => {
    const transcript = shareTranscript(conversation(), "en");

    expect(transcript).toEqual([
      { role: "user", text: "Quelle dose pour un enfant ?" },
      { role: "assistant", text: VALID_ANSWER },
      { role: "user", text: "Et la dose maximale ?" },
      { role: "assistant", text: answerWithheldCopy("en") },
      { role: "user", text: "Autre chose ?" },
      { role: "assistant", text: ABSTENTION_ANSWER },
      { role: "assistant", text: "Bonjour." },
    ]);
  });

  it("withholds an answer blocked by a missing citation stamp", () => {
    const answer = `Donner 270 mg par prise. [${CHUNK_ID}]`;
    const transcript = shareTranscript(turn("1", "Quelle dose ?", answer), "en");

    expect(transcript).toEqual([
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: answerWithheldCopy("en") },
    ]);
    expect(transcript.map((entry) => entry.text).join("\n")).not.toContain("270 mg");
  });

  it("still drops a streaming assistant message instead of sharing it", () => {
    const messages: AgentMessageLike[] = [
      { id: "u-1", role: "user", parts: [{ type: "text", text: "Question ?" }] },
      {
        id: "a-1",
        role: "assistant",
        metadata: { status: "streaming" },
        parts: [searchPart(), { type: "text", text: BLOCKED_ANSWER }],
      },
    ];

    expect(shareTranscript(messages, "en")).toEqual([{ role: "user", text: "Question ?" }]);
  });
});
