/**
 * Query-side multilingual expansion.
 *
 * The corpus is French and English (`ar` chunks: 0). An Arabic question can
 * only reach it cross-lingually through the dense arm, and the BM25 arm sees
 * no matching token at all. This module does not translate prose; it maps the
 * domain terms that carry retrieval intent (section, dose, interaction,
 * mechanism, population) plus common INN and brand spellings onto the Latin
 * terms the corpus actually uses.
 *
 * It is deterministic and offline. A full translation model can replace it
 * behind the same `planQueryVariants` contract without changing the service.
 */

export interface QueryVariant {
  /**
   * `original`, `expanded`, or a caller-supplied label such as a language
   * code. The label is diagnostic: fusion weights are positional, so the first
   * variant always carries full weight.
   */
  readonly id: string;
  readonly query: string;
}

export interface QueryPlan {
  readonly variants: readonly QueryVariant[];
  /** True when at least one Arabic term mapped to a Latin term. */
  readonly applied: boolean;
  /** The Latin terms appended by the expansion, in match order. */
  readonly terms: readonly string[];
  /** Query used for the cross-encoder: original plus the Latin terms. */
  readonly rerankQuery: string;
}

const ARABIC_SCRIPT = /[\u0600-\u06FF]/u;

/**
 * Domain glossary. Longest phrases are matched first so `جرعة يومية قصوى`
 * wins over `جرعة`. Values are corpus-language terms, not clinical claims.
 */
const ARABIC_TERMS: ReadonlyArray<readonly [string, string]> = [
  ["موانع الاستعمال المطلقة", "contre-indication absolue absolute contraindication"],
  ["موانع الاستعمال", "contre-indication contraindication"],
  ["موانع استعمال", "contre-indication contraindication"],
  ["الجرعة اليومية القصوى", "dose maximale quotidienne maximum daily dose"],
  ["الجرعة اليومية", "dose quotidienne daily dose"],
  ["جرعة زائدة", "surdosage overdose"],
  ["الجرعة الزائدة", "surdosage overdose"],
  ["تفاعلات دوائية", "interactions médicamenteuses drug interactions"],
  ["التفاعلات الدوائية", "interactions médicamenteuses drug interactions"],
  ["آلية العمل", "mécanisme d'action mechanism of action"],
  ["طريقة العمل", "mécanisme d'action mechanism of action"],
  ["دواعي الاستعمال", "indications"],
  ["دواعي الاستخدام", "indications"],
  ["الاستطبابات", "indications"],
  ["المؤشرات", "indications"],
  ["الآثار الجانبية", "effets indésirables adverse effects"],
  ["الأعراض الجانبية", "effets indésirables adverse effects"],
  ["الآثار الضارة", "effets indésirables adverse effects"],
  ["المادة الفعالة", "substance active active ingredient"],
  ["المواد الفعالة", "substances actives active ingredients"],
  ["الاسم الدولي", "DCI INN"],
  ["الشكل الصيدلاني", "forme pharmaceutique dosage form"],
  ["تاريخ الصلاحية", "date de péremption expiry date"],
  ["ارتفاع ضغط الدم", "hypertension"],
  ["ضغط الدم", "tension artérielle blood pressure"],
  ["الفشل الكلوي", "insuffisance rénale renal failure"],
  ["الفشل الكبدي", "insuffisance hépatique hepatic failure"],
  ["الاحتياطات", "précautions precautions"],
  ["تحذيرات", "mises en garde warnings"],
  ["تحذير", "mise en garde warning"],
  ["الحمل", "grossesse pregnancy"],
  ["الحامل", "femme enceinte pregnant"],
  ["الإرضاع", "allaitement breastfeeding"],
  ["الرضاعة", "allaitement breastfeeding"],
  ["الأطفال", "enfants children pediatric"],
  ["الطفل", "enfant child"],
  ["البالغين", "adultes adults"],
  ["البالغ", "adulte adult"],
  ["الكبد", "foie hépatique liver hepatic"],
  ["الكلى", "rein rénal kidney renal"],
  ["السكري", "diabète diabetes"],
  ["التركيب", "composition"],
  ["التعبئة", "emballage packaging"],
  ["الحفظ", "conservation storage"],
  ["التخزين", "stockage storage"],
  ["التسجيل", "enregistrement registration"],
  ["سجل", "registre register"],
  ["دواء", "médicament medicine"],
  ["منتج", "produit product"],
  ["آمن", "sécurité safe"],
  ["خطر", "risque risk"],
  ["جرعة", "posologie dosage dose"],
  ["تفاعل", "interaction"],
];

/**
 * Common INN and brand spellings. This is terminology, not a clinical
 * assertion: each value is the Latin spelling of the same name.
 */
const ARABIC_DRUG_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["باراسيتامول", "paracétamol paracetamol"],
  ["إيبوبروفين", "ibuprofène ibuprofen"],
  ["ايبوبروفين", "ibuprofène ibuprofen"],
  ["كلاريثروميسين", "clarithromycine clarithromycin"],
  ["سيمفاستاتين", "simvastatine simvastatin"],
  ["لوفاستاتين", "lovastatine lovastatin"],
  ["سيلكوكسيب", "célécoxib celecoxib"],
  ["أموكسيسيلين", "amoxicilline amoxicillin"],
  ["اموكسيسيلين", "amoxicilline amoxicillin"],
  ["ديكلوفيناك", "diclofénac diclofenac"],
  ["أمولوديبين", "amlodipine"],
  ["امولوديبين", "amlodipine"],
  ["بيريندوبريل", "périndopril perindopril"],
  ["إنالابريل", "énalapril enalapril"],
  ["انالابريل", "énalapril enalapril"],
  ["ترامادول", "tramadol"],
  ["كودايين", "codéine codeine"],
  ["ميترونيدازول", "métronidazole metronidazole"],
  ["أزيثرومايسين", "azithromycine azithromycin"],
  ["سيبروفلوكساسين", "ciprofloxacine ciprofloxacin"],
  ["أوميبرازول", "oméprazole omeprazole"],
  ["اوميبرازول", "oméprazole omeprazole"],
  ["ميتفورمين", "metformine metformin"],
  ["غليبنكلاميد", "glibenclamide"],
  ["ليفوثيروكسين", "lévothyroxine levothyroxine"],
  ["بريدنيزولون", "prednisolone"],
  ["ديكساميثازون", "dexaméthasone dexamethasone"],
  ["فوروسيميد", "furosémide furosemide"],
  ["هيدروكلوروثيازيد", "hydrochlorothiazide"],
  ["أتورفاستاتين", "atorvastatine atorvastatin"],
  ["روسوفاستاتين", "rosuvastatine rosuvastatin"],
  ["وارفارين", "warfarine warfarin"],
  ["أسبرين", "aspirine aspirin"],
  ["حمض أسيتيل ساليسيليك", "acide acétylsalicylique"],
  ["سيتالوبرام", "citalopram"],
  ["فلوكستين", "fluoxétine fluoxetine"],
  ["سيرترالين", "sertraline"],
  ["أميتريبتيلين", "amitriptyline"],
  ["غابابنتين", "gabapentine gabapentin"],
  ["بريغابالين", "prégabaline pregabalin"],
  ["لاموتريجين", "lamotrigine"],
  ["كاربامازيبين", "carbamazépine carbamazepine"],
  ["فينيتوين", "phénytoïne phenytoin"],
  ["سالبوتامول", "salbutamol"],
  ["بوديزونيد", "budésonide budesonide"],
  ["مونتيلوكاست", "montélukast"],
  ["سيتيريزين", "cétirizine cetirizine"],
  ["لوراتادين", "loratadine"],
  ["بانادول", "Panadol"],
  ["دوليبران", "Doliprane"],
  ["سيبركس", "CEBREX"],
  ["إكسفورج", "EXFORGE"],
  ["اكسفورج", "EXFORGE"],
];

const ALL_TERMS = [...ARABIC_TERMS, ...ARABIC_DRUG_NAMES].sort(
  (left, right) => right[0].length - left[0].length,
);

export function hasArabicScript(query: string): boolean {
  return ARABIC_SCRIPT.test(query);
}

/**
 * Fold the Arabic spelling variants that real queries mix: tatweel, harakat,
 * hamza-carrying alef forms, alef maqsura, and ta marbuta. Used only to match
 * the glossary; the query returned to the caller is never rewritten.
 */
function normalizeArabic(text: string): string {
  return text
    .replace(/\u0640/g, "")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647");
}

/**
 * Build the retrieval variants for a query. Non-Arabic queries get one
 * variant and no extra work. Arabic queries get the original plus a Latin
 * expansion built from the matched domain terms.
 */
export function planQueryVariants(query: string): QueryPlan {
  const trimmed = query.trim();
  if (!trimmed || !hasArabicScript(trimmed)) {
    return {
      variants: [{ id: "original", query: trimmed }],
      applied: false,
      terms: [],
      rerankQuery: trimmed,
    };
  }

  const matched: string[] = [];
  let remaining = normalizeArabic(trimmed);
  for (const [arabic, latin] of ALL_TERMS) {
    const key = normalizeArabic(arabic);
    if (!remaining.includes(key)) continue;
    remaining = remaining.split(key).join(" ");
    for (const term of latin.split(/\s+/)) {
      if (term && !matched.includes(term)) matched.push(term);
    }
  }

  if (matched.length === 0) {
    return {
      variants: [{ id: "original", query: trimmed }],
      applied: false,
      terms: [],
      rerankQuery: trimmed,
    };
  }

  const expanded = matched.join(" ");
  return {
    variants: [
      { id: "original", query: trimmed },
      { id: "expanded", query: expanded },
    ],
    applied: true,
    terms: matched,
    rerankQuery: `${trimmed} ${expanded}`,
  };
}
