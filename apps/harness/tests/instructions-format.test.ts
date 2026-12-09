import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

const instructions = readFileSync(new URL("../agent/instructions.md", import.meta.url), "utf8");

describe("agent answer-format contract", () => {
  it("declares the four required answer parts in order", () => {
    expect(instructions).toContain("## Answer format (every answer)");

    const positions = [
      "**(a) Short answer.**",
      "**(b) Explanation.**",
      "**(c) Sources.**",
      "**(d) Confidence and limits.**",
    ].map((marker) => instructions.indexOf(marker));

    for (const position of positions) expect(position).toBeGreaterThanOrEqual(0);
    expect([...positions].sort((left, right) => left - right)).toEqual(positions);
  });

  it("requires authority, collection date, and an exact citation stamp per source", () => {
    expect(instructions).toContain("authorityLevel");
    expect(instructions).toContain("authority.label");
    expect(instructions).toContain("collectedAt");
    expect(instructions).toContain("collection date");
    expect(instructions).toContain("citationStamp");
    expect(instructions).toContain("Never invent, merge, or reorder a stamp.");
  });

  it("requires confidence and explicit limits", () => {
    expect(instructions).toContain("**high**, **medium**, or **low**");
    expect(instructions).toContain("what the evidence does not establish");
    expect(instructions).toContain("If the corpus returns nothing");
  });

  it("maps the reasoning tool's fields onto the same four parts", () => {
    expect(instructions).toContain(
      "For `reason_with_verified_evidence`, this part is the tool's `explanation`.",
    );
    expect(instructions).toContain("list only the entries in its `citations`");
    expect(instructions).toContain("use its `confidence`, `limitations`, and `conflict`");
  });

  it("does not ask the model to narrate tool calls or internal steps", () => {
    expect(instructions).toContain("Do not narrate your tool calls or internal steps here");
  });
});
