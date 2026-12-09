#!/usr/bin/env bun
/**
 * Cross-check the source authority levels across the surfaces that are
 * committed to the repository.
 *
 * `tooling/collection-lab/config.yaml` is canonical, `docs/sources.md`
 * publishes the assignment, and `packages/services/src/retrieval/authority.ts`
 * defines what each level means. `data/metadata/sources.csv` is a derived
 * cache and is checked when it exists. Authority decides which passage wins
 * when two sources disagree, so a silent drift here changes clinical answers;
 * the check fails instead of warning.
 *
 * The config reader is intentionally a small line parser rather than a YAML
 * dependency: this script runs in CI before anything is allowed to touch the
 * network, and it only needs the `sources:` list shape it validates.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { authorityDescriptor } from "../packages/services/src/retrieval/authority.ts";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CONFIG_PATH = join(ROOT, "tooling", "collection-lab", "config.yaml");
const DOCS_PATH = join(ROOT, "docs", "sources.md");
const CACHE_PATH = join(ROOT, "tooling", "collection-lab", "data", "metadata", "sources.csv");

interface ConfigSource {
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly line: number;
}

function parseConfigSources(text: string): Map<string, ConfigSource> {
  const sources = new Map<string, ConfigSource>();
  let inSources = false;
  let current: { sourceId?: string; authorityLevel?: number; line: number } | null = null;

  const finish = (): void => {
    if (!current) return;
    if (!current.sourceId) {
      throw new Error(`config.yaml:${current.line}: source entry has no source_id`);
    }
    if (current.authorityLevel === undefined) {
      throw new Error(`config.yaml:${current.line}: ${current.sourceId} has no authority_level`);
    }
    if (sources.has(current.sourceId)) {
      throw new Error(`config.yaml:${current.line}: duplicate source_id ${current.sourceId}`);
    }
    sources.set(current.sourceId, {
      sourceId: current.sourceId,
      authorityLevel: current.authorityLevel,
      line: current.line,
    });
    current = null;
  };

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;

    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      finish();
      inSources = trimmed === "sources:";
      continue;
    }
    if (!inSources) continue;

    if (trimmed.startsWith("- ")) {
      finish();
      current = { line: index + 1 };
      const match = /^-\s+source_id:\s*["']?([A-Za-z0-9_]+)["']?$/.exec(trimmed);
      if (!match) {
        throw new Error(`config.yaml:${index + 1}: malformed source entry: ${trimmed}`);
      }
      current.sourceId = match[1]!;
      continue;
    }

    if (!current) {
      throw new Error(`config.yaml:${index + 1}: source field outside a source entry`);
    }
    const level = /^authority_level:\s*["']?(\d+)["']?$/.exec(trimmed);
    if (level) current.authorityLevel = Number(level[1]);
  }

  finish();
  return sources;
}

function parseDocsAuthority(text: string): Map<string, number> {
  const authority = new Map<string, number>();
  let sawHeader = false;
  let inTable = false;

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!line.startsWith("|")) {
      if (inTable) break;
      continue;
    }

    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());

    if (!sawHeader) {
      if (cells[0] === "Source" && cells[1] === "Authority") {
        sawHeader = true;
        inTable = true;
      }
      continue;
    }

    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;

    const source = /^`([^`]+)`$/.exec(cells[0] ?? "");
    const level = Number(cells[1]);
    if (!source || !Number.isInteger(level)) {
      throw new Error(`docs/sources.md:${index + 1}: malformed authority table row`);
    }
    if (authority.has(source[1]!)) {
      throw new Error(`docs/sources.md:${index + 1}: duplicate authority row for ${source[1]}`);
    }
    authority.set(source[1]!, level);
  }

  if (!sawHeader) {
    throw new Error("docs/sources.md: canonical authority table not found");
  }
  return authority;
}

/** Minimal RFC 4180 reader; the registry cache quotes notes that hold commas. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseCacheAuthority(text: string): Map<string, number> {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error("sources.csv: empty file");

  const sourceColumn = header.indexOf("source_id");
  const authorityColumn = header.indexOf("authority_level");
  if (sourceColumn < 0 || authorityColumn < 0) {
    throw new Error("sources.csv: source_id or authority_level column is missing");
  }

  const authority = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (row.every((cell) => cell.trim().length === 0)) continue;
    const sourceId = row[sourceColumn]?.trim() ?? "";
    const level = Number(row[authorityColumn]);
    if (sourceId.length === 0 || !Number.isInteger(level)) {
      throw new Error(`sources.csv:${index + 2}: malformed authority row`);
    }
    authority.set(sourceId, level);
  }
  return authority;
}

function describeDifference(
  expected: Map<string, number>,
  expectedName: string,
  actual: Map<string, number>,
  actualName: string,
): string[] {
  const problems: string[] = [];
  for (const [sourceId, level] of expected) {
    const other = actual.get(sourceId);
    if (other === undefined) {
      problems.push(`${sourceId}: ${level} in ${expectedName}, missing from ${actualName}`);
    } else if (other !== level) {
      problems.push(`${sourceId}: ${level} in ${expectedName}, ${other} in ${actualName}`);
    }
  }
  for (const sourceId of actual.keys()) {
    if (!expected.has(sourceId)) {
      problems.push(`${sourceId}: listed in ${actualName} but not in ${expectedName}`);
    }
  }
  return problems;
}

function levelsOf(sources: Map<string, number>): Set<number> {
  return new Set(sources.values());
}

function main(): void {
  const config = parseConfigSources(readFileSync(CONFIG_PATH, "utf8"));
  const configured = new Map(
    [...config].map(([sourceId, source]) => [sourceId, source.authorityLevel] as const),
  );
  const docs = parseDocsAuthority(readFileSync(DOCS_PATH, "utf8"));

  const problems: string[] = [];
  problems.push(...describeDifference(configured, "config.yaml", docs, "docs/sources.md"));

  if (existsSync(CACHE_PATH)) {
    const cache = parseCacheAuthority(readFileSync(CACHE_PATH, "utf8"));
    problems.push(...describeDifference(configured, "config.yaml", cache, "sources.csv"));
  }

  const configLevels = levelsOf(configured);
  for (const level of new Set([...configLevels, ...new Set(docs.values())])) {
    if (authorityDescriptor(level).level !== level) {
      problems.push(`level ${level} is assigned but authority.ts defines no descriptor for it`);
    }
    if (level === 2) {
      problems.push("level 2 is reserved (no current source) but a committed source is assigned 2");
    }
  }

  if (problems.length === 0) {
    console.log(`Source authority check passed (${config.size} sources).`);
    return;
  }

  console.error("Source authority drift:");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("Fix the committed surfaces; config.yaml is canonical.");
  process.exitCode = 1;
}

main();
