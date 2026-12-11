/**
 * Read-only register comparison between the two Algerian nomenclature
 * documents of one medicine (SANTE_MSP, authority 1; PHARMNET_CATALOG).
 *
 *   bun tooling/rules/scripts/compare-nomenclature.ts
 *   bun tooling/rules/scripts/compare-nomenclature.ts MED001
 *
 * Each product line is parsed into its " · "-separated fields and keyed by the
 * registration number. For a registration number present in both documents the
 * differing fields are printed with the exact line text and whole-file offsets,
 * so a verified conflict can be quoted verbatim. Numbers present on one side
 * only are counted, never called a conflict by themselves.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CORPUS_ROOT = "tooling/cleaning-lab/output/documents";
const SOURCES = ["SANTE_MSP", "PHARMNET_CATALOG"] as const;

interface ProductRow {
  readonly file: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly medicineIds: readonly string[];
  readonly registration: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly lineText: string;
  readonly start: number;
  readonly end: number;
  readonly status: string;
}

const STATUS_BY_SECTION: Readonly<Record<string, string>> = {
  nomenclature_registered: "registered",
  nomenclature_non_renewed: "non_renewed",
  nomenclature_withdrawn: "withdrawn",
};

function listMarkdown(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listMarkdown(path));
    else if (entry.name.endsWith(".md")) files.push(path);
  }
  return files;
}

function frontMatterEnd(text: string): number {
  let dashes = 0;
  let consumed = 0;
  for (const line of text.split("\n")) {
    consumed += line.length + 1;
    if (line.trim() === "---") {
      dashes += 1;
      if (dashes === 2) return consumed;
    }
  }
  return 0;
}

function parseRows(file: string): ProductRow[] {
  const text = readFileSync(file, "utf8");
  const bodyStart = frontMatterEnd(text);
  const front = text.slice(0, bodyStart);
  const scalar = (key: string): string => {
    const match = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "mu"));
    return match?.[1]?.trim().replace(/^['"]|['"]$/gu, "") ?? "";
  };
  const idsBlock = front.match(/^medicine_ids:\n((?:- .*\n?)*)/mu)?.[1] ?? "";
  const medicineIds = idsBlock
    .split("\n")
    .map((line) => line.replace(/^- /u, "").trim())
    .filter((id) => id.length > 0);

  const sections: { code: string; start: number; end: number }[] = [];
  let current: { code?: string; start?: number; end?: number } = {};
  for (const line of front.split("\n")) {
    const code = line.match(/^- code: (.*)$/u);
    if (code) {
      if (current.code && current.start !== undefined && current.end !== undefined) {
        sections.push({ code: current.code, start: current.start, end: current.end });
      }
      current = { code: code[1]!.trim() };
      continue;
    }
    const start = line.match(/^ {2}start_char: (\d+)$/u);
    if (start) current.start = Number(start[1]);
    const end = line.match(/^ {2}end_char: (\d+)$/u);
    if (end) current.end = Number(end[1]);
  }
  if (current.code && current.start !== undefined && current.end !== undefined) {
    sections.push({ code: current.code, start: current.start, end: current.end });
  }
  const statusAt = (bodyOffset: number): string => {
    for (const section of sections) {
      if (bodyOffset >= section.start && bodyOffset < section.end) {
        return STATUS_BY_SECTION[section.code] ?? section.code;
      }
    }
    return "unknown";
  };

  const rows: ProductRow[] = [];
  const lines = text.split("\n");
  let offset = 0;
  for (const line of lines) {
    const start = offset;
    offset += line.length + 1;
    if (!line.startsWith("- **")) continue;
    const fields: Record<string, string> = {};
    for (const segment of line.split(" · ")) {
      const match = segment.match(/^(?:- \*\*.*?\*\* - )?([^:]+):\s*(.*)$/u);
      if (!match) continue;
      fields[match[1]!.trim()] = match[2]!.trim();
    }
    const name = line.match(/^- \*\*(.*?)\*\*/u)?.[1]?.trim() ?? "";
    const registration = fields["N° enregistrement"] ?? "";
    if (!registration) continue;
    rows.push({
      file: file.replace(/\\/gu, "/"),
      sourceId: scalar("source_id"),
      authorityLevel: Number(scalar("authority_level")),
      medicineIds,
      registration: registration.replace(/\s+/gu, " ").trim(),
      fields: { Nom: name, ...fields },
      lineText: line,
      start,
      end: start + line.length,
      status: statusAt(start - bodyStart),
    });
  }
  return rows;
}

const only = process.argv[2] ?? null;
const allRows = listMarkdown(CORPUS_ROOT).flatMap(parseRows);
const byMedicineSource = new Map<string, Map<string, ProductRow[]>>();
for (const row of allRows) {
  if (!(SOURCES as readonly string[]).includes(row.sourceId)) continue;
  for (const medicineId of row.medicineIds) {
    if (only !== null && medicineId !== only) continue;
    const bySource = byMedicineSource.get(medicineId) ?? new Map<string, ProductRow[]>();
    const list = bySource.get(row.sourceId) ?? [];
    list.push(row);
    bySource.set(row.sourceId, list);
    byMedicineSource.set(medicineId, bySource);
  }
}

const COMPARED = ["Nom", "Forme", "Dosage", "Titulaire", "Type"] as const;
for (const [medicineId, bySource] of [...byMedicineSource.entries()].sort()) {
  const official = bySource.get("SANTE_MSP") ?? [];
  const catalogue = bySource.get("PHARMNET_CATALOG") ?? [];
  if (official.length === 0 || catalogue.length === 0) continue;
  const officialByRegistration = new Map(official.map((row) => [row.registration, row]));
  const catalogueByRegistration = new Map(catalogue.map((row) => [row.registration, row]));
  let conflicts = 0;
  for (const [registration, left] of officialByRegistration) {
    const right = catalogueByRegistration.get(registration);
    if (!right) continue;
    const differing = COMPARED.filter(
      (field) =>
        (left.fields[field] ?? "").trim().length > 0 &&
        (right.fields[field] ?? "").trim().length > 0 &&
        (left.fields[field] ?? "").trim().toLowerCase() !==
          (right.fields[field] ?? "").trim().toLowerCase(),
    );
    if (differing.length === 0 && left.status === right.status) continue;
    conflicts += 1;
    console.log(
      `\n${medicineId} ${registration} differs on ${[...differing, ...(left.status === right.status ? [] : ["Statut"])].join(", ")}`,
    );
    if (left.status !== right.status) {
      console.log(`  Statut: SANTE_MSP=${left.status}`);
      console.log(`  Statut: PHARMNET  =${right.status}`);
    }
    for (const field of differing) {
      console.log(`  ${field}: SANTE_MSP=${JSON.stringify(left.fields[field])}`);
      console.log(`  ${field}: PHARMNET  =${JSON.stringify(right.fields[field])}`);
    }
    console.log(`  A ${left.file}@${left.start}-${left.end}`);
    console.log(`  B ${right.file}@${right.start}-${right.end}`);
  }
  console.error(
    `${medicineId}: official ${official.length}, catalogue ${catalogue.length}, shared registration numbers with field conflicts ${conflicts}`,
  );
}
