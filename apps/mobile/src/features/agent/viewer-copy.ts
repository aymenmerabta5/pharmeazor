/**
 * Viewer copy that the generated agent catalog does not carry.
 *
 * The i18n catalogs are generator-owned, so strings with no catalog key keep a
 * small EN/FR/AR table here. Anything the catalog already owns (`common.retry`,
 * `common.close`) is read through `useTranslations` at the render site instead
 * of being duplicated in this table. Layout stays direction-safe: the surfaces
 * use logical spacing and the document text keeps `writingDirection: "auto"`.
 */
export interface ViewerCopy {
  readonly document: string;
  readonly viewDocument: string;
  readonly loading: string;
  readonly error: string;
  readonly extracted: string;
  readonly originalLabel: string;
  readonly extractedLabel: string;
  readonly unknownLabel: string;
  readonly downloadOriginal: string;
  readonly downloadExtracted: string;
  readonly downloadGeneric: string;
  readonly passageNotFound: string;
  readonly pdfTextFallback: string;
  readonly pdfLoadFailed: string;
  readonly annotationsNote: string;
  readonly annotationsSave: string;
  readonly annotationsSaving: string;
  readonly annotationsSaved: string;
  readonly annotationsSaveFailed: string;
  readonly annotationsCount: string;
  readonly annotationsPendingSync: string;
  readonly annotate: string;
  readonly annotateHint: string;
  readonly annotationsTitle: string;
  readonly annotationNewTitle: string;
  readonly annotationEditTitle: string;
  readonly annotationNoteLabel: string;
  readonly annotationNotePlaceholder: string;
  readonly annotationHighlight: string;
  readonly annotationDelete: string;
  readonly annotationEditAction: string;
  readonly annotationEmpty: string;
  readonly annotationOpenInText: string;
  readonly annotationInvalid: string;
  readonly unsupported: string;
  readonly versions: string;
  readonly versionsEmpty: string;
  readonly versionsLoading: string;
  readonly versionsError: string;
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
    loading: "Loading document…",
    error: "The document could not be loaded.",
    extracted: "The original document is unavailable. Showing the extracted text.",
    originalLabel: "Original file",
    extractedLabel: "Extracted text",
    unknownLabel: "Unknown form",
    downloadOriginal: "Download original",
    downloadExtracted: "Download extracted text",
    downloadGeneric: "Download",
    passageNotFound:
      "This passage could not be located in the PDF. The document is open at its start.",
    pdfTextFallback: "PDF preview is not available here. Showing the extracted text.",
    pdfLoadFailed: "The PDF could not be displayed here. Download it to read it.",
    annotationsNote: "Notes, highlights and drawings stay in this session unless you save them.",
    annotationsSave: "Save annotations",
    annotationsSaving: "Saving…",
    annotationsSaved: "Annotations saved.",
    annotationsSaveFailed: "The annotations could not be saved.",
    annotationsCount: "{count} saved annotations",
    annotationsPendingSync: "Saved on this device — not synced yet.",
    annotate: "Annotate",
    annotateHint: "Tap a paragraph to annotate it.",
    annotationsTitle: "Your annotations",
    annotationNewTitle: "Add annotation",
    annotationEditTitle: "Edit annotation",
    annotationNoteLabel: "Note",
    annotationNotePlaceholder: "Write a note…",
    annotationHighlight: "Highlight",
    annotationDelete: "Delete annotation",
    annotationEditAction: "Edit",
    annotationEmpty: "No annotations yet.",
    annotationOpenInText: "Read as text",
    annotationInvalid: "Add a highlight, a note, or both.",
    unsupported: "This document type cannot be previewed. Download it to read it.",
    versions: "Versions",
    versionsEmpty: "No earlier version is archived for this document.",
    versionsLoading: "Loading the version history…",
    versionsError: "The version history could not be loaded.",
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
    loading: "Chargement du document…",
    error: "Le document n’a pas pu être chargé.",
    extracted: "Le document original est indisponible. Affichage du texte extrait.",
    originalLabel: "Fichier original",
    extractedLabel: "Texte extrait",
    unknownLabel: "Forme inconnue",
    downloadOriginal: "Télécharger l’original",
    downloadExtracted: "Télécharger le texte extrait",
    downloadGeneric: "Télécharger",
    passageNotFound:
      "Ce passage n’a pas pu être localisé dans le PDF. Le document est ouvert au début.",
    pdfTextFallback: "L’aperçu PDF n’est pas disponible ici. Affichage du texte extrait.",
    pdfLoadFailed: "Le PDF n’a pas pu être affiché ici. Téléchargez-le pour le lire.",
    annotationsNote:
      "Les notes, surlignages et dessins restent dans cette session sauf si vous les enregistrez.",
    annotationsSave: "Enregistrer les annotations",
    annotationsSaving: "Enregistrement…",
    annotationsSaved: "Annotations enregistrées.",
    annotationsSaveFailed: "Les annotations n'ont pas pu être enregistrées.",
    annotationsCount: "{count} annotations enregistrées",
    annotationsPendingSync: "Enregistré sur cet appareil — pas encore synchronisé.",
    annotate: "Annoter",
    annotateHint: "Touchez un paragraphe pour l’annoter.",
    annotationsTitle: "Vos annotations",
    annotationNewTitle: "Ajouter une annotation",
    annotationEditTitle: "Modifier l’annotation",
    annotationNoteLabel: "Note",
    annotationNotePlaceholder: "Écrivez une note…",
    annotationHighlight: "Surligner",
    annotationDelete: "Supprimer l’annotation",
    annotationEditAction: "Modifier",
    annotationEmpty: "Aucune annotation pour le moment.",
    annotationOpenInText: "Lire en texte",
    annotationInvalid: "Ajoutez un surlignage, une note, ou les deux.",
    unsupported: "Ce type de document ne peut pas être prévisualisé. Téléchargez-le pour le lire.",
    versions: "Versions",
    versionsEmpty: "Aucune version antérieure n’est archivée pour ce document.",
    versionsLoading: "Chargement de l’historique…",
    versionsError: "L’historique des versions n’a pas pu être chargé.",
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
    loading: "جارٍ تحميل المستند…",
    error: "تعذّر تحميل المستند.",
    extracted: "المستند الأصلي غير متاح. يتم عرض النص المستخرج.",
    originalLabel: "الملف الأصلي",
    extractedLabel: "النص المستخرج",
    unknownLabel: "صيغة غير معروفة",
    downloadOriginal: "تنزيل الملف الأصلي",
    downloadExtracted: "تنزيل النص المستخرج",
    downloadGeneric: "تنزيل",
    passageNotFound: "تعذّر العثور على هذا المقطع في ملف PDF. المستند مفتوح من بدايته.",
    pdfTextFallback: "لا تتوفر معاينة PDF هنا. يتم عرض النص المستخرج.",
    pdfLoadFailed: "تعذّر عرض ملف PDF هنا. نزّله لقراءته.",
    annotationsNote: "تبقى الملاحظات والتظليلات والرسومات ضمن هذه الجلسة ما لم تحفظها.",
    annotationsSave: "حفظ الملاحظات",
    annotationsSaving: "جارٍ الحفظ…",
    annotationsSaved: "تم حفظ الملاحظات.",
    annotationsSaveFailed: "تعذر حفظ الملاحظات.",
    annotationsCount: "{count} ملاحظات محفوظة",
    annotationsPendingSync: "حُفظ على هذا الجهاز — لم تتم المزامنة بعد.",
    annotate: "علّق",
    annotateHint: "اضغط على فقرة للتعليق عليها.",
    annotationsTitle: "ملاحظاتك",
    annotationNewTitle: "إضافة ملاحظة",
    annotationEditTitle: "تعديل الملاحظة",
    annotationNoteLabel: "ملاحظة",
    annotationNotePlaceholder: "اكتب ملاحظة…",
    annotationHighlight: "تمييز",
    annotationDelete: "حذف الملاحظة",
    annotationEditAction: "تعديل",
    annotationEmpty: "لا توجد ملاحظات بعد.",
    annotationOpenInText: "القراءة كنص",
    annotationInvalid: "أضف تمييزًا أو ملاحظة أو كليهما.",
    unsupported: "لا يمكن معاينة هذا النوع من المستندات. نزّله لقراءته.",
    versions: "النسخ",
    versionsEmpty: "لا توجد نسخة سابقة مؤرشفة لهذا المستند.",
    versionsLoading: "جارٍ تحميل سجل النسخ…",
    versionsError: "تعذّر تحميل سجل النسخ.",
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
