import { defineTool } from "eve/tools";
import { z } from "zod";

import { resolveMedicineName } from "@repo/modules/retrieval";

import { lookupProductRegister } from "../lib/registry-client.ts";
import { searchMedicalCorpus } from "../lib/retrieval-client.ts";
import {
  registerLookupName,
  registryEntryId,
  registryNameEntries,
} from "./find_equivalent_products.ts";

/**
 * Bounded patient-context support (brief level 3).
 *
 * It retrieves the medicine's contraindication, warning, pregnancy and posology
 * passages, then returns only the sentences that mention the profile fields the
 * caller supplied, each with its chunkId and citation stamp. It is deliberately
 * not a clinical decision: matching a passage to a profile field says the
 * source mentions that population, not that the patient falls inside it. The
 * answer always carries the list of what the tool cannot conclude.
 */

export const PATIENT_CONTEXT_SECTIONS = [
  "contraindications",
  "warnings",
  "dosage",
  "pregnancy",
] as const;

export const PATIENT_PROFILE_FACETS = ["age", "weight", "pregnancy", "renal", "hepatic"] as const;
export type PatientProfileFacet = (typeof PATIENT_PROFILE_FACETS)[number];

export interface PatientProfile {
  readonly age?: number;
  /** Kilograms. */
  readonly weight?: number;
  readonly pregnancy?: boolean;
  readonly renal?: "none" | "mild" | "moderate" | "severe" | "dialysis" | "unknown";
  readonly hepatic?: "none" | "mild" | "moderate" | "severe" | "unknown";
}

/** A boundary that treats accented letters as word characters, unlike `\b`. */
function wordPattern(source: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, "iu");
}

const FACET_PATTERNS: Readonly<Record<PatientProfileFacet, RegExp>> = {
  age: wordPattern(
    "enfants?|nourrissons?|nouveau-n[ée]s?|adolescents?|p[ée]diatri\\w*|" +
      "personnes? [âa]g[ée]es?|sujets? [âa]g[ée]s?|elderly|children?|infants?|pediatric|geriatric|" +
      "\\d{1,3}\\s*(?:ans?|years?(?:\\s*old)?|mois|months?)",
  ),
  weight: wordPattern("poids|weight|kg|kilos?|kilogrammes?"),
  pregnancy: wordPattern(
    "grossesse|enceintes?|allaitement|breast-?feeding|lactation|fertilite|fertility|contraception",
  ),
  renal: wordPattern(
    "reins?|r[ée]naux?|r[ée]nales?|renal|kidney|clairance|cr[ée]atinine|creatinine|" +
      "dialyse|dialysis|dfg|gfr|h[ée]modialyse|hemodialysis",
  ),
  hepatic: wordPattern(
    "foie|h[ée]patiques?|hepatic|liver|cirrhose|cirrhosis|child-pugh|transaminases|" +
      "bilirubine|bilirubin",
  ),
};

export function activeProfileFacets(profile: PatientProfile): PatientProfileFacet[] {
  return PATIENT_PROFILE_FACETS.filter((facet) => profile[facet] !== undefined);
}

/**
 * Facets a sentence mentions, limited to the fields the profile supplied. A
 * pregnancy passage is relevant only when the profile says the patient is
 * pregnant; the other fields are matched whenever they are present, and their
 * exact value is left to the reader.
 */
export function matchedProfileFacets(text: string, profile: PatientProfile): PatientProfileFacet[] {
  return activeProfileFacets(profile).filter((facet) => {
    if (facet === "pregnancy" && profile.pregnancy !== true) return false;
    return FACET_PATTERNS[facet].test(text);
  });
}

interface Sentence {
  readonly text: string;
  readonly index: number;
}

function sentencesOf(content: string): Sentence[] {
  const sentences: Sentence[] = [];
  for (const match of content.matchAll(/[^.!?\n]+[.!?]?/gu)) {
    const raw = match[0];
    const text = raw.trim();
    if (text.length < 3) continue;
    sentences.push({ text, index: match.index + raw.indexOf(text) });
  }
  return sentences;
}

const MAX_EXCERPT_CHARS = 600;

function boundedExcerpt(
  text: string,
  matchIndex: number,
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= MAX_EXCERPT_CHARS) return { text, truncated: false };
  const start = Math.max(
    0,
    Math.min(Math.max(0, matchIndex - 200), text.length - MAX_EXCERPT_CHARS),
  );
  const end = Math.min(text.length, start + MAX_EXCERPT_CHARS);
  return {
    text: `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`,
    truncated: true,
  };
}

export interface PatientProfileExcerpt {
  readonly chunkId: string;
  readonly citationStamp: string;
  readonly sectionCodes: readonly string[];
  readonly sectionHeading: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly publicationDate: string | null;
  /** Verbatim source sentence, windowed and marked when it was longer than the cap. */
  readonly excerpt: string;
  readonly excerptTruncated: boolean;
  readonly matchedFacets: readonly PatientProfileFacet[];
}

export interface PatientProfileSelection {
  readonly excerpts: readonly PatientProfileExcerpt[];
  readonly matchedFacets: readonly PatientProfileFacet[];
  readonly missingFacets: readonly PatientProfileFacet[];
  readonly consideredChunks: number;
}

export const MAX_PROFILE_EXCERPTS = 12;

export function selectProfileExcerpts(
  chunks: readonly {
    readonly chunkId: string;
    readonly citationStamp: string;
    readonly sectionCodes: readonly string[];
    readonly sectionHeading: string;
    readonly sourceName: string;
    readonly authorityLevel: number;
    readonly authority: { readonly label: string };
    readonly publicationDate: string | null;
    readonly content: string;
  }[],
  profile: PatientProfile,
  options: { readonly maxExcerpts?: number } = {},
): PatientProfileSelection {
  const maxExcerpts = options.maxExcerpts ?? MAX_PROFILE_EXCERPTS;
  const excerpts: PatientProfileExcerpt[] = [];
  const seen = new Set<string>();

  outer: for (const chunk of chunks) {
    for (const sentence of sentencesOf(chunk.content)) {
      const facets = matchedProfileFacets(sentence.text, profile);
      if (facets.length === 0) continue;

      const matchIndex = Math.min(
        ...facets.map((facet) => FACET_PATTERNS[facet].exec(sentence.text)?.index ?? 0),
      );
      const bounded = boundedExcerpt(sentence.text, matchIndex);
      const key = `${chunk.chunkId}\u0000${bounded.text}`;
      if (seen.has(key)) continue;
      seen.add(key);

      excerpts.push({
        chunkId: chunk.chunkId,
        citationStamp: chunk.citationStamp,
        sectionCodes: chunk.sectionCodes,
        sectionHeading: chunk.sectionHeading,
        sourceName: chunk.sourceName,
        authorityLevel: chunk.authorityLevel,
        authorityLabel: chunk.authority.label,
        publicationDate: chunk.publicationDate,
        excerpt: bounded.text,
        excerptTruncated: bounded.truncated,
        matchedFacets: facets,
      });
      if (excerpts.length >= maxExcerpts) break outer;
    }
  }

  const active = activeProfileFacets(profile);
  const matched = new Set(excerpts.flatMap((excerpt) => excerpt.matchedFacets));
  return {
    excerpts,
    matchedFacets: active.filter((facet) => matched.has(facet)),
    missingFacets: active.filter((facet) => !matched.has(facet)),
    consideredChunks: chunks.length,
  };
}

/**
 * What the tool cannot conclude. It is returned on every call, not only on an
 * empty result, because a matching excerpt is still not an individual
 * assessment.
 */
export function patientContextLimits(
  medicine: string,
  missingFacets: readonly PatientProfileFacet[],
): string[] {
  return [
    `This tool retrieves source passages only. It cannot say whether ${medicine} is safe, effective or appropriate for this patient.`,
    "It cannot diagnose a condition, confirm that a listed contraindication applies, or rule one out.",
    "It cannot choose, adjust or validate a dose; dose arithmetic belongs to calculate_dose with values quoted from a passage.",
    "A missing excerpt is not the absence of a risk: the corpus may not cover this medicine, this population or this section.",
    "It does not assess drug interactions, allergies or comorbidities that the profile did not supply.",
    "It does not compute renal or hepatic staging (creatinine clearance, Child-Pugh) and does not extrapolate age or weight thresholds to the patient.",
    "It does not verify the profile: age, weight, pregnancy, renal and hepatic states are what the caller stated.",
    ...(missingFacets.length > 0
      ? [
          `No retrieved passage mentioned ${missingFacets.join(", ")}; that is not evidence that no precaution applies.`,
        ]
      : []),
  ];
}

export function patientPrecautionsQuery(medicine: string, profile: PatientProfile): string {
  const context: string[] = [];
  if (profile.age !== undefined) context.push("âge enfant personne âgée");
  if (profile.weight !== undefined) context.push("poids kg");
  if (profile.pregnancy === true) context.push("grossesse allaitement");
  if (profile.renal !== undefined) context.push("insuffisance rénale");
  if (profile.hepatic !== undefined) context.push("insuffisance hépatique");
  return [medicine, "contre-indications précautions posologie", ...context]
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();
}

const REGISTRY_PAGE_LIMIT = 25;
/** The retrieval request accepts at most 20 medicine ids. */
const MAX_MEDICINE_IDS = 20;
const MEDICINE_ID = /^MED\d{3}$/u;

export interface MedicineIdResolution {
  readonly medicineIds: readonly string[];
  readonly verdict: "resolved" | "ambiguous" | "not_found";
  readonly truncated: boolean;
}

/**
 * Resolve the named medicine to register medicine ids so retrieval can be
 * constrained to it. The register lookup uses the bare name for the same
 * reason as `find_equivalent_products`: the route applies the whole query as
 * one substring. An unresolved medicine returns no ids; the caller must then
 * say the retrieval was not constrained instead of implying it was.
 */
export async function resolveMedicineIds(
  principalId: string,
  medicine: string,
): Promise<MedicineIdResolution> {
  const lookup = await lookupProductRegister(principalId, {
    query: registerLookupName(medicine),
    kind: "auto",
    limit: REGISTRY_PAGE_LIMIT,
    includeWithdrawn: true,
  });
  const productsById = new Map(
    lookup.products.map((product) => [registryEntryId(product), product]),
  );
  const resolution = resolveMedicineName(medicine, registryNameEntries(lookup.products), {
    kinds: ["product"],
    limit: MAX_MEDICINE_IDS,
  });

  const ids = new Set<string>();
  for (const candidate of resolution.candidates) {
    for (const id of productsById.get(candidate.id)?.medicineIds ?? []) {
      if (MEDICINE_ID.test(id)) ids.add(id);
    }
  }
  const sorted = [...ids].sort();
  return {
    medicineIds: sorted.slice(0, MAX_MEDICINE_IDS),
    verdict: resolution.verdict,
    truncated: lookup.truncated || resolution.truncated || sorted.length > MAX_MEDICINE_IDS,
  };
}

const profileSchema = z
  .object({
    age: z.number().int().min(0).max(130).optional().describe("Age in years."),
    weight: z.number().positive().max(400).optional().describe("Weight in kilograms."),
    pregnancy: z.boolean().optional().describe("True when pregnant or breastfeeding."),
    renal: z
      .enum(["none", "mild", "moderate", "severe", "dialysis", "unknown"])
      .optional()
      .describe("Renal function as stated by the user; never inferred."),
    hepatic: z
      .enum(["none", "mild", "moderate", "severe", "unknown"])
      .optional()
      .describe("Hepatic function as stated by the user; never inferred."),
  })
  .refine((profile) => activeProfileFacets(profile).length > 0, {
    message: "Give at least one profile field: age, weight, pregnancy, renal or hepatic.",
  });

export default defineTool({
  description:
    "Retrieve a medicine's contraindication, warning, pregnancy and posology passages that mention the supplied " +
    "patient profile fields (age, weight, pregnancy, renal or hepatic impairment), each excerpt with its chunkId " +
    "and citation stamp. Use it when the user gives a medicine plus a patient context and asks what the sources " +
    "say about precautions. It is bounded: it matches passages that mention a profile field and does not decide " +
    "whether the patient falls inside the passage's population. It never prescribes, never diagnoses, never " +
    "chooses or adjusts a dose, and never says a medicine is safe. Repeat its cannot-conclude list in the answer. " +
    "A field with no excerpt is unanswered, not cleared; a missing excerpt is not the absence of a risk. " +
    "If the corpus returns nothing, say so and do not answer from memory.",
  inputSchema: z.object({
    medicine: z
      .string()
      .min(2)
      .max(128)
      .describe("Medicine brand, substance or registration number the question is about."),
    profile: profileSchema.describe(
      "Patient context as stated by the user. At least one field is required; nothing is inferred.",
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe("Passages to retrieve before excerpt selection. Defaults to 8."),
  }),
  async execute(input, ctx) {
    const principal =
      ctx.session.auth.current?.principalId ?? ctx.session.auth.initiator?.principalId;
    if (!principal) {
      throw new Error(
        "Patient-context retrieval requires an authenticated caller; this session has no principal.",
      );
    }

    const query = patientPrecautionsQuery(input.medicine, input.profile);
    // The register filter is an improvement, not a prerequisite: if the
    // register route fails, retrieval continues unconstrained and the answer
    // discloses that instead of losing the corpus result.
    let medicineIds: MedicineIdResolution;
    let registerLookupUnavailable = false;
    try {
      medicineIds = await resolveMedicineIds(principal, input.medicine);
    } catch {
      registerLookupUnavailable = true;
      medicineIds = { medicineIds: [], verdict: "not_found", truncated: false };
    }
    const result = await searchMedicalCorpus(principal, {
      query,
      sectionCodes: [...PATIENT_CONTEXT_SECTIONS],
      limit: input.limit ?? 8,
      ...(medicineIds.medicineIds.length > 0 ? { medicineIds: [...medicineIds.medicineIds] } : {}),
    });
    const selection = selectProfileExcerpts(result.chunks, input.profile);

    return {
      medicine: input.medicine,
      profile: input.profile,
      query,
      sectionsSearched: PATIENT_CONTEXT_SECTIONS,
      medicineIds: medicineIds.medicineIds,
      medicineIdResolution: {
        verdict: medicineIds.verdict,
        truncated: medicineIds.truncated,
        applied: medicineIds.medicineIds.length > 0,
        unavailable: registerLookupUnavailable,
      },
      excerpts: selection.excerpts,
      matchedFacets: selection.matchedFacets,
      missingFacets: selection.missingFacets,
      cannotConclude: patientContextLimits(input.medicine, selection.missingFacets),
      disclaimer:
        "Document retrieval only, not medical advice. A pharmacist must review any patient-specific decision.",
      diagnostics: {
        returnedChunks: result.chunks.length,
        rerank: result.diagnostics.rerank,
        elapsedMs: result.diagnostics.elapsedMs,
        // A clipped or review-flagged passage may be incomplete; never hide it.
        contentTruncatedChunkIds: result.chunks
          .filter((chunk) => chunk.contentTruncated)
          .map((chunk) => chunk.chunkId),
        reviewRequiredChunkIds: result.chunks
          .filter((chunk) => chunk.reviewRequired)
          .map((chunk) => chunk.chunkId),
      },
      guidance:
        "Quote each excerpt verbatim with [chunkId] and its citationStamp exactly as returned, and say which " +
        "profile fields it matched. Never turn an excerpt into a prescription, a diagnosis, or a statement " +
        "that the medicine is safe for the patient. A field with no excerpt is unanswered, not cleared. " +
        "Age and weight thresholds are quoted, never extrapolated. If `medicineIdResolution.applied` is " +
        "false, the retrieval was not constrained to the named medicine (or the register lookup was " +
        "unavailable, `unavailable: true`): say so and never present a passage as certainly belonging " +
        "to it. Put the pharmacist-review limit and the cannot-conclude list in (d).",
    };
  },
});
