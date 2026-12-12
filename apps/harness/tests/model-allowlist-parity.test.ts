import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "bun:test";

/**
 * Parity guard for the duplicated model allowlists.
 *
 * The same three pinned model ids are allowlisted at several sites that
 * cannot import one another (the Eve harness, the server env schema, the
 * title and reasoning adapters, and the benchmark judge). Each site carries
 * a sync-obligation comment pointing here. This test reads every site's
 * source and fails loudly when a pinned id drifts at any one of them, so a
 * deliberate model change is made - and reviewed - in one place.
 */

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

const SITES = {
  modelProvider: "apps/harness/agent/lib/model-provider.ts",
  serverSchema: "packages/config/src/server-schema.ts",
  title: "packages/api/src/harness/title.ts",
  reasoningAdapter: "packages/api/src/adapters/reasoning/groq.ts",
  reasoningComposition: "packages/api/src/composition/reasoning.ts",
  judge: "packages/benchmark/src/evaluation/judge.ts",
} as const;

const PINNED = {
  groq: "openai/gpt-oss-120b",
  openrouter: "google/gemma-4-31b-it:free",
  openrouterAlternative: "nvidia/nemotron-3.5-super-vl:free",
} as const;

function readSite(path: string): string {
  return readFileSync(join(REPO_ROOT, path), "utf8");
}

function literal(source: string, pattern: RegExp, site: string, name: string): string {
  const match = pattern.exec(source);
  if (!match?.[1]) {
    throw new Error(
      `Model allowlist parity: could not extract ${name} from ${site}; ` +
        "the site's exported constant/literal shape changed - update this test's extractor.",
    );
  }
  return match[1];
}

function constLiteral(source: string, constName: string, site: string): string {
  return literal(source, new RegExp(`const ${constName} = "([^"]+)"`), site, constName);
}

describe("model allowlist parity", () => {
  it("pins the harness model-provider constants to the expected ids", () => {
    const source = readSite(SITES.modelProvider);

    expect(constLiteral(source, "GROQ_AGENT_MODEL_ID", SITES.modelProvider)).toBe(PINNED.groq);
    expect(constLiteral(source, "OPENROUTER_AGENT_MODEL_ID", SITES.modelProvider)).toBe(
      PINNED.openrouter,
    );
    expect(constLiteral(source, "OPENROUTER_AGENT_MODEL_ALTERNATIVE_ID", SITES.modelProvider)).toBe(
      PINNED.openrouterAlternative,
    );
  });

  it("pins the server-schema AGENT_MODEL_ID literals to the same ids", () => {
    const source = readSite(SITES.serverSchema);
    const literals = [...source.matchAll(/^\s+value === "([^"]+)"/gm)].map((match) => match[1]);

    expect(new Set(literals)).toEqual(
      new Set([PINNED.groq, PINNED.openrouter, PINNED.openrouterAlternative]),
    );
  });

  it("pins the title adapter literals to the same ids", () => {
    const source = readSite(SITES.title);

    expect(constLiteral(source, "GROQ_MODEL", SITES.title)).toBe(PINNED.groq);
    expect(constLiteral(source, "OPENROUTER_MODEL", SITES.title)).toBe(PINNED.openrouter);
    expect(constLiteral(source, "OPENROUTER_MODEL_ALTERNATIVE", SITES.title)).toBe(
      PINNED.openrouterAlternative,
    );
  });

  it("pins the reasoning adapter constants to the same ids", () => {
    const source = readSite(SITES.reasoningAdapter);

    expect(constLiteral(source, "GROQ_REASONING_MODEL", SITES.reasoningAdapter)).toBe(PINNED.groq);
    expect(constLiteral(source, "OPENROUTER_REASONING_MODEL", SITES.reasoningAdapter)).toBe(
      PINNED.openrouter,
    );
    expect(
      constLiteral(source, "OPENROUTER_REASONING_MODEL_ALTERNATIVE", SITES.reasoningAdapter),
    ).toBe(PINNED.openrouterAlternative);
  });

  it("keeps the reasoning composition on the adapter constants (no local literals)", () => {
    const source = readSite(SITES.reasoningComposition);

    for (const name of [
      "GROQ_REASONING_MODEL",
      "OPENROUTER_REASONING_MODEL",
      "OPENROUTER_REASONING_MODEL_ALTERNATIVE",
    ]) {
      expect(source).toContain(name);
    }
    expect(source).not.toContain(PINNED.groq);
    expect(source).not.toContain(PINNED.openrouter);
    expect(source).not.toContain(PINNED.openrouterAlternative);
  });

  it("pins the benchmark judge ids to the same groq and openrouter ids", () => {
    const source = readSite(SITES.judge);

    expect(constLiteral(source, "JUDGE_MODEL_ID", SITES.judge)).toBe(PINNED.groq);
    expect(source).toContain(`"${PINNED.openrouter}"`);
    expect(source).toContain(`"${PINNED.openrouterAlternative}"`);
  });

  it("carries a sync-obligation comment at every duplication site", () => {
    for (const path of Object.values(SITES)) {
      expect(readSite(path), `${path} must point back to this parity test`).toContain(
        "apps/harness/tests/model-allowlist-parity.test.ts",
      );
    }
  });
});
