import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { getTableColumns, type Table } from "drizzle-orm";

import * as retrievalSchema from "../src/schema/retrieval";

/**
 * Static parity between the Drizzle retrieval schema and the hand-written
 * idempotent DDL, so `schema/retrieval.ts` and `ensure-retrieval.ts` cannot
 * drift apart silently (they must change together; see the header of
 * `schema/retrieval.ts`).
 *
 * Both inventories are read from the files at test runtime — no column or
 * table list is hard-coded here, so a column added to both sides (schema
 * property + DDL column, as concurrent work does for retrieval_products)
 * keeps this green, while adding it to only one side fails.
 *
 * Limits of the DDL side, deliberately: it inventories table and column
 * NAMES only (first identifier per top-level comma segment of a
 * `CREATE TABLE` body, plus `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`).
 * Types, defaults, constraints and indexes are not compared. The scanner
 * skips single-quoted strings, `--` comments and `$$...$$` blocks (the
 * `DO $$ ... $$` migration guard in the DDL) while balancing parentheses.
 *
 * Scope: tables declared with `pgTable(...)` directly in
 * `schema/retrieval.ts`. The kg sidecar tables re-exported from that file
 * (`export * from "./kg"`) have their own schema/DDL pair and are out of
 * scope here; the `export const <name> = pgTable("<table>", ...)` source
 * regex is what draws the boundary.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const schemaSource = readFileSync(join(root, "src/schema/retrieval.ts"), "utf8");
const ensureSource = readFileSync(join(root, "src/workers/database/ensure-retrieval.ts"), "utf8");

interface DirectTable {
  readonly exportName: string;
  readonly tableName: string;
}

function directTables(): DirectTable[] {
  const pattern = /export const (\w+) = pgTable\(\s*"([a-z_][a-z0-9_]*)"/g;
  return [...schemaSource.matchAll(pattern)].map((match) => ({
    exportName: match[1]!,
    tableName: match[2]!,
  }));
}

function schemaInventory(): Map<string, Set<string>> {
  const inventory = new Map<string, Set<string>>();
  const moduleRecord = retrievalSchema as unknown as Record<string, unknown>;
  for (const { exportName, tableName } of directTables()) {
    const table = moduleRecord[exportName] as Table | undefined;
    if (!table) throw new Error(`schema export ${exportName} is not a table`);
    inventory.set(tableName, new Set(Object.values(getTableColumns(table)).map((c) => c.name)));
  }
  return inventory;
}

const CONSTRAINT_KEYWORDS = new Set([
  "primary",
  "unique",
  "constraint",
  "check",
  "foreign",
  "references",
  "exclude",
  "like",
]);

/** Index just past the bracket matching `openIndex`, skipping strings/comments/dollar quotes. */
function matchingParen(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "'") {
      i += 1;
      while (i < text.length && text[i] !== "'") i += 1;
      continue;
    }
    if (ch === "$" && text[i + 1] === "$") {
      const close = text.indexOf("$$", i + 2);
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    if (ch === "-" && text[i + 1] === "-") {
      const newline = text.indexOf("\n", i);
      if (newline === -1) break;
      i = newline;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error("unbalanced parentheses in ensure-retrieval DDL");
}

/** Split a CREATE TABLE body on top-level commas (depth 0, outside strings). */
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === "'") {
      i += 1;
      while (i < body.length && body[i] !== "'") i += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

function ensureInventory(): Map<string, Set<string>> {
  const inventory = new Map<string, Set<string>>();
  const columnsOf = (table: string): Set<string> => {
    const existing = inventory.get(table);
    if (existing) return existing;
    const created = new Set<string>();
    inventory.set(table, created);
    return created;
  };

  const createPattern = /CREATE TABLE IF NOT EXISTS\s+([a-z_][a-z0-9_]*)\s*\(/gi;
  for (const match of ensureSource.matchAll(createPattern)) {
    const table = match[1]!.toLowerCase();
    const openIndex = ensureSource.indexOf("(", match.index);
    const closeIndex = matchingParen(ensureSource, openIndex);
    for (const segment of splitTopLevel(ensureSource.slice(openIndex + 1, closeIndex))) {
      const first = /^\s*"?([a-z_][a-z0-9_]*)"?/i.exec(segment)?.[1]?.toLowerCase();
      if (first && !CONSTRAINT_KEYWORDS.has(first)) columnsOf(table).add(first);
    }
  }

  const alterPattern =
    /ALTER TABLE\s+([a-z_][a-z0-9_]*)\s+ADD COLUMN IF NOT EXISTS\s+([a-z_][a-z0-9_]*)/gi;
  for (const match of ensureSource.matchAll(alterPattern)) {
    columnsOf(match[1]!.toLowerCase()).add(match[2]!.toLowerCase());
  }
  return inventory;
}

function difference(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  return [...left].filter((value) => !right.has(value)).sort();
}

describe("retrieval DDL parity (schema/retrieval.ts vs ensure-retrieval.ts)", () => {
  it("declares the same direct tables on both sides", () => {
    const schemaTables = new Set(schemaInventory().keys());
    const ensureTables = new Set(ensureInventory().keys());
    expect({
      onlyInSchema: difference(schemaTables, ensureTables),
      onlyInEnsureDdl: difference(ensureTables, schemaTables),
    }).toEqual({ onlyInSchema: [], onlyInEnsureDdl: [] });
  });

  it("declares the same columns per table on both sides", () => {
    const schema = schemaInventory();
    const ensure = ensureInventory();
    const drift: Record<string, { onlyInSchema: string[]; onlyInEnsureDdl: string[] }> = {};
    for (const [table, schemaColumns] of schema) {
      const ensureColumns = ensure.get(table);
      if (!ensureColumns) continue; // covered by the table-set test above
      const onlyInSchema = difference(schemaColumns, ensureColumns);
      const onlyInEnsureDdl = difference(ensureColumns, schemaColumns);
      if (onlyInSchema.length > 0 || onlyInEnsureDdl.length > 0) {
        drift[table] = { onlyInSchema, onlyInEnsureDdl };
      }
    }
    expect(drift).toEqual({});
  });
});
