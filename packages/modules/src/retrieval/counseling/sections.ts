import type { CounselingSectionCode, CounselingSheet, CounselingTemplateId } from "./types";

/**
 * Fixed template catalog.
 *
 * A template may only add label words that attribute the quoted span to its
 * document. It must never add a clinical qualifier ("maximum", "contre-
 * indiqué", "sûr"): the check proves the slot, not the label.
 */
export const COUNSELING_TEMPLATES = {
  attributed_quote: {
    prefix: "Le document indique : « ",
    suffix: " »",
  },
} as const satisfies Record<
  CounselingTemplateId,
  { readonly prefix: string; readonly suffix: string }
>;

export interface CounselingSectionDefinition {
  readonly code: CounselingSectionCode;
  readonly heading: string;
  /** Retrieval section codes that feed this sheet section. */
  readonly sourceSections: readonly string[];
}

/**
 * The sections a sheet can show, in display order, and the retrieval section
 * each one reads. A chunk whose section is not listed here contributes
 * nothing: the sheet never guesses a section from the text.
 */
export const COUNSELING_SECTION_DEFINITIONS: readonly CounselingSectionDefinition[] = [
  { code: "indications", heading: "Indications", sourceSections: ["indications"] },
  { code: "posologie", heading: "Posologie", sourceSections: ["dosage"] },
  {
    code: "contre_indications",
    heading: "Contre-indications",
    sourceSections: ["contraindications"],
  },
  { code: "precautions", heading: "Précautions", sourceSections: ["warnings"] },
  { code: "grossesse", heading: "Grossesse et allaitement", sourceSections: ["pregnancy"] },
  {
    code: "interactions",
    heading: "Interactions avec d'autres médicaments",
    sourceSections: ["interactions"],
  },
  {
    code: "effets_indesirables",
    heading: "Effets indésirables",
    sourceSections: ["adverse_effects"],
  },
  { code: "surdosage", heading: "Surdosage", sourceSections: ["overdose"] },
  { code: "conservation", heading: "Conservation", sourceSections: ["storage"] },
  { code: "notice_patient", heading: "Notice patient", sourceSections: ["patient_information"] },
] as const;

/** Every retrieval section the sheet can read, deduplicated. */
export const COUNSELING_SOURCE_SECTIONS: readonly string[] = [
  ...new Set(COUNSELING_SECTION_DEFINITIONS.flatMap((definition) => definition.sourceSections)),
];

/**
 * Retrieval section codes for the requested sheet sections.
 *
 * No selection means the whole sheet, so the default is every source section.
 */
export function counselingSourceSections(sections?: readonly CounselingSectionCode[]): string[] {
  const selected = sections && sections.length > 0 ? new Set(sections) : null;
  return [
    ...new Set(
      COUNSELING_SECTION_DEFINITIONS.filter(
        (definition) => selected === null || selected.has(definition.code),
      ).flatMap((definition) => definition.sourceSections),
    ),
  ];
}

export const COUNSELING_ABSTENTION_NOTE =
  "Le corpus ne contient pas de passage permettant de rédiger cette fiche. Aucune information n'a été ajoutée.";

/**
 * Meta notes that travel with every sheet.
 *
 * They state what the sheet is and who decides; they are not content
 * sentences and carry no clinical claim of their own.
 */
export function counselingSheetNotes(status: CounselingSheet["status"]): string[] {
  return [
    "Cette fiche ne prescrit pas et ne diagnostique pas : le pharmacien décide.",
    "Chaque phrase de contenu est un extrait verbatim d'un passage cité, ou un libellé fixe dont la seule partie variable est un extrait verbatim.",
    ...(status === "abstained" ? [COUNSELING_ABSTENTION_NOTE] : []),
  ];
}
