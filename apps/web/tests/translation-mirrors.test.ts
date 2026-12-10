import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The `agent` namespace has three hand-maintained mirrors of `messages/*.json`:
 * the two `SurfaceMessageKeys` unions and the three standalone catalogs. They
 * drift silently because a missing key is not a type error at the call site,
 * the standalone surface just renders the raw message key. This test pins the
 * key sets together.
 */

const appRoot = join(import.meta.dir, "..");

function readCatalog(path: string): Record<string, Record<string, string>> {
  return JSON.parse(readFileSync(join(appRoot, path), "utf8"));
}

function catalogAgentKeys(path: string): string[] {
  return Object.keys(readCatalog(path).agent).sort();
}

function unionAgentKeys(path: string): string[] {
  const source = readFileSync(join(appRoot, path), "utf8");
  const start = source.indexOf("  agent:");
  const end = source.indexOf("  transactionalEmail:");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const block = source.slice(start, end);
  const keys = [...block.matchAll(/\| "([^"]+)"/g)].map((match) => match[1] as string);
  return [...new Set(keys)].sort();
}

const reference = catalogAgentKeys("messages/en.json");

const catalogMirrors = [
  "messages/fr.json",
  "messages/ar.json",
  "src/lib/translations.en.json",
  "src/lib/translations.fr.json",
  "src/lib/translations.ar.json",
];

const unionMirrors = ["src/lib/translations.server.ts", "src/lib/translations.standalone.ts"];

describe("agent translation mirrors", () => {
  it("has a non-empty agent key set in the reference catalog", () => {
    expect(reference.length).toBeGreaterThan(0);
  });

  for (const path of catalogMirrors) {
    it(`${path} carries every agent key`, () => {
      expect(catalogAgentKeys(path)).toEqual(reference);
    });
  }

  for (const path of unionMirrors) {
    it(`${path} SurfaceMessageKeys.agent carries every agent key`, () => {
      expect(unionAgentKeys(path)).toEqual(reference);
    });
  }
});
