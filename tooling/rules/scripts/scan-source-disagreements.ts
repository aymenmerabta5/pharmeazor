/**
 * Read-only corpus scanner for source disagreements (WP2 helper).
 *
 *   bun tooling/rules/scripts/scan-source-disagreements.ts
 *   bun tooling/rules/scripts/scan-source-disagreements.ts --sections dosage,contraindications
 *   bun tooling/rules/scripts/scan-source-disagreements.ts --find MED001 dosage "4 g"
 *
 * Mode 1 (default) aggregates the numeric claims each source makes per
 * medicine/section and prints the units where two sources of different
 * authority state different values. It is a discovery aid, not an annotation:
 * every hit still has to be read and confirmed in the source files.
 *
 * Mode 2 (`--find`) prints every literal match of a pattern in the named
 * medicine's documents, with the whole-file character offsets and the
 * enclosing sentence, so a confirmed disagreement can be quoted verbatim.
 *
 * Offsets are JavaScript string indices (UTF-16 code units) into the file read
 * as UTF-8; `file.slice(start, end)` reproduces the quote exactly.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CORPUS_ROOT = "tooling/cleaning-lab/output/documents";

const NUMBER_UNIT =
  /(\d+(?:[.,]\d+)?)\s*(mg|g|µg|mcg|ml|cl|l|%|heures?|jours?|semaines?|mois|fois|ans?|années?)/gi;

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  heure: "h",
  heures: "h",
  jour: "j",
  jours: "j",
  semaine: "sem",
  semaines: "sem",
  an: "an",
  ans: "an",
  année: "an",
  années: "an",
  mcg: "µg",
};

interface Section {
  readonly code: string;
  readonly start: number;
  readonly end: number;
}

interface Document {
  readonly file: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly medicineIds: readonly string[];
  readonly bodyStart: number;
  readonly text: string;
  readonly sections: readonly Section[];
  readonly formCategory: string;
  readonly strengths: readonly string[];
}

function normalizeStrength(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/gu, "")
    .replace(/,/gu, ".");
}

/** Coarse route/form bucket used to keep a comparison like-for-like. */
function formCategory(title: string, strengthForm: string, body: string): string {
  const text = `${title} ${strengthForm}`.toLowerCase();
  if (/nomenclature|register/u.test(text)) return "register";
  const classify = (value: string): string => {
    if (/suppositoire|ovule/u.test(value)) return "rectal";
    if (
      /gel|crème|creme|pommade|émulsion|emulsion|cream|ointment|application locale/u.test(value)
    ) {
      return "topical";
    }
    if (/collyre|ophtalm/u.test(value)) return "ophthalmic";
    if (/inject|perfusion|ampoule|flacon|intraveineu|solution pour/u.test(value))
      return "injection";
    if (/suspension|sirop|solution buvable|oral solution|gouttes buvables/u.test(value)) {
      return "oral_liquid";
    }
    if (
      /comprimé|comprime|gélule|gelule|tablet|capsule|pelliculé|pellicule|sécable|secable/u.test(
        value,
      )
    ) {
      return "oral_solid";
    }
    return "other";
  };
  const fromTitle = classify(text);
  if (fromTitle !== "other") return fromTitle;
  // ANPP titles often carry only the INN; fall back to the opening body text.
  return classify(body.slice(0, 6000).toLowerCase());
}

function listMarkdown(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listMarkdown(path));
    else if (entry.name.endsWith(".md")) files.push(path);
  }
  return files;
}

function frontMatterEnd(lines: readonly string[]): number {
  let dashes = 0;
  let consumed = 0;
  for (const line of lines) {
    consumed += line.length + 1;
    if (line.trim() === "---") {
      dashes += 1;
      if (dashes === 2) return consumed;
    }
  }
  return 0;
}

function parseDocument(file: string): Document | null {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  const bodyStart = frontMatterEnd(lines);
  if (bodyStart === 0) return null;
  const front = text.slice(0, bodyStart);

  const scalar = (key: string): string => {
    const match = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "mu"));
    return match?.[1]?.trim().replace(/^['"]|['"]$/gu, "") ?? "";
  };

  const medicineIds: string[] = [];
  const idsBlock = front.match(/^medicine_ids:\n((?:- .*\n?)*)/mu)?.[1] ?? "";
  for (const line of idsBlock.split("\n")) {
    const id = line.replace(/^- /u, "").trim();
    if (id) medicineIds.push(id);
  }

  const strengths: string[] = [];
  const strengthsBlock = front.match(/^strengths:\n((?:- .*\n?)*)/mu)?.[1] ?? "";
  for (const line of strengthsBlock.split("\n")) {
    const value = line.replace(/^- /u, "").trim();
    if (value) strengths.push(normalizeStrength(value));
  }

  const sections: Section[] = [];
  const sectionLines = front.split("\n");
  let current: { code?: string; start?: number; end?: number } = {};
  for (const line of sectionLines) {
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

  return {
    file: file.replace(/\\/gu, "/"),
    sourceId: scalar("source_id"),
    authorityLevel: Number(scalar("authority_level")),
    medicineIds,
    bodyStart,
    text,
    sections,
    formCategory: formCategory(scalar("title"), scalar("strength_form"), text.slice(bodyStart)),
    strengths,
  };
}

function canonicalNumber(value: string, unit: string): string {
  const numeric = Number(value.replace(",", "."));
  const text = Number.isFinite(numeric) ? String(numeric) : value.replace(",", ".");
  const lower = unit.toLowerCase();
  return `${text} ${UNIT_ALIASES[lower] ?? lower}`;
}

/** Whole-file offset of a body-relative section offset. */
function fileOffset(document: Document, bodyOffset: number): number {
  return document.bodyStart + bodyOffset;
}

function sentenceAround(text: string, index: number): string {
  const left = Math.max(
    0,
    ...[".", "!", "?", "\n"].map((stop) => text.lastIndexOf(stop, index - 1) + 1),
  );
  const stops = [".", "!", "?", "\n"]
    .map((stop) => text.indexOf(stop, index))
    .filter((position) => position >= 0);
  const right = stops.length > 0 ? Math.min(...stops) + 1 : text.length;
  return text
    .slice(left, Math.min(right, left + 400))
    .replace(/\s+/gu, " ")
    .trim();
}

function discover(sectionFilter: ReadonlySet<string> | null): void {
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null);

  const groups = new Map<string, Document[]>();
  for (const document of documents) {
    for (const medicineId of new Set(document.medicineIds)) {
      const key = `${medicineId}\u0000${document.sections.map((section) => section.code).join(",")}`;
      const list = groups.get(key) ?? [];
      list.push(document);
      groups.set(key, list);
    }
  }

  // Aggregate per medicine+section: source -> canonical tokens.
  const aggregate = new Map<string, Map<string, Set<string>>>();
  for (const document of documents) {
    const seen = new Set<string>();
    for (const section of document.sections) {
      if (sectionFilter && !sectionFilter.has(section.code)) continue;
      const slice = document.text.slice(
        fileOffset(document, section.start),
        fileOffset(document, section.end),
      );
      for (const medicineId of document.medicineIds) {
        for (const match of slice.matchAll(NUMBER_UNIT)) {
          const value = match[1];
          const unit = match[2];
          if (!value || !unit) continue;
          const token = canonicalNumber(value, unit);
          const key = `${medicineId}\u0000${section.code}`;
          const bySource = aggregate.get(key) ?? new Map<string, Set<string>>();
          const tokens = bySource.get(document.sourceId) ?? new Set<string>();
          tokens.add(token);
          bySource.set(document.sourceId, tokens);
          aggregate.set(key, bySource);
          seen.add(key);
        }
      }
    }
  }

  let printed = 0;
  for (const [key, bySource] of [...aggregate.entries()].sort()) {
    const [medicineId, sectionCode] = key.split("\u0000");
    const units = new Map<string, Map<string, string[]>>();
    for (const [sourceId, tokens] of bySource) {
      for (const token of tokens) {
        const [value, unit] = token.split(" ");
        const byUnit = units.get(unit ?? "") ?? new Map<string, string[]>();
        const sources = byUnit.get(value ?? "") ?? [];
        sources.push(sourceId);
        byUnit.set(value ?? "", sources);
        units.set(unit ?? "", byUnit);
      }
    }
    for (const [unit, values] of units) {
      if (values.size < 2) continue;
      const summary = [...values.entries()]
        .map(([value, sources]) => `${value}=${[...new Set(sources)].sort().join("/")}`)
        .join(" ");
      console.log(`${medicineId}\t${sectionCode}\t${unit}\t${summary}`);
      printed += 1;
    }
  }
  console.error(`documents ${documents.length}, diverging unit groups printed ${printed}`);
}

function find(medicineId: string, sectionCode: string | null, pattern: string): void {
  const regex = new RegExp(pattern, "giu");
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null)
    .filter((document) => medicineId === "*" || document.medicineIds.includes(medicineId));

  for (const document of documents) {
    const ranges = sectionCode
      ? document.sections
          .filter((section) => section.code === sectionCode)
          .map(
            (section) =>
              [fileOffset(document, section.start), fileOffset(document, section.end)] as const,
          )
      : [[0, document.text.length] as const];
    for (const [start, end] of ranges) {
      const slice = document.text.slice(start, end);
      for (const match of slice.matchAll(regex)) {
        const index = match.index ?? 0;
        const absolute = start + index;
        console.log(
          [
            document.file,
            document.sourceId,
            `authority=${document.authorityLevel}`,
            `start=${absolute}`,
            `end=${absolute + match[0].length}`,
            `quote=${JSON.stringify(match[0])}`,
            `sentence=${JSON.stringify(sentenceAround(document.text, absolute))}`,
          ].join("\t"),
        );
      }
    }
  }
}

function dump(medicineId: string, sectionCode: string, sourceFilter: string | null): void {
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null)
    .filter((document) => document.medicineIds.includes(medicineId))
    .filter((document) => sourceFilter === null || document.sourceId === sourceFilter);
  for (const document of documents) {
    for (const section of document.sections.filter((entry) => entry.code === sectionCode)) {
      const start = fileOffset(document, section.start);
      const end = fileOffset(document, section.end);
      console.log(
        `\n===== ${document.file} [${document.sourceId} authority=${document.authorityLevel} form=${document.formCategory}] ${start}-${end}`,
      );
      console.log(document.text.slice(start, end).trim());
    }
  }
}

function inventory(): void {
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null);
  const byMedicine = new Map<string, Map<string, number>>();
  for (const document of documents) {
    for (const medicineId of document.medicineIds) {
      const key = `${document.sourceId}:${document.formCategory}`;
      const bySource = byMedicine.get(medicineId) ?? new Map<string, number>();
      bySource.set(key, (bySource.get(key) ?? 0) + 1);
      byMedicine.set(medicineId, bySource);
    }
  }
  for (const [medicineId, bySource] of [...byMedicine.entries()].sort()) {
    console.log(
      `${medicineId}\t${[...bySource.entries()].map(([source, count]) => `${source}:${count}`).join(" ")}`,
    );
  }
}

function maxClaims(sectionCodes: ReadonlySet<string>): void {
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null);
  const seen = new Set<string>();
  for (const document of documents) {
    for (const section of document.sections) {
      if (!sectionCodes.has(section.code)) continue;
      const start = fileOffset(document, section.start);
      const end = fileOffset(document, section.end);
      const slice = document.text.slice(start, end);
      const sentencePattern =
        /[^.\n]*(?:maxim|maximum|ne pas dépasser|ne doivent pas dépasser|au plus)[^.\n]*/giu;
      for (const match of slice.matchAll(sentencePattern)) {
        if (!/\d/u.test(match[0])) continue;
        const sentence = match[0].replace(/\s+/gu, " ").trim();
        const key = `${document.medicineIds.join(",")}\u0000${section.code}\u0000${document.sourceId}\u0000${sentence}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const absolute = start + (match.index ?? 0);
        console.log(
          [
            document.medicineIds.join(","),
            section.code,
            document.sourceId,
            `authority=${document.authorityLevel}`,
            document.file,
            `start=${absolute}`,
            `sentence=${JSON.stringify(sentence)}`,
          ].join("\t"),
        );
      }
    }
  }
}

const STOPWORDS = new Set(
  "les des une dans pour par avec que qui est sont doit doivent peut peuvent chez aux sur sous entre plus moins cette ces son sa ses leur leurs au du et ou en il elle ils elles ce cet on ne pas non d l s n y a à été être avoir".split(
    " ",
  ),
);

function contentWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/u.test(word));
  return new Set(words);
}

function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function numberTokens(text: string): Map<string, Set<string>> {
  const byUnit = new Map<string, Set<string>>();
  for (const match of text.matchAll(NUMBER_UNIT)) {
    const value = match[1];
    const unit = match[2];
    if (!value || !unit) continue;
    const [canonicalValue, canonicalUnit] = canonicalNumber(value, unit).split(" ");
    const values = byUnit.get(canonicalUnit ?? "") ?? new Set<string>();
    values.add(canonicalValue ?? "");
    byUnit.set(canonicalUnit ?? "", values);
  }
  return byUnit;
}

function differingNumbers(
  left: string,
  right: string,
): { unit: string; left: string[]; right: string[] }[] {
  const leftUnits = numberTokens(left);
  const rightUnits = numberTokens(right);
  const result: { unit: string; left: string[]; right: string[] }[] = [];
  for (const [unit, leftValues] of leftUnits) {
    const rightValues = rightUnits.get(unit);
    if (!rightValues) continue;
    const same =
      leftValues.size === rightValues.size &&
      [...leftValues].every((value) => rightValues.has(value));
    if (same) continue;
    result.push({
      unit,
      left: [...leftValues].sort(),
      right: [...rightValues].sort(),
    });
  }
  return result;
}

interface Sentence {
  readonly file: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly offset: number;
  readonly text: string;
}

function sentencesOf(document: Document, sectionCode: string): Sentence[] {
  const sentences: Sentence[] = [];
  for (const section of document.sections) {
    if (section.code !== sectionCode) continue;
    const start = fileOffset(document, section.start);
    const end = fileOffset(document, section.end);
    const slice = document.text.slice(start, end);
    const pattern = /[^.!?\n]{25,}?(?:[.!?](?=\s|$)|\n|$)/gu;
    for (const match of slice.matchAll(pattern)) {
      const text = match[0].replace(/\s+/gu, " ").trim();
      if (text.length < 25) continue;
      sentences.push({
        file: document.file,
        sourceId: document.sourceId,
        authorityLevel: document.authorityLevel,
        offset: start + (match.index ?? 0) + (match[0].length - match[0].trimStart().length),
        text,
      });
    }
  }
  return sentences;
}

function maskNumbers(text: string): string {
  return text.replace(
    /(\d+(?:[.,]\d+)?)\s*(mg|g|µg|mcg|ml|cl|l|%|heures?|jours?|semaines?|mois|fois|ans?|années?)/giu,
    "<n>",
  );
}

function pairs(
  sectionFilter: ReadonlySet<string>,
  minimumSimilarity: number,
  masked = false,
  sameForm = false,
  sameStrength = false,
): void {
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null);
  const byMedicineSection = new Map<string, Document[]>();
  for (const document of documents) {
    for (const medicineId of new Set(document.medicineIds)) {
      for (const code of new Set(document.sections.map((section) => section.code))) {
        if (!sectionFilter.has(code)) continue;
        const key = `${medicineId}\u0000${code}`;
        const list = byMedicineSection.get(key) ?? [];
        list.push(document);
        byMedicineSection.set(key, list);
      }
    }
  }

  for (const [key, group] of [...byMedicineSection.entries()].sort()) {
    const [medicineId, sectionCode] = key.split("\u0000");
    const candidates: {
      score: number;
      left: Sentence;
      right: Sentence;
      diff: ReturnType<typeof differingNumbers>;
    }[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i]!;
        const right = group[j]!;
        if (left.authorityLevel === right.authorityLevel) continue;
        if (left.sourceId === right.sourceId) continue;
        if (
          sameForm &&
          (left.formCategory !== right.formCategory ||
            left.formCategory === "register" ||
            left.formCategory === "other")
        ) {
          continue;
        }
        if (
          sameStrength &&
          !left.strengths.some((strength) => right.strengths.includes(strength))
        ) {
          continue;
        }
        for (const leftSentence of sentencesOf(left, sectionCode!)) {
          for (const rightSentence of sentencesOf(right, sectionCode!)) {
            const diff = differingNumbers(leftSentence.text, rightSentence.text);
            if (diff.length === 0) continue;
            const leftText = masked ? maskNumbers(leftSentence.text) : leftSentence.text;
            const rightText = masked ? maskNumbers(rightSentence.text) : rightSentence.text;
            const score = jaccard(contentWords(leftText), contentWords(rightText));
            if (score < minimumSimilarity) continue;
            const dedupe = `${leftSentence.text}\u0000${rightSentence.text}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            candidates.push({ score, left: leftSentence, right: rightSentence, diff });
          }
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const kept: typeof candidates = [];
    for (const candidate of candidates) {
      if (kept.length >= 4) break;
      kept.push(candidate);
    }
    for (const candidate of kept) {
      console.log(
        `\n${medicineId}\t${sectionCode}\tsimilarity=${candidate.score.toFixed(2)}\tdiffering=${candidate.diff
          .map((entry) => `${entry.unit}:${entry.left.join("/")}<>${entry.right.join("/")}`)
          .join(",")}`,
      );
      console.log(
        `  A ${candidate.left.sourceId}(${candidate.left.authorityLevel}) ${candidate.left.file}@${candidate.left.offset}: ${candidate.left.text.slice(0, 260)}`,
      );
      console.log(
        `  B ${candidate.right.sourceId}(${candidate.right.authorityLevel}) ${candidate.right.file}@${candidate.right.offset}: ${candidate.right.text.slice(0, 260)}`,
      );
    }
  }
}

function normalizeItem(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/^[\s\-•·*>]+/u, "")
    .replace(/\d+(?:[.,]\d+)?/gu, "#")
    .replace(/[^a-z0-9#]+/gu, " ")
    .trim();
}

function listDiff(sectionFilter: ReadonlySet<string>, sameForm: boolean): void {
  const documents = listMarkdown(CORPUS_ROOT)
    .map(parseDocument)
    .filter((document): document is Document => document !== null);
  const byMedicineSection = new Map<string, Document[]>();
  for (const document of documents) {
    for (const medicineId of new Set(document.medicineIds)) {
      for (const code of new Set(document.sections.map((section) => section.code))) {
        if (!sectionFilter.has(code)) continue;
        const key = `${medicineId}\u0000${code}`;
        const list = byMedicineSection.get(key) ?? [];
        list.push(document);
        byMedicineSection.set(key, list);
      }
    }
  }

  for (const [key, group] of [...byMedicineSection.entries()].sort()) {
    const [medicineId, sectionCode] = key.split("\u0000");
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i]!;
        const right = group[j]!;
        if (left.authorityLevel === right.authorityLevel) continue;
        if (left.sourceId === right.sourceId) continue;
        if (sameForm && left.formCategory !== right.formCategory) continue;
        const items = (document: Document): Map<string, string> => {
          const map = new Map<string, string>();
          for (const section of document.sections) {
            if (section.code !== sectionCode) continue;
            const slice = document.text.slice(
              fileOffset(document, section.start),
              fileOffset(document, section.end),
            );
            for (const line of slice.split("\n")) {
              const trimmed = line.trim();
              if (trimmed.length < 25 || !/^(?:[-•·*>]|\d+[.)])/u.test(trimmed)) continue;
              const normalized = normalizeItem(trimmed);
              if (normalized.length < 20) continue;
              if (!map.has(normalized)) map.set(normalized, trimmed);
            }
          }
          return map;
        };
        const leftItems = items(left);
        const rightItems = items(right);
        const onlyLeft = [...leftItems].filter(([normalized]) => !rightItems.has(normalized));
        const onlyRight = [...rightItems].filter(([normalized]) => !leftItems.has(normalized));
        if (onlyLeft.length === 0 && onlyRight.length === 0) continue;
        if (onlyLeft.length > 2 || onlyRight.length > 2) continue;
        console.log(
          `\n${medicineId}\t${sectionCode}\t${left.sourceId}(${left.authorityLevel},${left.formCategory}) vs ${right.sourceId}(${right.authorityLevel},${right.formCategory})`,
        );
        for (const [, original] of onlyLeft) console.log(`  A-only: ${original.slice(0, 220)}`);
        for (const [, original] of onlyRight) console.log(`  B-only: ${original.slice(0, 220)}`);
        console.log(`  A ${left.file}`);
        console.log(`  B ${right.file}`);
      }
    }
  }
}

const argv = process.argv.slice(2);
const sectionsIndex = argv.indexOf("--sections");
const findIndex = argv.indexOf("--find");
const dumpIndex = argv.indexOf("--dump");
const maxIndex = argv.indexOf("--max-claims");
const pairsIndex = argv.indexOf("--pairs");
const listDiffIndex = argv.indexOf("--list-diff");
if (maxIndex >= 0) {
  const codes = argv[maxIndex + 1]
    ? new Set(argv[maxIndex + 1]!.split(","))
    : new Set(["dosage", "contraindications", "interactions"]);
  maxClaims(codes);
} else if (listDiffIndex >= 0) {
  const codes = argv[listDiffIndex + 1]
    ? new Set(argv[listDiffIndex + 1]!.split(","))
    : new Set(["contraindications", "pregnancy", "interactions"]);
  listDiff(codes, argv[listDiffIndex + 2] === "same-form");
} else if (pairsIndex >= 0) {
  const codes = argv[pairsIndex + 1]
    ? new Set(argv[pairsIndex + 1]!.split(","))
    : new Set(["dosage", "contraindications", "interactions", "indications"]);
  pairs(
    codes,
    Number(argv[pairsIndex + 2] ?? 0.55),
    argv[pairsIndex + 3] === "masked",
    argv[pairsIndex + 4] === "same-form",
    argv[pairsIndex + 5] === "same-strength",
  );
} else if (argv.includes("--inventory")) {
  inventory();
} else if (dumpIndex >= 0) {
  const medicineId = argv[dumpIndex + 1];
  const sectionCode = argv[dumpIndex + 2];
  if (!medicineId || !sectionCode) {
    console.error("usage: --dump <medicineId> <sectionCode> [sourceId]");
    process.exitCode = 1;
  } else {
    dump(medicineId, sectionCode, argv[dumpIndex + 3] ?? null);
  }
} else if (findIndex >= 0) {
  const rest = argv.slice(findIndex + 1);
  const medicineId = rest[0];
  if (!medicineId || rest.length < 2) {
    console.error('usage: --find <medicineId> [sectionCode] "<pattern>"');
    process.exitCode = 1;
  } else if (rest.length === 2) {
    find(medicineId, null, rest[1]!);
  } else if (rest[1] === "-") {
    find(medicineId, null, rest[2]!);
  } else {
    find(medicineId, rest[1]!, rest[2]!);
  }
} else {
  const filter =
    sectionsIndex >= 0 && argv[sectionsIndex + 1]
      ? new Set(argv[sectionsIndex + 1]!.split(","))
      : null;
  discover(filter);
}
