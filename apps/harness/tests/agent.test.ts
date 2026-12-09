import { afterEach, describe, expect, it } from "bun:test";

import agent from "../agent/agent";
import { requireGroqApiKey } from "../agent/lib/groq.ts";

const originalKey = process.env.GROQ_API_KEY;

afterEach(() => {
  if (originalKey === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = originalKey;
});

describe("Eve agent smoke", () => {
  it("loads the generated agent definition", () => {
    expect(agent).toBeDefined();
  });

  it("rejects a missing or placeholder Groq key without echoing it", () => {
    process.env.GROQ_API_KEY = "";
    expect(() => requireGroqApiKey()).toThrow(/GROQ_API_KEY is not configured/);

    process.env.GROQ_API_KEY = "REPLACE_WITH_GROQ_API_KEY";
    let message = "";
    try {
      requireGroqApiKey();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("GROQ_API_KEY is not configured");
    expect(message).not.toContain("REPLACE_WITH_GROQ_API_KEY");

    process.env.GROQ_API_KEY = "gsk_test_only_key";
    expect(requireGroqApiKey()).toBe("gsk_test_only_key");
  });
});
