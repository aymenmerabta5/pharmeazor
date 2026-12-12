/**
 * The withheld-answer placeholder copy that the generated agent catalog does
 * not carry yet.
 *
 * The i18n catalogs are generator-owned, so - like `viewer-copy.ts` - this
 * feature keeps its own small EN/FR/AR table instead of editing them. The
 * grounding alert beside the placeholder names the concrete defect (the
 * unretrieved citations or unsupported numbers); this sentence only says what
 * happened to the answer text itself.
 */

const COPY: Readonly<Record<"en" | "fr" | "ar", string>> = {
  en: "This answer is withheld because it is not grounded in the retrieved evidence. Its text is not shown.",
  fr: "Cette réponse est retenue car elle ne s'appuie pas sur les preuves récupérées. Son texte n'est pas affiché.",
  ar: "تم حجب هذه الإجابة لأنها غير مسندة بالأدلة المسترجعة. لا يُعرض نصها.",
};

/** The copy for a locale such as `fr`, `fr-FR` or `ar-EG`; English is the fallback. */
export function answerWithheldCopy(locale: string): string {
  const language = locale.slice(0, 2).toLowerCase();
  return language === "fr" || language === "ar" ? COPY[language] : COPY.en;
}
