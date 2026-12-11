/**
 * Viewer copy that the generated agent catalog does not carry.
 *
 * The i18n catalogs are generator-owned, so the viewer keeps a small EN/FR/AR
 * table of its own. Layout stays direction-safe: the surfaces use logical
 * spacing and the document text keeps `writingDirection: "auto"`.
 */
export interface ViewerCopy {
  readonly document: string;
  readonly viewDocument: string;
  readonly close: string;
  readonly loading: string;
  readonly error: string;
  readonly retry: string;
  readonly extracted: string;
  readonly originalLabel: string;
  readonly extractedLabel: string;
  readonly unknownLabel: string;
  readonly downloadOriginal: string;
  readonly downloadExtracted: string;
  readonly downloadGeneric: string;
  readonly pdfNotice: string;
  readonly unsupported: string;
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
  readonly versionsCompareCycle: string;
  readonly versionsCompareTruncated: string;
  readonly versionsAdded: string;
  readonly versionsRemoved: string;
}

const COPY: Readonly<Record<"en" | "fr" | "ar", ViewerCopy>> = {
  en: {
    document: "Source document",
    viewDocument: "View document",
    close: "Close",
    loading: "Loading document…",
    error: "The document could not be loaded.",
    retry: "Try again",
    extracted: "The original document is unavailable. Showing the extracted text.",
    originalLabel: "Original file",
    extractedLabel: "Extracted text",
    unknownLabel: "Unknown form",
    downloadOriginal: "Download original",
    downloadExtracted: "Download extracted text",
    downloadGeneric: "Download",
    pdfNotice: "PDF preview is not available here. Download the document to read it.",
    unsupported: "This document type cannot be previewed. Download it to read it.",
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
    versionsCompareCycle: "Tap to choose another snapshot.",
    versionsCompareTruncated: "Only the first lines of each side are shown.",
    versionsAdded: "{count} added",
    versionsRemoved: "{count} removed",
  },
  fr: {
    document: "Document source",
    viewDocument: "Voir le document",
    close: "Fermer",
    loading: "Chargement du document…",
    error: "Le document n’a pas pu être chargé.",
    retry: "Réessayer",
    extracted: "Le document original est indisponible. Affichage du texte extrait.",
    originalLabel: "Fichier original",
    extractedLabel: "Texte extrait",
    unknownLabel: "Forme inconnue",
    downloadOriginal: "Télécharger l’original",
    downloadExtracted: "Télécharger le texte extrait",
    downloadGeneric: "Télécharger",
    pdfNotice: "L’aperçu PDF n’est pas disponible ici. Téléchargez le document pour le lire.",
    unsupported: "Ce type de document ne peut pas être prévisualisé. Téléchargez-le pour le lire.",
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
    versionsCompareCycle: "Touchez pour choisir une autre version.",
    versionsCompareTruncated: "Seules les premières lignes de chaque côté sont affichées.",
    versionsAdded: "{count} ajoutées",
    versionsRemoved: "{count} supprimées",
  },
  ar: {
    document: "المستند المصدر",
    viewDocument: "عرض المستند",
    close: "إغلاق",
    loading: "جارٍ تحميل المستند…",
    error: "تعذّر تحميل المستند.",
    retry: "إعادة المحاولة",
    extracted: "المستند الأصلي غير متاح. يتم عرض النص المستخرج.",
    originalLabel: "الملف الأصلي",
    extractedLabel: "النص المستخرج",
    unknownLabel: "صيغة غير معروفة",
    downloadOriginal: "تنزيل الملف الأصلي",
    downloadExtracted: "تنزيل النص المستخرج",
    downloadGeneric: "تنزيل",
    pdfNotice: "لا تتوفر معاينة PDF هنا. نزّل المستند لقراءته.",
    unsupported: "لا يمكن معاينة هذا النوع من المستندات. نزّله لقراءته.",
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
    versionsCompareCycle: "اضغط لاختيار نسخة أخرى.",
    versionsCompareTruncated: "تُعرض الأسطر الأولى فقط من كل جانب.",
    versionsAdded: "أُضيف {count}",
    versionsRemoved: "حُذف {count}",
  },
};

/** The copy for a locale such as `fr`, `fr-FR` or `ar-EG`; English is the fallback. */
export function viewerCopy(locale: string): ViewerCopy {
  const language = locale.slice(0, 2).toLowerCase();
  return language === "fr" || language === "ar" ? COPY[language] : COPY.en;
}
