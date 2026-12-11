import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  extractCitations,
  looksLikeRetrievalChunkId,
  stripCitationReferences,
  validateCitations,
} from "@repo/modules/retrieval";
import { numericClaimSet, unsupportedNumericClaims } from "@repo/modules/retrieval";
import { agentEvidenceFromOutputs } from "@repo/contracts";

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

/**
 * The 10-question citation audit, also published in `docs/citation-policy.md`.
 *
 * Each row is a real question from the committed 50-question set, an answer
 * claim written only from the passage it cites, and the verbatim quote that
 * proves the claim. The quote is checked against the committed
 * `v1-gold-chunks.json` snapshot, so a row cannot drift from the passage it
 * claims to quote. The answers are AI-assisted annotations composed for this
 * audit (no model was run: the checkout has no database); the check is
 * deterministic.
 */
interface CitationAuditRow {
  readonly id: number;
  readonly question: string;
  readonly answer: string;
  /** Chunk ids the answer cites. */
  readonly citedChunkIds: readonly string[];
  /** Chunk ids the turn retrieved; a superset of the cited ids. */
  readonly retrievedChunkIds: readonly string[];
  /** Verbatim quotes, one per cited passage, that prove the answer's numbers. */
  readonly quotes: readonly { readonly chunkId: string; readonly text: string }[];
  /** Numbers the quoted passages do not state. Empty means the row passes. */
  readonly unsupported: readonly string[];
}

const PHARMNET_AMOCLAN = "MED014__SRC_PHARMNET_CATALOG__NOMENCLATURE#nomenclature_registered-0#0";
const DAILYMED_AMOXI_DOSAGE = "MED014__SRC_DAILYMED__DOC003__label#dosage-1#0";
const DAILYMED_AMOXI_INDICATIONS = "MED014__SRC_DAILYMED__DOC003__label#indications-0#0";
const DAILYMED_IBUPROFEN_DOSAGE = "MED002__SRC_DAILYMED__DOC001__label#dosage-0#0";
const DAILYMED_CLARITHRO_DOSAGE = "MED019__SRC_DAILYMED__DOC001__label#dosage-0#0";
const BDPM_ENALAPRIL = "MED031__SRC_BDPM_FR__DOC001__rcp#indications-0#2";
const DAILYMED_DICLOFENAC = "MED003__SRC_DAILYMED__DOC002__label#interactions-1#1";
const ANPP_PARACETAMOL = "MED001__SRC_ANPP_RCP__DOC005__smpc#indications-0#0";
const BDPM_CLARITHRO = "MED019__SRC_BDPM_FR__DOC001__rcp#denomination-0#6";
const BDPM_IBUPROFEN = "MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0";
const ANPP_AMLODIPINE = "MED027__SRC_ANPP_RCP__DOC002__smpc#pharmacodynamics-0#0";

const AMOXI_DOSAGE_QUOTE =
  "250 mg/125 mg: White to off-white, oval shaped, film-coated tablets, debossed with 'A' on one side and '63' on the other side, contains 250 mg of amoxicillin USP (as amoxicillin trihydrate) and 125 mg of clavulanic acid as the potassium salt.";
const AMOXI_INDICATIONS_QUOTE =
  "Amoxicillin and Clavulanate Potassium Tablets: adults and pediatric patients weighing greater than or equal to 40 kg";

const AUDIT_ROWS: readonly CitationAuditRow[] = [
  {
    id: 1,
    question:
      "Q-MID-004 (fr): Quelles sont les deux substances actives d'AMOCLAN BID 875 mg/125 mg ?",
    answer: `AMOCLAN BID est enregistré en comprimé pelliculé au dosage de 875MG/125MG. [${PHARMNET_AMOCLAN}]`,
    citedChunkIds: [PHARMNET_AMOCLAN],
    retrievedChunkIds: [PHARMNET_AMOCLAN],
    quotes: [
      {
        chunkId: PHARMNET_AMOCLAN,
        text: "- **AMOCLAN BID** - DCI: AMOXICILLINE TRIHYDRAT2E/ACIDE CLAVULANIQUE POTASSIQUE · Forme: COMPRIME PELLICULE · Dosage: 875MG/125MG",
      },
    ],
    unsupported: [],
  },
  {
    id: 2,
    question:
      "Q-DNK-005 (fr): Quelle est la dose quotidienne totale maximale d'ibuprofène mentionnée dans l'étiquette DailyMed ?",
    answer: `La dose quotidienne totale d'ibuprofène ne doit pas dépasser 3200 mg. [${DAILYMED_IBUPROFEN_DOSAGE}]`,
    citedChunkIds: [DAILYMED_IBUPROFEN_DOSAGE],
    retrievedChunkIds: [DAILYMED_IBUPROFEN_DOSAGE],
    quotes: [
      { chunkId: DAILYMED_IBUPROFEN_DOSAGE, text: "Do not exceed 3200 mg total daily dose." },
    ],
    unsupported: [],
  },
  {
    id: 3,
    question:
      "Q-DNK-002 (fr): Quelle est la posologie adulte de clarithromycine dans la pharyngite et l'amygdalite non compliquées ?",
    answer: `Dans la pharyngite/amygdalite, la posologie adulte de clarithromycine est de 250 mg. [${DAILYMED_CLARITHRO_DOSAGE}]`,
    citedChunkIds: [DAILYMED_CLARITHRO_DOSAGE],
    retrievedChunkIds: [DAILYMED_CLARITHRO_DOSAGE],
    quotes: [{ chunkId: DAILYMED_CLARITHRO_DOSAGE, text: "Pharyngitis/Tonsillitis 250 mg" }],
    unsupported: [],
  },
  {
    id: 4,
    question:
      "Q-CAW-002 (fr): Quelles sont les principales contre-indications des inhibiteurs de l'enzyme de conversion (IEC) ?",
    answer: `Après l'association sacubitril/valsartan, l'énalapril ne doit pas débuter moins de 36 heures après la dernière dose. [${BDPM_ENALAPRIL}]`,
    citedChunkIds: [BDPM_ENALAPRIL],
    retrievedChunkIds: [BDPM_ENALAPRIL],
    quotes: [
      {
        chunkId: BDPM_ENALAPRIL,
        text: "ENALAPRIL ACCORD ne doit pas débuter moins de 36 heures après la dernière dose de l'association sacubitril/valsartan",
      },
    ],
    unsupported: [],
  },
  {
    id: 5,
    question:
      "Q-DRI-002 (fr): Quel effet décrit l'étiquette du diclofénac lorsqu'un AINS est associé à un IEC ou à un antagoniste des récepteurs de l'angiotensine II ?",
    answer: `Chez les patients âgés ou déplétés en volume, l'association d'un AINS avec un IEC ou un ARA II peut entraîner une détérioration de la fonction rénale, y compris une insuffisance rénale aiguë possible. [${DAILYMED_DICLOFENAC}]`,
    citedChunkIds: [DAILYMED_DICLOFENAC],
    retrievedChunkIds: [DAILYMED_DICLOFENAC],
    quotes: [
      {
        chunkId: DAILYMED_DICLOFENAC,
        text: "In patients who are elderly, volume-depleted (including those on diuretic therapy), or have renal impairment, coadministration of an NSAID with ACE inhibitors or ARBs may result in deterioration of renal function, including possible acute renal failure.",
      },
    ],
    unsupported: [],
  },
  {
    id: 6,
    question:
      "Q-DNK-001 (fr): Quelle est la dose maximale journalière recommandée de paracétamol chez l'adulte en bonne santé, en l'absence de facteurs de risque hépatique ?",
    answer: `La dose quotidienne maximale est de 4 000 mg (4 comprimés), avec un intervalle minimum de 4 heures entre les prises. [${ANPP_PARACETAMOL}]`,
    citedChunkIds: [ANPP_PARACETAMOL],
    retrievedChunkIds: [ANPP_PARACETAMOL],
    quotes: [
      {
        chunkId: ANPP_PARACETAMOL,
        text: "L'intervalle minimum entre les prises est de 4 heures et la dose quotidienne maximale est de 4 000 mg (4 comprimés).",
      },
    ],
    unsupported: [],
  },
  {
    id: 7,
    question:
      "Q-DRI-003 (fr): Pourquoi l'association de la clarithromycine avec la simvastatine est-elle contre-indiquée ?",
    answer: `L'association de clarithromycine avec la lovastatine ou la simvastatine est contre-indiquée, car elle augmente le risque de myopathie, y compris de rhabdomyolyse. [${BDPM_CLARITHRO}]`,
    citedChunkIds: [BDPM_CLARITHRO],
    retrievedChunkIds: [BDPM_CLARITHRO],
    quotes: [
      {
        chunkId: BDPM_CLARITHRO,
        text: "de clarithromycine et de lovastatine ou de simvastatine est contre-indiquée (voir rubrique 4.3). Leur métabolisme étant inhibé par la clarithromycine, ces produits sont susceptibles de voir leurs concentrations plasmatiques fortement augmentées, augmentant ainsi le risque de myopathie, y compris de rhabdomyolyse.",
      },
    ],
    unsupported: [],
  },
  {
    id: 8,
    question: "Q-CAW-001 (fr): Quelles sont les contre-indications absolues de l'ibuprofène ?",
    answer: `L'ibuprofène est contre-indiqué en cas d'insuffisance rénale sévère (voir rubrique 4.4) ; la prise de comprimé ou de gélule est aussi contre-indiquée chez l'enfant de moins de 6 ans. [${BDPM_IBUPROFEN}]`,
    citedChunkIds: [BDPM_IBUPROFEN],
    retrievedChunkIds: [BDPM_IBUPROFEN],
    quotes: [
      { chunkId: BDPM_IBUPROFEN, text: "- insuffisance rénale sévère (voir rubrique 4.4) ;" },
      {
        chunkId: BDPM_IBUPROFEN,
        text: "La prise de comprimé ou de gélule est contre-indiquée chez l'enfant de moins de 6 ans car elle peut entraîner une fausse route.",
      },
    ],
    unsupported: [],
  },
  {
    id: 9,
    question:
      "Q-GMK-001 (fr): À quelle classe thérapeutique appartient l'amlodipine et quelle est son indication principale ?",
    answer: `L'amlodipine est un inhibiteur calcique sélectif à prédominance vasculaire (code ATC C08 CA01). [${ANPP_AMLODIPINE}]`,
    citedChunkIds: [ANPP_AMLODIPINE],
    retrievedChunkIds: [ANPP_AMLODIPINE],
    quotes: [
      {
        chunkId: ANPP_AMLODIPINE,
        text: "Classe pharmacothérapeutique : inhibiteur calcique sélectif à principalement effet vasculaire, code ATC : C08 CA01.",
      },
    ],
    unsupported: [],
  },
  {
    id: 10,
    question:
      "Q-MID-006 (en): Which active substances does the amoxicillin-clavulanate combination contain, and what is it indicated for?",
    // Fixed row: the first version cited only the dosage passage but also
    // stated 40 kg, which only the indications passage carries. The union
    // check accepted it; the cited-passage check rejected it; citing both
    // passages is the fix.
    answer: `Amoxicillin/clavulanate tablets contain 250 mg of amoxicillin and 125 mg of clavulanic acid, and are indicated for adults weighing at least 40 kg. [${DAILYMED_AMOXI_DOSAGE}] [${DAILYMED_AMOXI_INDICATIONS}]`,
    citedChunkIds: [DAILYMED_AMOXI_DOSAGE, DAILYMED_AMOXI_INDICATIONS],
    retrievedChunkIds: [DAILYMED_AMOXI_DOSAGE, DAILYMED_AMOXI_INDICATIONS],
    quotes: [
      { chunkId: DAILYMED_AMOXI_DOSAGE, text: AMOXI_DOSAGE_QUOTE },
      { chunkId: DAILYMED_AMOXI_INDICATIONS, text: AMOXI_INDICATIONS_QUOTE },
    ],
    unsupported: [],
  },
];

const FAILED_AUDIT_ANSWER = `Amoxicillin/clavulanate tablets contain 250 mg of amoxicillin and 125 mg of clavulanic acid, and are indicated for adults weighing at least 40 kg. [${DAILYMED_AMOXI_DOSAGE}]`;

function auditUnsupported(answer: string, evidence: readonly string[]): string[] {
  return unsupportedNumericClaims(stripCitationReferences(answer), numericClaimSet(evidence));
}

describe("agent evidence numeric projection", () => {
  const CITED = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
  const UNCITED = "MED002__SRC_ANPP_RCP__DOC002__smpc#posologie-0#0";

  function searchOutput(): Record<string, unknown> {
    return {
      ok: true,
      chunks: [
        {
          chunkId: CITED,
          content: "Chez l'enfant, la dose est de 270 mg.",
          sourceName: "ANPP SmPC",
          authorityLevel: 1,
        },
        {
          chunkId: UNCITED,
          content: "Chez l'adulte, la dose est de 500 mg.",
          sourceName: "ANPP SmPC",
          authorityLevel: 1,
        },
      ],
    };
  }

  it("flags a number stated only by a passage the answer did not cite", () => {
    const evidence = agentEvidenceFromOutputs(
      [searchOutput()],
      `Chez l'enfant, la dose est de 500 mg. [${CITED}]`,
      null,
    );

    expect(evidence?.unsupportedNumbers).toEqual(["500"]);
  });

  it("accepts the same number when the answer cites that passage", () => {
    const evidence = agentEvidenceFromOutputs(
      [searchOutput()],
      `Chez l'adulte, la dose est de 500 mg. [${UNCITED}]`,
      null,
    );

    expect(evidence?.unsupportedNumbers).toEqual([]);
  });
});

describe("10-question citation audit", () => {
  for (const row of AUDIT_ROWS) {
    it(`row ${row.id} passes: every number is in a passage the answer cites`, () => {
      const validation = validateCitations(row.answer, row.retrievedChunkIds);
      expect(validation.unknown).toEqual([]);
      expect([...validation.citedChunkIds].sort()).toEqual([...row.citedChunkIds].sort());
      expect(
        auditUnsupported(
          row.answer,
          row.quotes.map((quote) => quote.text),
        ),
      ).toEqual([...row.unsupported]);
    });
  }

  it("keeps every audit quote verbatim in the committed chunk artifact", () => {
    const artifactPath = resolve(
      import.meta.dir,
      "../../../packages/benchmark/data/v2/v1-gold-chunks.json",
    );
    const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as {
      chunks: { chunk_id: string; content: string }[];
    };
    const contentById = new Map(artifact.chunks.map((chunk) => [chunk.chunk_id, chunk.content]));
    for (const row of AUDIT_ROWS) {
      for (const quote of row.quotes) {
        const content = contentById.get(quote.chunkId);
        expect(content, `row ${row.id}: ${quote.chunkId} is in the artifact`).toBeDefined();
        expect(
          content?.includes(quote.text),
          `row ${row.id}: quote is verbatim in ${quote.chunkId}`,
        ).toBe(true);
      }
    }
  });

  it("rejects the mixed-passage answer the union check accepted", () => {
    // 40 kg is stated by the indications passage, which this answer does not cite.
    expect(auditUnsupported(FAILED_AUDIT_ANSWER, [AMOXI_DOSAGE_QUOTE])).toEqual(["40"]);
    // The union of every retrieved passage accepts it: that is the defect.
    expect(
      auditUnsupported(FAILED_AUDIT_ANSWER, [AMOXI_DOSAGE_QUOTE, AMOXI_INDICATIONS_QUOTE]),
    ).toEqual([]);
    // Row 10 cites both passages, so the same claim passes.
    const fixed = AUDIT_ROWS.find((row) => row.id === 10)!;
    expect(
      auditUnsupported(
        fixed.answer,
        fixed.quotes.map((quote) => quote.text),
      ),
    ).toEqual([]);
  });
});
