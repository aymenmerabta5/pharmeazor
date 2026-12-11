import { describe, expect, it } from "bun:test";

import { buildInteractions, pageList } from "../src/workers/retrieval/import-interactions";

/**
 * The parser records the source PDF page(s) of every Thesaurus pair, but the
 * import path used to drop them. These tests pin the mapping from the parsed
 * JSONL record to the database row without a database: `pageList` validates
 * the pages and `buildInteractions` carries them onto `source_pages`.
 */

const PARSED_PAIR = {
  pair_key: "PARACETAMOL|WARFARINE",
  a: { label: "PARACETAMOL", norm: "PARACETAMOL", kind: "substance" },
  b: { label: "WARFARINE", norm: "WARFARINE", kind: "substance" },
  levels: [{ severity: "precaution_emploi", detail: "" }],
  severity: "precaution_emploi",
  severity_rank: 3,
  severity_labels: ["Précaution d'emploi"],
  risk_text: "Risque hémorragique majoré: surveillance de l'INR.",
  pages: [31, 29, 29],
  source_id: "ANSM_THESAURUS",
  source_url: "https://ansm.sante.fr/thesaurus-septembre-2023.pdf",
  edition: "2023-09",
};

const BY_INN = new Map([
  ["PARACETAMOL", "MED001"],
  ["WARFARINE", "MED002"],
]);

describe("Thesaurus page mapping", () => {
  it("keeps the parsed page numbers on the interaction row", () => {
    const [record] = buildInteractions([PARSED_PAIR], BY_INN);

    expect(record?.source_pages).toEqual([29, 31]);
    expect(record?.medicine_ids).toEqual(["MED001", "MED002"]);
  });

  it("accepts only positive integers, deduplicated and sorted", () => {
    expect(pageList([12, 12, 3, 0, -1, 1.5, "12", null])).toEqual([3, 12]);
  });

  it("defaults to an empty list when the artifact has no pages", () => {
    const [record] = buildInteractions([{ ...PARSED_PAIR, pages: undefined }], BY_INN);

    expect(record?.source_pages).toEqual([]);
  });
});
