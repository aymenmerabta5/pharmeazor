import { describe, expect, it } from "bun:test";
import type { AgentEvidence } from "@repo/contracts";
import { answerWithheldCopy } from "../src/features/agent/answer-withheld-copy";
import { shareTranscript, type ChatMessage } from "../src/features/agent/model";

function evidence(overrides: Partial<AgentEvidence> = {}): AgentEvidence {
  return {
    searchCount: 1,
    graphBuildId: null,
    thesaurusEdition: null,
    documents: [],
    conflicts: [],
    citedChunkIds: [],
    unknownCitations: [],
    unsupportedNumbers: [],
    registryLookups: [],
    interactionLookups: [],
    relations: [],
    ...overrides,
  };
}

const VALID_ANSWER = "La dose est de 270 mg par prise.";
const BLOCKED_ANSWER = "Donner 300 mg par prise, soit 900 mg par jour.";
const ABSTENTION_ANSWER = "Le corpus ne contient pas cette information.";

function conversation(): ChatMessage[] {
  return [
    { id: 1, role: "user", text: "Quelle dose pour un enfant ?" },
    { id: 2, role: "assistant", text: VALID_ANSWER, evidence: evidence() },
    { id: 3, role: "user", text: "Et la dose maximale ?" },
    {
      id: 4,
      role: "assistant",
      text: BLOCKED_ANSWER,
      // A number no retrieved passage states: the chat UI withholds this answer.
      evidence: evidence({ unsupportedNumbers: ["300", "900"] }),
    },
    { id: 5, role: "user", text: "Autre chose ?" },
    { id: 6, role: "assistant", text: ABSTENTION_ANSWER, evidence: evidence() },
    { id: 7, role: "assistant", text: "Bonjour.", evidence: null },
  ];
}

describe("mobile share transcript", () => {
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

  it("withholds an answer blocked by an invented citation", () => {
    const transcript = shareTranscript(
      [
        { id: 1, role: "user", text: "Quelle dose ?" },
        {
          id: 2,
          role: "assistant",
          text: "La dose est de 270 mg [MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0].",
          evidence: evidence({
            unknownCitations: ["MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0"],
          }),
        },
      ],
      "en",
    );

    expect(transcript).toEqual([
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: answerWithheldCopy("en") },
    ]);
    expect(transcript.map((entry) => entry.text).join("\n")).not.toContain("270 mg");
  });
});
