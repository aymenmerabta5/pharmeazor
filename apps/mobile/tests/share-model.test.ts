import { describe, expect, it } from "bun:test";
import {
  forkFailureCopyKey,
  isWellFormedShareToken,
  parseSharedConversation,
  principalEmailVerified,
  shareAccessState,
  shareCopy,
} from "../src/features/share/model";

const CONVERSATION = {
  conversation: {
    token: "a".repeat(40),
    title: "Dosage question",
    createdAt: "2026-11-21T10:00:00.000Z",
    transcript: [
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: "270 mg." },
    ],
  },
};

describe("parseSharedConversation", () => {
  it("reads the snapshot the share route serves", () => {
    const parsed = parseSharedConversation(CONVERSATION);
    expect(parsed?.token).toBe("a".repeat(40));
    expect(parsed?.title).toBe("Dosage question");
    expect(parsed?.transcript).toEqual([
      { role: "user", text: "Quelle dose ?" },
      { role: "assistant", text: "270 mg." },
    ]);
  });

  it("accepts the bare conversation object too", () => {
    expect(parseSharedConversation(CONVERSATION.conversation)?.title).toBe("Dosage question");
  });

  it("drops entries outside the text-only contract instead of losing the page", () => {
    const parsed = parseSharedConversation({
      conversation: {
        ...CONVERSATION.conversation,
        transcript: [
          { role: "user", text: "Question" },
          { role: "tool", text: "payload" },
          { role: "assistant" },
          null,
        ],
      },
    });
    expect(parsed?.transcript).toEqual([{ role: "user", text: "Question" }]);
  });

  it("preserves the server-derived blocked verdict and drops non-boolean flags", () => {
    const parsed = parseSharedConversation({
      conversation: {
        ...CONVERSATION.conversation,
        transcript: [
          { role: "user", text: "Question" },
          { role: "assistant", text: "withheld placeholder", blocked: true },
          { role: "assistant", text: "270 mg.", blocked: false },
          { role: "assistant", text: "Legacy answer.", blocked: "yes" },
        ],
      },
    });
    expect(parsed?.transcript).toEqual([
      { role: "user", text: "Question" },
      { role: "assistant", text: "withheld placeholder", blocked: true },
      { role: "assistant", text: "270 mg.", blocked: false },
      { role: "assistant", text: "Legacy answer." },
    ]);
  });

  it("returns null when the identity fields are missing", () => {
    expect(parseSharedConversation(null)).toBeNull();
    expect(parseSharedConversation("conversation")).toBeNull();
    expect(parseSharedConversation({ conversation: { title: "x" } })).toBeNull();
    expect(
      parseSharedConversation({ conversation: { ...CONVERSATION.conversation, transcript: null } }),
    ).toBeNull();
  });
});

describe("isWellFormedShareToken", () => {
  it("accepts the minted token shape and rejects the rest without a fetch", () => {
    expect(isWellFormedShareToken("a".repeat(40))).toBe(true);
    expect(isWellFormedShareToken("AbC_-123" + "x".repeat(32))).toBe(true);
    expect(isWellFormedShareToken("this-token-does-not-exist")).toBe(false);
    expect(isWellFormedShareToken("short")).toBe(false);
    expect(isWellFormedShareToken("a".repeat(65))).toBe(false);
    expect(isWellFormedShareToken("has spaces " + "a".repeat(40))).toBe(false);
  });
});

describe("shareAccessState", () => {
  it("mirrors the web page's continuation branching", () => {
    expect(
      shareAccessState({ signedIn: false, verificationRequired: true, canContinue: true }),
    ).toBe("signIn");
    expect(
      shareAccessState({ signedIn: true, verificationRequired: true, canContinue: true }),
    ).toBe("verify");
    expect(
      shareAccessState({ signedIn: true, verificationRequired: false, canContinue: false }),
    ).toBe("plan");
    expect(
      shareAccessState({ signedIn: true, verificationRequired: false, canContinue: true }),
    ).toBe("composer");
  });
});

describe("principalEmailVerified", () => {
  it("reads only an explicit boolean flag", () => {
    expect(principalEmailVerified({ emailVerified: true })).toBe(true);
    expect(principalEmailVerified({ emailVerified: false })).toBe(false);
    expect(principalEmailVerified({})).toBeNull();
    expect(principalEmailVerified(null)).toBeNull();
    expect(principalEmailVerified({ emailVerified: "yes" })).toBeNull();
  });
});

describe("forkFailureCopyKey", () => {
  it("maps every server reason to the web page's visitor copy", () => {
    expect(forkFailureCopyKey("auth")).toBe("signIn");
    expect(forkFailureCopyKey("awaiting_verification")).toBe("signIn");
    expect(forkFailureCopyKey("plan")).toBe("plan");
    expect(forkFailureCopyKey("quota")).toBe("quota");
    expect(forkFailureCopyKey("rate")).toBe("rate");
    expect(forkFailureCopyKey("missing")).toBe("missing");
    expect(forkFailureCopyKey("unavailable")).toBe("forkFailed");
    expect(forkFailureCopyKey("failed")).toBe("forkFailed");
  });
});

describe("shareCopy", () => {
  it("carries the web catalog wording in the three locales", () => {
    expect(shareCopy("en").sharedConversation).toBe("Shared conversation");
    expect(shareCopy("fr").sharedConversation).toBe("Conversation partagée");
    expect(shareCopy("ar-EG").sharedConversation).toBe("محادثة مشتركة");
    expect(shareCopy("de").signIn).toBe("Sign in to continue");
  });
});
