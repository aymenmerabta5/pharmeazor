/**
 * Viewer copy that the generated agent catalog does not carry yet.
 *
 * The i18n catalogs are generator-owned, so this feature keeps its own small
 * EN/FR/AR table for the versions panel instead of editing them. Every entry is
 * short and layout-neutral; the panel uses logical properties and lets the
 * surrounding `dir` decide the reading direction.
 */
export interface ViewerCopy {
  readonly versions: string;
  readonly versionsEmpty: string;
  readonly versionsLoading: string;
  readonly versionsError: string;
  readonly versionsRetry: string;
  readonly versionsCurrent: string;
  readonly versionsSuperseded: string;
  readonly versionsPublished: string;
  readonly versionsHash: string;
  readonly versionsDiff: string;
  readonly versionsNoChanges: string;
  readonly versionsTruncated: string;
  readonly versionsDiffTruncated: string;
  readonly versionsCoarse: string;
  readonly versionsCompare: string;
  readonly versionsCompareFrom: string;
  readonly versionsCompareTo: string;
  readonly versionsCompareHint: string;
  readonly versionsCompareTruncated: string;
  readonly versionsAdded: string;
  readonly versionsRemoved: string;
  readonly passageNotFound: string;
  readonly originalLabel: string;
  readonly extractedLabel: string;
  readonly unknownLabel: string;
  readonly downloadOriginal: string;
  readonly downloadExtracted: string;
  readonly downloadGeneric: string;
}

const COPY: Readonly<Record<"en" | "fr" | "ar", ViewerCopy>> = {
  en: {
    versions: "Versions",
    versionsEmpty: "No earlier version is archived for this document.",
    versionsLoading: "Loading the version history…",
    versionsError: "The version history could not be loaded.",
    versionsRetry: "Try again",
    versionsCurrent: "Current document",
    versionsSuperseded: "Superseded",
    versionsPublished: "Published",
    versionsHash: "SHA-256",
    versionsDiff: "Before / after",
    versionsNoChanges: "No text change.",
    versionsTruncated: "Only the most recent versions are shown.",
    versionsDiffTruncated: "The diff is cut for display.",
    versionsCoarse: "The documents are large; unchanged lines in the middle are not aligned.",
    versionsCompare: "Compare two versions",
    versionsCompareFrom: "From",
    versionsCompareTo: "To",
    versionsCompareHint: "The columns show the archived text; the counts are a line diff.",
    versionsCompareTruncated: "Only the first lines of each side are shown.",
    versionsAdded: "{count} added",
    versionsRemoved: "{count} removed",
    passageNotFound:
      "This passage could not be located in the PDF. The document is open at its start.",
    originalLabel: "Original file",
    extractedLabel: "Extracted text",
    unknownLabel: "Unknown form",
    downloadOriginal: "Download original",
    downloadExtracted: "Download extracted text",
    downloadGeneric: "Download",
  },
  fr: {
    versions: "Versions",
    versionsEmpty: "Aucune version antérieure n’est archivée pour ce document.",
    versionsLoading: "Chargement de l’historique…",
    versionsError: "L’historique des versions n’a pas pu être chargé.",
    versionsRetry: "Réessayer",
    versionsCurrent: "Document actuel",
    versionsSuperseded: "Remplacée",
    versionsPublished: "Publiée",
    versionsHash: "SHA-256",
    versionsDiff: "Avant / après",
    versionsNoChanges: "Aucun changement de texte.",
    versionsTruncated: "Seules les versions les plus récentes sont affichées.",
    versionsDiffTruncated: "Le diff est tronqué pour l’affichage.",
    versionsCoarse:
      "Les documents sont volumineux ; les lignes inchangées au milieu ne sont pas alignées.",
    versionsCompare: "Comparer deux versions",
    versionsCompareFrom: "De",
    versionsCompareTo: "À",
    versionsCompareHint:
      "Les colonnes affichent le texte archivé ; les comptes proviennent d’un diff ligne à ligne.",
    versionsCompareTruncated: "Seules les premières lignes de chaque côté sont affichées.",
    versionsAdded: "{count} ajoutées",
    versionsRemoved: "{count} supprimées",
    passageNotFound:
      "Ce passage n’a pas pu être localisé dans le PDF. Le document est ouvert au début.",
    originalLabel: "Fichier original",
    extractedLabel: "Texte extrait",
    unknownLabel: "Forme inconnue",
    downloadOriginal: "Télécharger l’original",
    downloadExtracted: "Télécharger le texte extrait",
    downloadGeneric: "Télécharger",
  },
  ar: {
    versions: "النسخ",
    versionsEmpty: "لا توجد نسخة سابقة مؤرشفة لهذا المستند.",
    versionsLoading: "جارٍ تحميل سجل النسخ…",
    versionsError: "تعذّر تحميل سجل النسخ.",
    versionsRetry: "إعادة المحاولة",
    versionsCurrent: "المستند الحالي",
    versionsSuperseded: "استُبدلت",
    versionsPublished: "نُشرت",
    versionsHash: "SHA-256",
    versionsDiff: "قبل / بعد",
    versionsNoChanges: "لا تغيير في النص.",
    versionsTruncated: "تُعرض أحدث النسخ فقط.",
    versionsDiffTruncated: "اختُصر الفرق للعرض.",
    versionsCoarse: "المستندان كبيران؛ الأسطر غير المتغيرة في الوسط غير محاذاة.",
    versionsCompare: "مقارنة نسختين",
    versionsCompareFrom: "من",
    versionsCompareTo: "إلى",
    versionsCompareHint: "يعرض العمودان النص المؤرشف؛ والأعداد ناتجة عن فرق سطري.",
    versionsCompareTruncated: "تُعرض الأسطر الأولى فقط من كل جانب.",
    versionsAdded: "أُضيف {count}",
    versionsRemoved: "حُذف {count}",
    passageNotFound: "تعذّر العثور على هذا المقطع في ملف PDF. المستند مفتوح من بدايته.",
    originalLabel: "الملف الأصلي",
    extractedLabel: "النص المستخرج",
    unknownLabel: "صيغة غير معروفة",
    downloadOriginal: "تنزيل الملف الأصلي",
    downloadExtracted: "تنزيل النص المستخرج",
    downloadGeneric: "تنزيل",
  },
};

/** The copy for a locale such as `fr`, `fr-FR` or `ar-EG`; English is the fallback. */
export function viewerCopy(locale: string): ViewerCopy {
  const language = locale.slice(0, 2).toLowerCase();
  return language === "fr" || language === "ar" ? COPY[language] : COPY.en;
}
