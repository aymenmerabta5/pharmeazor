import { describe, expect, it } from "bun:test";
import { answerWithheldCopy } from "../src/features/agent/answer-withheld-copy";

describe("answerWithheldCopy", () => {
  it("localizes the placeholder and falls back to English", () => {
    expect(answerWithheldCopy("en")).toContain("not shown");
    expect(answerWithheldCopy("fr-FR")).not.toBe(answerWithheldCopy("en"));
    expect(answerWithheldCopy("ar-EG")).not.toBe(answerWithheldCopy("en"));
    expect(answerWithheldCopy("de")).toBe(answerWithheldCopy("en"));
  });
});
