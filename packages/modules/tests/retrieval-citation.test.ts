import { describe, expect, it } from "bun:test";
import {
  extractCitations,
  looksLikeRetrievalChunkId,
  stripCitationReferences,
  validateCitations,
} from "@repo/modules/retrieval";
import { numericClaimSet, unsupportedNumericClaims } from "@repo/modules/retrieval";

const ANPP_CHUNK = "MED001__SRC_ANPP_RCP__DOC001__smpc#indications-0#0";
const SANTE_CHUNK = "MED001__SRC_SANTE_MSP__NOMENCLATURE#nomenclature_registered-1#0";
const CANDIDATES = [ANPP_CHUNK, SANTE_CHUNK];

describe("citation membership validation", () => {
  it("accepts an answer that cites only retrieved chunk ids", () => {
    const answer = `Le paracétamol est indiqué dans la douleur. [${ANPP_CHUNK}] ANPP SmPC · published 2021-11-29 · extracted 2026-11-21.`;
    const result = validateCitations(answer, CANDIDATES);

    expect(result.valid).toBe(true);
    expect(result.citedChunkIds).toEqual([ANPP_CHUNK]);
    expect(result.unknown).toEqual([]);
  });

  it("rejects a cited chunk id that the tool never returned", () => {
    const invented = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";
    const answer = `La dose est de 500 mg. [${ANPP_CHUNK}] [${invented}]`;
    const result = validateCitations(answer, CANDIDATES);

    expect(result.valid).toBe(false);
    expect(result.unknown).toEqual([invented]);
    expect(result.citedChunkIds).toEqual([ANPP_CHUNK]);
  });

  it("flags a corpus-shaped citation even when no candidates were retrieved", () => {
    const answer = `La dose est de 500 mg. [${ANPP_CHUNK}]`;
    const result = validateCitations(answer, []);

    expect(result.valid).toBe(false);
    expect(result.unknown).toEqual([ANPP_CHUNK]);
    expect(result.candidateCount).toBe(0);
  });

  it("ignores evidence labels, numbers, language tags, and Markdown links", () => {
    const answer =
      "Sources: [E1] [E2] [1] [FR] [the notice](https://example.test/notice). " +
      `La notice confirme la douleur. [${SANTE_CHUNK}]`;
    const result = validateCitations(answer, CANDIDATES);

    expect(result.valid).toBe(true);
    expect(result.citations.map((citation) => citation.chunkId)).toEqual([SANTE_CHUNK]);
  });

  it("counts a repeated citation once", () => {
    const answer = `[${ANPP_CHUNK}] still [${ANPP_CHUNK}]`;
    const result = validateCitations(answer, CANDIDATES);

    expect(result.valid).toBe(true);
    expect(result.citations).toHaveLength(1);
    expect(result.citedChunkIds).toEqual([ANPP_CHUNK]);
  });

  it("accepts an exact candidate id even when its shape changes", () => {
    const futureChunk = "future-chunk-format:abc123";
    const answer = `Evidence [${futureChunk}]`;
    const result = validateCitations(answer, [futureChunk]);

    expect(result.valid).toBe(true);
    expect(result.citedChunkIds).toEqual([futureChunk]);
  });

  it("treats an answer with no citations as valid", () => {
    const result = validateCitations("Le corpus ne contient pas cette information.", CANDIDATES);

    expect(result.valid).toBe(true);
    expect(result.citations).toEqual([]);
    expect(result.candidateCount).toBe(2);
  });

  it("reports each unknown id once, in appearance order", () => {
    const first = "MED002__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
    const second = "MED003__SRC_BDPM_FR__DOC001__rcp#indications-0#0";
    const answer = `[${first}] [${second}] [${first}]`;
    const result = validateCitations(answer, CANDIDATES);

    expect(result.unknown).toEqual([first, second]);
  });

  it("extracts only citation-shaped tokens", () => {
    const answer = `[${ANPP_CHUNK}] and [plain text] and [E1]`;
    const citations = extractCitations(answer, CANDIDATES);

    expect(citations).toEqual([{ chunkId: ANPP_CHUNK, index: 0 }]);
  });

  it("recognizes the corpus chunk-id shape", () => {
    expect(looksLikeRetrievalChunkId(ANPP_CHUNK)).toBe(true);
    expect(looksLikeRetrievalChunkId("E1")).toBe(false);
    expect(looksLikeRetrievalChunkId("MED001__SRC_ANPP_RCP__DOC001__smpc")).toBe(false);
  });
});

describe("citation reference stripping", () => {
  it("removes a bracketed chunk id and keeps the citation stamp", () => {
    const answer = `La dose est de 500 mg. [${ANPP_CHUNK}] ANPP SmPC · published 2021-11-29 · extracted 2026-11-21.`;
    const stripped = stripCitationReferences(answer);

    expect(stripped).not.toContain("MED001");
    expect(stripped).not.toContain("DOC001");
    expect(stripped).toContain("500 mg");
    expect(stripped).toContain("2021-11-29");
  });

  it("removes a bare chunk id and a URL", () => {
    const stripped = stripCitationReferences(
      `${ANPP_CHUNK} https://example.test/doc/2024/11 paracétamol`,
    );

    expect(stripped).not.toContain("MED001");
    expect(stripped).not.toContain("2024");
    expect(stripped).toContain("paracétamol");
  });

  it("keeps a markdown link label that is not a chunk id", () => {
    const stripped = stripCitationReferences("[guide 2024](https://example.test)");
    expect(stripped).toContain("guide 2024");
    expect(stripped).not.toContain("https://");
  });

  it("does not let id digits trigger the numeric check", () => {
    const answer = `Donner 500 mg. [${ANPP_CHUNK}] ANPP SmPC · published 2021-11-29 · extracted 2026-11-21.`;
    const allowed = numericClaimSet([
      "La dose est de 500 mg.",
      "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21",
    ]);

    expect(unsupportedNumericClaims(stripCitationReferences(answer), allowed)).toEqual([]);
  });
});
