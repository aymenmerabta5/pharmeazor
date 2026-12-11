/**
 * Section-intent ordering.
 *
 * A query that explicitly names a clinical section ("contre-indications",
 * "posologie", "grossesse", "effets indésirables") is asking for clinical
 * prose. A nomenclature register lists products, forms and registration
 * status; it cannot answer that question even when it repeats the brand name,
 * and on the live index it often ranks first for exactly that reason.
 *
 * When the intent is explicit, register rows are moved behind the clinical
 * passages. Both groups keep their incoming order and nothing is dropped. This
 * is deliberately not an authority rule: it never looks at who published a
 * passage, only at what kind of section it is, so it does not replace the
 * retrieval scores with source precedence.
 *
 * Register-scope questions are exempt. A query that names a register
 * (Pharm'Net, nomenclature, catalogue, "registre") is asking about the
 * register itself, and demoting it would answer the wrong question.
 */

export interface SectionIntent {
  readonly code: string;
  readonly phrase: string;
}

interface SectionIntentRule {
  readonly code: string;
  readonly pattern: RegExp;
}

/** Fold diacritics and lower-case, the same way the lexical analyzer does. */
function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
}

/**
 * Ordered most-specific first: "contre-indications" must be read as
 * contraindications, never as indications, and "effets indésirables" before
 * any generic term.
 */
const SECTION_INTENT_RULES: readonly SectionIntentRule[] = [
  {
    code: "contraindications",
    pattern: /contre[- ]?indications?|contraindications?|موانع الاستعمال|مضاد الاستطباب/,
  },
  { code: "interactions", pattern: /interaction|التفاعلات الدوائية|التداخلات الدوائية/ },
  { code: "overdose", pattern: /surdosage|overdos|الجرعة الزائدة|التسمم الدوائي/ },
  {
    code: "pregnancy",
    pattern: /grossesse|allaitement|fertilite|pregnan|nursing|الحمل|الرضاعة|الخصوبة/,
  },
  {
    code: "adverse_effects",
    pattern:
      /effets? (indesirables?|secondaires?)|adverse (reaction|effect)|الآثار الجانبية|الأعراض الجانبية/,
  },
  {
    code: "warnings",
    pattern: /mises? en garde|avertissement|precaution|warning|تحذيرات|احتياطات|المحاذير/,
  },
  {
    code: "dosage",
    pattern: /posolog|dosage|dosing|dose (maximale|initiale|quotidienne)|الجرعة/,
  },
  { code: "indications", pattern: /indications?|دواعي الاستعمال|الاستطباب/ },
];

/** A query that names a register is asking about the register, not a section. */
const REGISTER_SCOPE = /\bpharm.?net|nomenclature|catalogue|registre|register|سجل/;

export function detectSectionIntent(query: string): SectionIntent | null {
  const folded = fold(query);
  if (REGISTER_SCOPE.test(folded)) return null;
  for (const rule of SECTION_INTENT_RULES) {
    const match = rule.pattern.exec(folded);
    if (match) return { code: rule.code, phrase: match[0] };
  }
  return null;
}

/** Nomenclature register sections carry product lists, not clinical prose. */
export function isRegisterSection(code: string): boolean {
  return code.startsWith("nomenclature_");
}

export function isRegisterSections(codes: readonly string[]): boolean {
  // A packed chunk that also covers a clinical section is not a register row.
  return codes.length > 0 && codes.every(isRegisterSection);
}

export interface SectionIntentChunk {
  readonly sectionCodes: readonly string[];
  readonly documentType?: string | null;
}

/**
 * A register row is a nomenclature document, or a chunk whose every section is
 * a nomenclature section. The document type catches register rows filed under
 * `other`; the section check catches a mislabelled document.
 */
export function isRegisterChunk(chunk: SectionIntentChunk): boolean {
  if ((chunk.documentType ?? "").toLowerCase() === "nomenclature") return true;
  return isRegisterSections(chunk.sectionCodes);
}

export interface SectionIntentOrdering<T> {
  readonly ordered: readonly T[];
  /** Register rows moved behind at least one clinical passage. */
  readonly demoted: number;
}

/**
 * Stable partition: clinical passages first, register rows last. The policy
 * only reorders; it never removes a candidate, so the register stays available
 * to the model as supporting context.
 */
export function applySectionIntent<T>(
  items: readonly T[],
  intent: SectionIntent | null,
  describe: (item: T) => SectionIntentChunk,
): SectionIntentOrdering<T> {
  if (!intent) return { ordered: items, demoted: 0 };
  const clinical: T[] = [];
  const register: T[] = [];
  for (const item of items) {
    if (isRegisterChunk(describe(item))) register.push(item);
    else clinical.push(item);
  }
  if (register.length === 0 || clinical.length === 0) {
    return { ordered: items, demoted: 0 };
  }
  return { ordered: [...clinical, ...register], demoted: register.length };
}
