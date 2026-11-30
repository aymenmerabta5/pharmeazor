import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * One chunker.
 *
 * The corpus was once built by `packages/modules/src/retrieval/chunk.ts` while
 * `tooling/cleaning-lab` shipped a second, better-tuned splitter that produced
 * review samples. Every measurement afterwards described the packer, and the
 * preview kept drifting. `docs/RETRIEVAL-PLAN.md` retires the second one.
 *
 * These tests fail if a splitter grows back in the cleaning lab, so the rule
 * survives without a reviewer having to remember it.
 */
const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const CLEANING_LAB = join(REPO_ROOT, "tooling", "cleaning-lab");
const CHUNKER = join(REPO_ROOT, "packages", "modules", "src", "retrieval", "chunk.ts");

/** Identifiers that only a chunker declares, not the generic `chunk_size` read buffer. */
const SPLITTER_MARKERS = [
  "chunk_size_tokens",
  "chunk_overlap_tokens",
  "preview_chunks_per_document",
  "merge_min_tokens",
  "tiktoken",
] as const;

async function pythonFilesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === ".venv" || entry.name === "output" || entry.name === "__pycache__")
        continue;
      files.push(...(await pythonFilesUnder(path)));
    } else if (entry.isFile() && entry.name.endsWith(".py")) {
      files.push(path);
    }
  }
  return files;
}

describe("single chunker", () => {
  it("keeps the only chunker in the retrieval module", () => {
    expect(existsSync(CHUNKER)).toBe(true);
  });

  it("removed the cleaning-lab preview splitter", () => {
    expect(existsSync(join(CLEANING_LAB, "pipeline", "chunking.py"))).toBe(false);
  });

  it("has no splitter settings left in the cleaning-lab Python tree", async () => {
    const offenders: string[] = [];
    for (const path of await pythonFilesUnder(CLEANING_LAB)) {
      const source = await readFile(path, "utf8");
      const marker = SPLITTER_MARKERS.find((candidate) => source.includes(candidate));
      if (marker) offenders.push(`${path}: ${marker}`);
    }
    expect(offenders).toEqual([]);
  });

  it("has no chunking block left in the cleaning-lab config", async () => {
    const config = await readFile(join(CLEANING_LAB, "config.yaml"), "utf8");
    const chunkingKey = config
      .split(/\r?\n/)
      .filter((line) => line.trimStart().startsWith("chunking:"));
    expect(chunkingKey).toEqual([]);
  });

  it("has no cleaning-lab script that asks the pipeline to chunk", async () => {
    const manifest = JSON.parse(await readFile(join(CLEANING_LAB, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    const offenders = Object.entries(manifest.scripts ?? {}).filter(([, command]) =>
      /--no-chunks|--chunks/.test(command),
    );
    expect(offenders).toEqual([]);
  });
});
