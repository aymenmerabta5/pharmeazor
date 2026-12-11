import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db } from "@repo/database";
import { foldInteractionText } from "@repo/services/retrieval";

import { textArray } from "../../adapters/retrieval/sql";
import { cliCursor } from "./cli";
import { parseCsv } from "./provenance";

/**
 * Import the parsed ANSM Thesaurus into `retrieval_interactions` and
 * `retrieval_interaction_classes`.
 *
 * The input is produced offline by `tooling/cleaning-lab/thesaurus.py` from the
 * official ANSM PDFs. This worker never downloads anything and never invents a
 * row: it validates the JSONL, joins each pair to the project's 40 medicines by
 * folded INN, and upserts.
 *
 *   bun run retrieval:import-interactions
 *   bun run retrieval:import-interactions -- --dry-run
 *   bun run retrieval:import-interactions -- --prune
 *
 * `--prune` deletes rows that are no longer in the input, so a re-parsed
 * edition cannot leave an obsolete pair behind.
 */

const DEFAULT_INTERACTIONS =
  "tooling/cleaning-lab/output/structured/thesaurus/thesaurus-interactions.jsonl";
const DEFAULT_CLASSES = "tooling/cleaning-lab/output/structured/thesaurus/thesaurus-classes.jsonl";
const DEFAULT_MEDICINES = "docs/data/medicines.csv";

interface Options {
  readonly interactions: string;
  readonly classes: string;
  readonly medicines: string;
  readonly dryRun: boolean;
  readonly prune: boolean;
}

interface InteractionRecord {
  pair_key: string;
  a_label: string;
  a_norm: string;
  a_kind: string;
  b_label: string;
  b_norm: string;
  b_kind: string;
  severity: string;
  severity_rank: number;
  severity_labels: string[];
  risk_text: string;
  source_pages: number[];
  source_id: string;
  source_url: string;
  edition: string;
  medicine_ids: string[];
}

interface ClassRecord {
  substance_norm: string;
  substance_label: string;
  class_norm: string;
  class_label: string;
  source_id: string;
}

function parseOptions(argv: readonly string[]): Options {
  let interactions = DEFAULT_INTERACTIONS;
  let classes = DEFAULT_CLASSES;
  let medicines = DEFAULT_MEDICINES;
  let dryRun = false;
  let prune = false;
  const cursor = cliCursor(argv);
  while (!cursor.done) {
    const arg = cursor.flag;
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--prune") {
      prune = true;
    } else if (arg === "--interactions") {
      interactions = cursor.value();
    } else if (arg === "--classes") {
      classes = cursor.value();
    } else if (arg === "--medicines") {
      medicines = cursor.value();
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: import-interactions [--interactions <jsonl>] [--classes <jsonl>] " +
          "[--medicines <csv>] [--dry-run] [--prune]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
    cursor.advance();
  }
  return { interactions, classes, medicines, dryRun, prune };
}

async function readJsonl(path: string): Promise<Record<string, unknown>[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`Input not readable (${path}): ${detail}`);
  }
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        throw new Error(`${path}:${index + 1} is not valid JSON`);
      }
    });
}

function requireText(value: unknown, field: string, line: number): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} is missing on line ${line}`);
  }
  return value;
}

function optionalText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * The source PDF pages the parser recorded for one pair.
 *
 * A page is a positive integer. Anything else is dropped rather than guessed:
 * a wrong page is worse than no page, and the passage text remains the exact
 * evidence. Duplicates are removed and the list is sorted for stable diffs.
 */
export function pageList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const pages = value.filter(
    (item): item is number => typeof item === "number" && Number.isInteger(item) && item > 0,
  );
  return [...new Set(pages)].sort((left, right) => left - right);
}

/**
 * Split an INN list on `+` outside parentheses. `cotrimoxazole (sulfaméthoxazole
 * + triméthoprime)` is one medicine, not two.
 */
export function splitInn(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "+" && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

async function readMedicineIndex(path: string): Promise<Map<string, string>> {
  const text = await readFile(path, "utf8");
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error(`Medicine list is empty (${path})`);
  const index = new Map(header.map((name, position) => [name.trim(), position]));
  for (const required of ["medicine_id", "inn"]) {
    if (!index.has(required)) throw new Error(`Medicine list is missing the ${required} column`);
  }
  const byInn = new Map<string, string>();
  for (const row of rows) {
    const medicineId = (row[index.get("medicine_id")!] ?? "").trim();
    const inn = (row[index.get("inn")!] ?? "").trim();
    if (!medicineId || !inn) continue;
    for (const part of splitInn(inn)) {
      const norm = foldInteractionText(part);
      if (norm && !byInn.has(norm)) byInn.set(norm, medicineId);
    }
  }
  return byInn;
}

export function buildInteractions(
  raw: readonly Record<string, unknown>[],
  byInn: ReadonlyMap<string, string>,
): InteractionRecord[] {
  return raw.map((row, position) => {
    const line = position + 1;
    const a = row.a;
    const b = row.b;
    if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
      throw new Error(`a/b are missing on line ${line}`);
    }
    const aNorm = requireText((a as Record<string, unknown>).norm, "a.norm", line);
    const bNorm = requireText((b as Record<string, unknown>).norm, "b.norm", line);
    const severityRank = row.severity_rank;
    if (typeof severityRank !== "number" || !Number.isInteger(severityRank)) {
      throw new Error(`severity_rank is missing on line ${line}`);
    }
    const medicineIds = [...new Set([byInn.get(aNorm), byInn.get(bNorm)])].filter(
      (value): value is string => Boolean(value),
    );
    return {
      pair_key: requireText(row.pair_key, "pair_key", line),
      a_label: requireText((a as Record<string, unknown>).label, "a.label", line),
      a_norm: aNorm,
      a_kind: requireText((a as Record<string, unknown>).kind, "a.kind", line),
      b_label: requireText((b as Record<string, unknown>).label, "b.label", line),
      b_norm: bNorm,
      b_kind: requireText((b as Record<string, unknown>).kind, "b.kind", line),
      severity: requireText(row.severity, "severity", line),
      severity_rank: severityRank,
      severity_labels: stringList(row.severity_labels),
      risk_text: optionalText(row.risk_text),
      source_pages: pageList(row.pages),
      source_id: requireText(row.source_id, "source_id", line),
      source_url: requireText(row.source_url, "source_url", line),
      edition: requireText(row.edition, "edition", line),
      medicine_ids: medicineIds,
    };
  });
}

function buildClasses(raw: readonly Record<string, unknown>[]): ClassRecord[] {
  return raw.map((row, position) => {
    const line = position + 1;
    return {
      substance_norm: requireText(row.substance_norm, "substance_norm", line),
      substance_label: requireText(row.substance, "substance", line),
      class_norm: requireText(row.class_norm, "class_norm", line),
      class_label: requireText(row.class_label, "class_label", line),
      source_id: requireText(row.source_id, "source_id", line),
    };
  });
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const startedAt = performance.now();
  const byInn = await readMedicineIndex(options.medicines);
  const interactions = buildInteractions(await readJsonl(options.interactions), byInn);
  const classes = buildClasses(await readJsonl(options.classes));

  const severityCounts: Record<string, number> = {};
  for (const row of interactions) {
    severityCounts[row.severity] = (severityCounts[row.severity] ?? 0) + 1;
  }
  const summary = {
    ok: true,
    dryRun: options.dryRun,
    interactions: interactions.length,
    classes: classes.length,
    medicinesMatched: new Set(interactions.flatMap((row) => row.medicine_ids)).size,
    severityCounts,
    elapsedMs: Math.round(performance.now() - startedAt),
  };

  if (options.dryRun) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const interactionPayload = JSON.stringify(interactions);
  await db.execute(sql`
    WITH incoming AS (
      SELECT *
      FROM jsonb_to_recordset(${interactionPayload}::jsonb) AS x(
        pair_key text,
        a_label text,
        a_norm text,
        a_kind text,
        b_label text,
        b_norm text,
        b_kind text,
        severity text,
        severity_rank smallint,
        severity_labels text[],
        risk_text text,
        source_pages integer[],
        source_id text,
        source_url text,
        edition text,
        medicine_ids text[]
      )
    )
    INSERT INTO retrieval_interactions (
      pair_key, a_label, a_norm, a_kind, b_label, b_norm, b_kind, severity,
      severity_rank, severity_labels, risk_text, source_pages, source_id, source_url, edition,
      medicine_ids, updated_at
    )
    SELECT pair_key, a_label, a_norm, a_kind, b_label, b_norm, b_kind, severity,
           severity_rank, severity_labels, risk_text, source_pages, source_id, source_url, edition,
           medicine_ids, now()
    FROM incoming
    ON CONFLICT (pair_key) DO UPDATE SET
      a_label = EXCLUDED.a_label,
      a_norm = EXCLUDED.a_norm,
      a_kind = EXCLUDED.a_kind,
      b_label = EXCLUDED.b_label,
      b_norm = EXCLUDED.b_norm,
      b_kind = EXCLUDED.b_kind,
      severity = EXCLUDED.severity,
      severity_rank = EXCLUDED.severity_rank,
      severity_labels = EXCLUDED.severity_labels,
      risk_text = EXCLUDED.risk_text,
      source_pages = EXCLUDED.source_pages,
      source_id = EXCLUDED.source_id,
      source_url = EXCLUDED.source_url,
      edition = EXCLUDED.edition,
      medicine_ids = EXCLUDED.medicine_ids,
      updated_at = now()
  `);

  const classPayload = JSON.stringify(classes);
  await db.execute(sql`
    WITH incoming AS (
      SELECT *
      FROM jsonb_to_recordset(${classPayload}::jsonb) AS x(
        substance_norm text,
        substance_label text,
        class_norm text,
        class_label text,
        source_id text
      )
    )
    INSERT INTO retrieval_interaction_classes (
      substance_norm, substance_label, class_norm, class_label, source_id, updated_at
    )
    SELECT substance_norm, substance_label, class_norm, class_label, source_id, now()
    FROM incoming
    ON CONFLICT (substance_norm, class_norm) DO UPDATE SET
      substance_label = EXCLUDED.substance_label,
      class_label = EXCLUDED.class_label,
      source_id = EXCLUDED.source_id,
      updated_at = now()
  `);

  let prunedInteractions = 0;
  let prunedClasses = 0;
  if (options.prune) {
    const interactionKeys = interactions.map((row) => row.pair_key);
    const classKeys = classes.map((row) => `${row.substance_norm}|${row.class_norm}`);
    const removedInteractions = await db.execute<{ pair_key: string }>(sql`
      DELETE FROM retrieval_interactions
      WHERE NOT (pair_key = ANY(${textArray(interactionKeys)}))
      RETURNING pair_key
    `);
    const removedClasses = await db.execute<{ key: string }>(sql`
      DELETE FROM retrieval_interaction_classes
      WHERE NOT ((substance_norm || '|' || class_norm) = ANY(${textArray(classKeys)}))
      RETURNING substance_norm || '|' || class_norm AS key
    `);
    prunedInteractions = removedInteractions.rows.length;
    prunedClasses = removedClasses.rows.length;
  }

  const stored = await db.execute<{ interactions: number; classes: number }>(sql`
    SELECT
      (SELECT count(*)::int FROM retrieval_interactions) AS interactions,
      (SELECT count(*)::int FROM retrieval_interaction_classes) AS classes
  `);

  console.log(
    JSON.stringify(
      {
        ...summary,
        stored: {
          interactions: Number(stored.rows[0]?.interactions ?? 0),
          classes: Number(stored.rows[0]?.classes ?? 0),
        },
        pruned: { interactions: prunedInteractions, classes: prunedClasses },
      },
      null,
      2,
    ),
  );
}

// Importing this module for its pure mapping must not touch the database.
if (import.meta.main) {
  await main();
}
