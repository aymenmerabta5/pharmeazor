import { describe, expect, it } from "bun:test";
import { collectGroqApiKeys, parseGroqApiKeys } from "../../../src/providers/groq/keys";

describe("parseGroqApiKeys", () => {
  it("splits on commas, trims and drops blanks and duplicates", () => {
    expect(parseGroqApiKeys(" gsk_a , gsk_b ,, gsk_a ")).toEqual(["gsk_a", "gsk_b"]);
  });

  it("preserves the first-seen order", () => {
    expect(parseGroqApiKeys("gsk_b,gsk_a,gsk_b")).toEqual(["gsk_b", "gsk_a"]);
  });

  it("ignores the .env.example placeholder", () => {
    expect(parseGroqApiKeys("REPLACE_WITH_GROQ_API_KEY")).toEqual([]);
    expect(parseGroqApiKeys("gsk_a,REPLACE_WITH_GROQ_API_KEYS")).toEqual(["gsk_a"]);
  });

  it("tolerates a quoted value", () => {
    expect(parseGroqApiKeys("\"gsk_a\",'gsk_b'")).toEqual(["gsk_a", "gsk_b"]);
  });

  it("returns an empty list for empty input", () => {
    expect(parseGroqApiKeys(undefined)).toEqual([]);
    expect(parseGroqApiKeys(null)).toEqual([]);
    expect(parseGroqApiKeys("   ")).toEqual([]);
  });
});

describe("collectGroqApiKeys", () => {
  it("merges the ring variable with the legacy single key", () => {
    expect(collectGroqApiKeys({ GROQ_API_KEYS: "gsk_a,gsk_b", GROQ_API_KEY: "gsk_b" })).toEqual([
      "gsk_a",
      "gsk_b",
    ]);
  });

  it("appends a legacy key that is not already in the ring", () => {
    expect(collectGroqApiKeys({ GROQ_API_KEYS: "gsk_a", GROQ_API_KEY: "gsk_old" })).toEqual([
      "gsk_a",
      "gsk_old",
    ]);
  });

  it("works with only the legacy variable", () => {
    expect(collectGroqApiKeys({ GROQ_API_KEY: "gsk_old" })).toEqual(["gsk_old"]);
  });

  it("returns an empty list when neither variable is set", () => {
    expect(collectGroqApiKeys({})).toEqual([]);
    expect(collectGroqApiKeys({ GROQ_API_KEYS: "", GROQ_API_KEY: "" })).toEqual([]);
  });
});
