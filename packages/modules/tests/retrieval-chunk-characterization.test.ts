import { describe, expect, it } from "bun:test";
import { chunkMarkdownDocument, type ChunkSourceDocument } from "@repo/modules/retrieval";

/**
 * These tests characterize the `chunk-identity-v3` production chunker: one
 * canonical section per chunk, parts bounded by the token budget, table headers
 * repeated, and positional ids that still renumber when an earlier section is
 * inserted. They assert the contract retrieval now depends on; changing an
 * expectation requires a new identity version and a new baseline.
 */
const DOCUMENT: ChunkSourceDocument = {
  artifactId: "ART_CHARACTERIZATION",
  documentId: "DOC_CHARACTERIZATION",
  title: "Characterization document",
  sourceId: "ANPP_RCP",
  sourceName: "ANPP",
  authorityLevel: 1,
  jurisdiction: "DZ",
  documentType: "rcp",
  language: "fr",
  medicineIds: ["MED999"],
  medicineNames: ["Characterization medicine"],
  inn: "characterization",
  brandName: null,
  strengthForm: null,
  sourceUrls: ["https://example.test/characterization"],
};

const PACKED_MARKDOWN = [
  "## Denomination",
  "Paracetamol 500 mg.",
  "## Indications",
  "Douleur legere.",
  "## Posologie",
  "500 mg par prise.",
  "## Contre-indications",
  "Insuffisance hepatique severe.",
].join("\n\n");

function numberedSentences(count: number): string {
  return Array.from(
    { length: count },
    (_, index) =>
      `Phrase ${String(index + 1).padStart(2, "0")} explique une regle clinique distincte et facile a reconnaitre dans le texte.`,
  ).join(" ");
}

describe("chunker v3: overlap", () => {
  it("repeats the tail of the previous part at a word boundary", () => {
    const chunks = chunkMarkdownDocument(DOCUMENT, numberedSentences(14), {
      targetTokens: 100,
      maxTokens: 150,
      overlapTokens: 25,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.content).toContain("Phrase 01");
    const firstPart = chunks[0]!.content;
    const tail = firstPart.split(/\s+/).slice(-3).join(" ");
    expect(chunks[1]?.content).toContain(tail);
    expect(chunks[1]?.content.startsWith("Phrase 01")).toBe(false);
  });
});

describe("chunker v3: sections", () => {
  it("emits one chunk per section and labels it with that section", () => {
    const chunks = chunkMarkdownDocument(DOCUMENT, PACKED_MARKDOWN);

    expect(chunks).toHaveLength(4);
    expect(chunks.map((chunk) => chunk.sectionCode)).toEqual([
      "denomination",
      "indications",
      "dosage",
      "contraindications",
    ]);
    for (const chunk of chunks) {
      expect(chunk.sectionCodes).toEqual([chunk.sectionCode]);
      expect(chunk.sectionMixed).toBe(false);
    }
    expect(chunks.map((chunk) => chunk.sectionHeading)).toEqual([
      "Denomination",
      "Indications",
      "Posologie",
      "Contre-indications",
    ]);
    expect(chunks[2]?.sectionPath).toBe("Posologie");
    expect(chunks[2]?.content).toContain("500 mg par prise.");
  });
});

describe("chunker v3: tables and lists", () => {
  it("repeats the Markdown table header on every part and loses no row", () => {
    const header = "| Substance | Dose | Population | Voie |";
    const separator = "| --- | --- | --- | --- |";
    const rows = Array.from(
      { length: 8 },
      (_, index) =>
        `| substance-${index + 1}-long-name | ${100 + index} mg | adulte insuffisance renale | orale |`,
    );
    const table = [header, separator, ...rows].join("\n");
    const chunks = chunkMarkdownDocument(DOCUMENT, `## Posologie\n\n${table}`, {
      targetTokens: 120,
      maxTokens: 160,
      overlapTokens: 20,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.content.includes(header))).toBe(true);
    const emitted = chunks
      .flatMap((chunk) => chunk.content.split("\n"))
      .filter((line) => line.startsWith("| substance-"));
    expect(emitted).toEqual(rows);
  });

  it("keeps a long list item readable but does not repeat its bullet", () => {
    const item = `- ${Array.from(
      { length: 8 },
      (_, index) =>
        `Clause ${index + 1} de securite clinique avec des mots supplementaires pour depasser la fenetre.`,
    ).join(" ")}`;
    const chunks = chunkMarkdownDocument(DOCUMENT, item, {
      targetTokens: 100,
      maxTokens: 150,
      overlapTokens: 0,
    });

    expect(item.length).toBeGreaterThan(400);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.content.startsWith("- Clause 1")).toBe(true);
    expect(chunks[1]?.content.startsWith("Clause ")).toBe(true);
    expect(chunks[1]?.content.startsWith("- ")).toBe(false);
  });
});

describe("chunker v3: identity", () => {
  it("renumbers later positional ids when an earlier section is inserted", () => {
    const before = chunkMarkdownDocument(
      DOCUMENT,
      ["## Posologie", "Premiere posologie.", "## Posologie", "Deuxieme posologie."].join("\n\n"),
    );
    const after = chunkMarkdownDocument(
      DOCUMENT,
      [
        "## Posologie",
        "Nouvelle posologie.",
        "## Posologie",
        "Premiere posologie.",
        "## Posologie",
        "Deuxieme posologie.",
      ].join("\n\n"),
    );

    expect(before.map((chunk) => chunk.chunkId)).toEqual([
      "ART_CHARACTERIZATION#dosage-0#0",
      "ART_CHARACTERIZATION#dosage-1#0",
    ]);
    expect(after.map((chunk) => chunk.chunkId)).toEqual([
      "ART_CHARACTERIZATION#dosage-0#0",
      "ART_CHARACTERIZATION#dosage-1#0",
      "ART_CHARACTERIZATION#dosage-2#0",
    ]);
    const premierBefore = before.find((chunk) => chunk.content.includes("Premiere posologie."));
    const premierAfter = after.find((chunk) => chunk.content.includes("Premiere posologie."));
    expect(premierAfter?.chunkId).toBe("ART_CHARACTERIZATION#dosage-1#0");
    expect(premierAfter?.chunkUid).toBe(premierBefore?.chunkUid);
  });
});
