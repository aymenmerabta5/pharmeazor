import { defineTool } from "eve/tools";
import { z } from "zod";

import {
  COUNSELING_SECTIONS,
  COUNSELING_TRANSLATION_NOTE,
  buildCounselingSheet,
  checkCounselingSheet,
  counselingSourceSections,
  type CounselingPassage,
  type CounselingSectionCode,
} from "@repo/modules/retrieval/counseling";

import { searchMedicalCorpus, type RetrievalClientChunk } from "../lib/retrieval-client.ts";

/**
 * Patient counseling sheet ("fiche conseil au comptoir").
 *
 * The tool retrieves the patient-relevant sections, then builds an extractive
 * French sheet: every content sentence is a verbatim span of a cited passage
 * or a fixed template with a verbatim slot. The deterministic check proves the
 * span mapping and the numeric support before the sheet is returned. It is not
 * an entailment judge, and it never prescribes or diagnoses.
 */

const DEFAULT_LIMIT = 10;

function toPassage(chunk: RetrievalClientChunk): CounselingPassage {
  return {
    chunkId: chunk.chunkId,
    content: chunk.content,
    citationStamp: chunk.citationStamp,
    sourceName: chunk.sourceName,
    sectionCodes: chunk.sectionCodes,
    authorityLevel: chunk.authorityLevel,
    authorityLabel: chunk.authority.label,
    publicationDate: chunk.publicationDate,
  };
}

function counselingQuery(medicine: string): string {
  return `${medicine} conseils patient posologie précautions contre-indications`
    .replace(/\s+/gu, " ")
    .trim();
}

const sectionSchema = z.enum(COUNSELING_SECTIONS);

export default defineTool({
  description:
    "Build an extractive patient counseling sheet (fiche conseil au comptoir) in French from cited corpus " +
    "passages: indications, posology, contraindications, precautions, pregnancy, interactions, adverse " +
    "effects, overdose, storage and patient-leaflet advice. Every content sentence is a verbatim span of a " +
    "cited passage or a fixed template whose slot is a verbatim span, and a deterministic nothing-added " +
    "check proves each sentence maps into its cited chunk and every number appears verbatim in that span. " +
    "Use it when the user asks for a patient advice sheet, counter counseling, or a plain-language summary " +
    "to hand to the patient. It never prescribes, never diagnoses, never says a medicine is safe, and never " +
    "chooses or adjusts a dose. It abstains when the corpus has no usable passage instead of inventing one. " +
    "The corpus has no Arabic chunks: Arabic or Darija output is a translation whose meaning is NOT " +
    "verified, and the tool says so.",
  inputSchema: z.object({
    medicine: z
      .string()
      .min(2)
      .max(128)
      .describe("Medicine brand, substance or registration number the sheet is about."),
    sections: z
      .array(sectionSchema)
      .max(COUNSELING_SECTIONS.length)
      .optional()
      .describe("Sheet sections to include. Defaults to the whole sheet."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe("Passages to retrieve before extraction. Defaults to 10."),
    language: z
      .enum(["fr", "ar"])
      .optional()
      .describe(
        "Requested output language. The sheet itself is always French; `ar` marks that any Arabic or Darija rendering is an unverified translation.",
      ),
  }),
  async execute(input, ctx) {
    const principal =
      ctx.session.auth.current?.principalId ?? ctx.session.auth.initiator?.principalId;
    if (!principal) {
      throw new Error(
        "Counseling-sheet retrieval requires an authenticated caller; this session has no principal.",
      );
    }

    const language = input.language ?? "fr";
    const sections = input.sections as readonly CounselingSectionCode[] | undefined;
    const sectionCodes = counselingSourceSections(sections);
    const query = counselingQuery(input.medicine);
    const result = await searchMedicalCorpus(principal, {
      query,
      sectionCodes,
      limit: input.limit ?? DEFAULT_LIMIT,
    });

    const passages = result.chunks.map(toPassage);
    const sheet = buildCounselingSheet(passages, { medicine: input.medicine });
    const check = checkCounselingSheet({ sheet, passages });

    return {
      medicine: input.medicine,
      language,
      query,
      sectionsSearched: sectionCodes,
      sheet,
      check,
      translation:
        language === "ar"
          ? {
              requested: "ar" as const,
              toolOutputLanguage: "fr" as const,
              entailmentVerified: false as const,
              note: COUNSELING_TRANSLATION_NOTE,
            }
          : null,
      guidance:
        "Present the sheet as a patient counseling sheet, never as a prescription. Copy each sentence " +
        "as returned, with its [chunkId] and citationStamp: do not add, merge, summarize or reorder " +
        "them into new clinical claims. `check.verdict` is the nothing-added check: `pass` means every " +
        "sentence mapped into its cited passage, had its declared shape and had every number verbatim in " +
        "that span; `fail` means do not present the sheet, report the failure; `abstained` means there is " +
        "no content to check, so present the abstention and never a sheet; `unverified_translation` means " +
        "the mapping and numbers were checked but the meaning of the translation was not. If " +
        "`sheet.status` is `abstained`, say the corpus has no usable passage and do not fill the gap " +
        "from memory. Never say the medicine is safe, never diagnose, and never choose or adjust a " +
        "dose. Repeat the pharmacist-review notice." +
        (language === "ar"
          ? " The tool returned French: translate it yourself if the patient needs Arabic or Darija, " +
            "keep every [chunkId] and every number exactly as returned, and state that the translation " +
            "is not verified."
          : ""),
      disclaimer:
        "Document retrieval and extraction only, not medical advice. A pharmacist must review any patient-specific decision.",
      diagnostics: {
        returnedChunks: result.chunks.length,
        rerank: result.diagnostics.rerank,
        elapsedMs: result.diagnostics.elapsedMs,
        contentTruncatedChunkIds: result.chunks
          .filter((chunk) => chunk.contentTruncated)
          .map((chunk) => chunk.chunkId),
        reviewRequiredChunkIds: result.chunks
          .filter((chunk) => chunk.reviewRequired)
          .map((chunk) => chunk.chunkId),
      },
    };
  },
});
