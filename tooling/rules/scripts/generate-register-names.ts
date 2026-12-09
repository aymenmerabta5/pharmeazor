/**
 * Build the register-name fixture from the published registry graph.
 *
 *   bun run names:generate
 *
 * The generator derives every expected id from artifact fields with the
 * independent helpers in `lib/name-fixture.ts`; it never imports the resolver
 * under test. The committed files are:
 *
 * - `tooling/rules/eval/names/names.jsonl` — 51 queries across brand, DCI,
 *   ATC, registration, typo, ambiguity and not-found categories;
 * - `tooling/rules/eval/names/equivalence.json` — 12 product samples with the
 *   exhaustive set of products sharing base substance + dosage + form;
 * - `tooling/rules/eval/names/manifest.json` — artifact identity, hashes and
 *   review status.
 *
 * This is a fixture builder, not a runtime path. The application never imports
 * it, and the measurement worker never writes the dataset.
 */

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import {
  classEntities,
  compact,
  dossierEntities,
  fold,
  productGroupKey,
  productsMatchingLookup,
  readArtifact,
  registeredProducts,
  substanceEntities,
  strengthPrefixMatches,
  formMatches,
  type Artifact,
  type RegisterProduct,
} from "./lib/name-fixture";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_OUT_DIR = "tooling/rules/eval/names";
const RESOLVER_VERSION = "medicine-name-resolution-v1";
const DATASET_ID = "register-names-v1";
const TOP_K = 3;
const CANDIDATE_LIMIT = 20;
const MAX_EDIT_DISTANCE = 2;

type Lookup =
  | {
      readonly basis: "brand";
      readonly brand: string;
      readonly strength?: string;
      readonly form?: string;
    }
  | { readonly basis: "brand_strength"; readonly brand: string; readonly strength: string }
  | { readonly basis: "dci"; readonly label: string }
  | { readonly basis: "dci_salt"; readonly tokens: readonly string[] }
  | { readonly basis: "dossier"; readonly label: string }
  | { readonly basis: "atc"; readonly code: string }
  | { readonly basis: "registration"; readonly number: string }
  | {
      readonly basis: "typo";
      readonly brands: readonly string[];
      readonly strength?: string;
      readonly form?: string;
    }
  | { readonly basis: "typo_ambiguous"; readonly brands: readonly string[] }
  | { readonly basis: "invented" };

interface CaseSpec {
  readonly id: string;
  readonly category: string;
  readonly query: string;
  readonly note: string;
  readonly lookup: Lookup;
}

interface ExpectedGroup {
  readonly kind: "product" | "substance" | "class" | "dossier";
  readonly label: string;
}

interface NameCase {
  readonly schema_version: 1;
  readonly case_id: string;
  readonly category: string;
  readonly query: string;
  readonly lookup: Lookup;
  readonly expect_verdict: "resolved" | "ambiguous" | "not_found";
  readonly expected_ids: readonly string[];
  readonly expected_groups: readonly ExpectedGroup[];
  readonly expect_all_ids: boolean;
  readonly note: string;
}

const CASES: readonly CaseSpec[] = [
  {
    id: "NM-01",
    category: "brand_exact",
    query: "CO-DOLYC 500MG/30MG COMPRIME",
    note: "Combination brand with two strengths; exact register wording.",
    lookup: { basis: "brand", brand: "CO-DOLYC", strength: "500MG/30MG", form: "COMPRIME" },
  },
  {
    id: "NM-02",
    category: "brand_exact",
    query: "ACEPRAL CARDIO 100MG COMPRIME",
    note: "Brand whose label itself contains a word (CARDIO).",
    lookup: { basis: "brand", brand: "ACEPRAL CARDIO", strength: "100MG", form: "COMPRIME" },
  },
  {
    id: "NM-03",
    category: "brand_exact",
    query: "APIGEN 3MG/ML COLLYRE EN SOLUTION",
    note: "Ophthalmic form and a concentration strength.",
    lookup: { basis: "brand", brand: "APIGEN", strength: "3MG/ML", form: "COLLYRE EN SOLUTION" },
  },
  {
    id: "NM-04",
    category: "brand_exact",
    query: "BI-OROGYL 1,5MUI/250MG COMPRIME PELLICULE",
    note: "Hyphenated brand and MUI unit.",
    lookup: {
      basis: "brand",
      brand: "BI-OROGYL",
      strength: "1,5MUI/250MG",
      form: "COMPRIME PELLICULE",
    },
  },
  {
    id: "NM-05",
    category: "brand_exact",
    query: "CEBREX 100 100MG GELULE",
    note: "Brand label ends in a number that is also the strength.",
    lookup: { basis: "brand", brand: "CEBREX 100", strength: "100MG", form: "GELULE" },
  },
  {
    id: "NM-06",
    category: "brand_exact",
    query: "DERMA-T 1% (10MG/ML) SOLUTION DERMIQUE",
    note: "Percent and concentration in the same dose string.",
    lookup: {
      basis: "brand",
      brand: "DERMA-T",
      strength: "1% (10MG/ML)",
      form: "SOLUTION DERMIQUE",
    },
  },
  {
    id: "NM-07",
    category: "brand_exact",
    query: "GIZLAN-PLUS 300/12,5 300MG/12,5MG COMPRIME PELLICULE",
    note: "Brand contains the strengths with a slash; decimal comma.",
    lookup: {
      basis: "brand",
      brand: "GIZLAN-PLUS 300/12,5",
      strength: "300MG/12,5MG",
      form: "COMPRIME PELLICULE",
    },
  },
  {
    id: "NM-08",
    category: "brand_exact",
    query: "METHYCARE 250MG COMPRIME PELLICULE",
    note: "Product whose DCI is a hydrate phrase.",
    lookup: { basis: "brand", brand: "METHYCARE", strength: "250MG", form: "COMPRIME PELLICULE" },
  },
  {
    id: "NM-09",
    category: "brand_variant",
    query: "ibumal 200 mg gélule",
    note: "Lowercase, spaced strength and accented form.",
    lookup: { basis: "brand", brand: "IBUMAL", strength: "200MG", form: "GELULE" },
  },
  {
    id: "NM-10",
    category: "brand_variant",
    query: "  ACEPRAL   CARDIO   100 MG   ",
    note: "Extra whitespace and a space between number and unit.",
    lookup: { basis: "brand", brand: "ACEPRAL CARDIO", strength: "100MG" },
  },
  {
    id: "NM-11",
    category: "brand_variant",
    query: "BI OROGYL 1.5 MUI / 250 MG comprimé pelliculé",
    note: "Hyphen dropped, decimal point instead of comma, spaced units.",
    lookup: {
      basis: "brand",
      brand: "BI-OROGYL",
      strength: "1,5MUI/250MG",
      form: "COMPRIME PELLICULE",
    },
  },
  {
    id: "NM-12",
    category: "brand_variant",
    query: "derma t 1 % solution dermique",
    note: "Hyphen dropped and percent written with a space.",
    lookup: { basis: "brand", brand: "DERMA-T", strength: "1%", form: "SOLUTION DERMIQUE" },
  },
  {
    id: "NM-13",
    category: "brand_variant",
    query: "zitromicine 250mg comprime pellicule",
    note: "Accent-free lowercase brand and form.",
    lookup: {
      basis: "brand",
      brand: "ZITROMICINE",
      strength: "250MG",
      form: "COMPRIME PELLICULE",
    },
  },
  {
    id: "NM-14",
    category: "brand_understated",
    query: "DOLIPRANE 300MG",
    note: "Strength without a form; two presentations share it.",
    lookup: { basis: "brand_strength", brand: "DOLIPRANE", strength: "300MG" },
  },
  {
    id: "NM-15",
    category: "brand_understated",
    query: "PROFENID 100MG",
    note: "Strength matches oral, rectal and injectable presentations.",
    lookup: { basis: "brand_strength", brand: "PROFENID", strength: "100MG" },
  },
  {
    id: "NM-16",
    category: "brand_understated",
    query: "PARALGAN 500MG",
    note: "Two forms share one brand and strength.",
    lookup: { basis: "brand_strength", brand: "PARALGAN", strength: "500MG" },
  },
  {
    id: "NM-17",
    category: "brand_understated",
    query: "EXPANDOL 500MG",
    note: "Two forms share one brand and strength.",
    lookup: { basis: "brand_strength", brand: "EXPANDOL", strength: "500MG" },
  },
  {
    id: "NM-18",
    category: "dci_exact",
    query: "amoxicilline",
    note: "Lowercase DCI; matches the substance and the dossier.",
    lookup: { basis: "dci", label: "amoxicilline" },
  },
  {
    id: "NM-19",
    category: "dci_exact",
    query: "IBUPROFÈNE",
    note: "Uppercase accented DCI.",
    lookup: { basis: "dci", label: "IBUPROFÈNE" },
  },
  {
    id: "NM-20",
    category: "dci_exact",
    query: "paracétamol",
    note: "Lowercase accented DCI.",
    lookup: { basis: "dci", label: "paracétamol" },
  },
  {
    id: "NM-21",
    category: "dci_exact",
    query: "AMLODIPINE",
    note: "Uppercase accent-free DCI.",
    lookup: { basis: "dci", label: "AMLODIPINE" },
  },
  {
    id: "NM-22",
    category: "dci_exact",
    query: "nébivolol",
    note: "DCI with an accent; substance label is accent-free.",
    lookup: { basis: "dci", label: "nébivolol" },
  },
  {
    id: "NM-23",
    category: "dci_salt",
    query: "amoxicilline trihydrate",
    note: "Salt query; the register keeps several amoxicilline salt rows.",
    lookup: { basis: "dci_salt", tokens: ["amoxicilline", "trihydrate"] },
  },
  {
    id: "NM-24",
    category: "dci_salt",
    query: "cefuroxime axetil",
    note: "Prodrug ester; expect the axetil rows at the top.",
    lookup: { basis: "dci_salt", tokens: ["cefuroxime", "axetil"] },
  },
  {
    id: "NM-25",
    category: "dci_salt",
    query: "périndopril arginine",
    note: "Salt form of a DCI; expect the arginine row.",
    lookup: { basis: "dci_salt", tokens: ["perindopril", "arginine"] },
  },
  {
    id: "NM-26",
    category: "dci_salt",
    query: "méthyldopa anhydre sous forme sesquihydratée",
    note: "Hydrate explanation written in full.",
    lookup: { basis: "dci_salt", tokens: ["methyldopa", "sesquihydratee"] },
  },
  {
    id: "NM-27",
    category: "dossier_combination",
    query: "amoxicilline + acide clavulanique",
    note: "Combination dossier label.",
    lookup: { basis: "dossier", label: "amoxicilline + acide clavulanique" },
  },
  {
    id: "NM-28",
    category: "dossier_combination",
    query: "paracétamol + codéine",
    note: "Combination dossier label with accents.",
    lookup: { basis: "dossier", label: "paracétamol + codéine" },
  },
  {
    id: "NM-29",
    category: "dossier_combination",
    query: "COTRIMOXAZOLE",
    note: "Dossier label is a synonym, not the two ingredient names.",
    lookup: { basis: "dossier", label: "cotrimoxazole (sulfaméthoxazole + triméthoprime)" },
  },
  {
    id: "NM-30",
    category: "atc_code",
    query: "J01DD04",
    note: "Ceftriaxone ATC class.",
    lookup: { basis: "atc", code: "J01DD04" },
  },
  {
    id: "NM-31",
    category: "atc_code",
    query: "J01FA10",
    note: "Azithromycin ATC class.",
    lookup: { basis: "atc", code: "J01FA10" },
  },
  {
    id: "NM-32",
    category: "atc_code",
    query: "N02BE01",
    note: "Paracetamol ATC class.",
    lookup: { basis: "atc", code: "N02BE01" },
  },
  {
    id: "NM-33",
    category: "atc_code",
    query: "C09AA05",
    note: "Ramipril ATC class.",
    lookup: { basis: "atc", code: "C09AA05" },
  },
  {
    id: "NM-34",
    category: "registration",
    query: "318/13 E 215/24",
    note: "Registration number of CLARITHROMYCINE NS.",
    lookup: { basis: "registration", number: "318/13 E 215/24" },
  },
  {
    id: "NM-35",
    category: "registration",
    query: "039/04 B 006/98/23",
    note: "Registration number of DICLOFAL.",
    lookup: { basis: "registration", number: "039/04 B 006/98/23" },
  },
  {
    id: "NM-36",
    category: "registration",
    query: "003/12 A 131/06/23",
    note: "Registration number of ACEPRAL CARDIO.",
    lookup: { basis: "registration", number: "003/12 A 131/06/23" },
  },
  {
    id: "NM-37",
    category: "registration",
    query: "173/07 B 147/06/22",
    note: "Registration number of DERMA-T.",
    lookup: { basis: "registration", number: "173/07 B 147/06/22" },
  },
  {
    id: "NM-38",
    category: "typo",
    query: "DOLIPRAN",
    note: "One deletion from DOLIPRANE; six presentations remain.",
    lookup: { basis: "typo", brands: ["DOLIPRANE"] },
  },
  {
    id: "NM-39",
    category: "typo",
    query: "GENTACIN",
    note: "One deletion from GENTACINE.",
    lookup: { basis: "typo", brands: ["GENTACINE"] },
  },
  {
    id: "NM-40",
    category: "typo",
    query: "ZITROMICIN",
    note: "One deletion from ZITROMICINE.",
    lookup: { basis: "typo", brands: ["ZITROMICINE"] },
  },
  {
    id: "NM-41",
    category: "ambiguous_conflict",
    query: "NEXOPAN",
    note: "One insertion from NEXOPAIN and from NEXORPAN; must flag, not pick.",
    lookup: { basis: "typo_ambiguous", brands: ["NEXOPAIN", "NEXORPAN"] },
  },
  {
    id: "NM-42",
    category: "typo",
    query: "MATADOR 25",
    note: "Truncated strength; MATADOR 750 is a two-edit rival.",
    lookup: { basis: "typo", brands: ["MATADOR 250"] },
  },
  {
    id: "NM-43",
    category: "typo",
    query: "IBUMA",
    note: "One deletion from IBUMAL.",
    lookup: { basis: "typo", brands: ["IBUMAL"] },
  },
  {
    id: "NM-44",
    category: "ambiguous_conflict",
    query: "XAREG",
    note: "One substitution from TAREG and from VAREG; no safe winner.",
    lookup: { basis: "typo_ambiguous", brands: ["TAREG", "VAREG"] },
  },
  {
    id: "NM-45",
    category: "ambiguous_conflict",
    query: "DICLOFAZ",
    note: "One substitution from DICLOFAL and from DICLOFAR.",
    lookup: { basis: "typo_ambiguous", brands: ["DICLOFAL", "DICLOFAR"] },
  },
  {
    id: "NM-46",
    category: "ambiguous_conflict",
    query: "CAMOXYL",
    note: "One edit from CLAMOXYL and from LAMOXYL.",
    lookup: { basis: "typo_ambiguous", brands: ["CLAMOXYL", "LAMOXYL"] },
  },
  {
    id: "NM-47",
    category: "ambiguous_conflict",
    query: "PARACETXL",
    note: "One edit from PARACETAL and from PARACETOL.",
    lookup: { basis: "typo_ambiguous", brands: ["PARACETAL", "PARACETOL"] },
  },
  {
    id: "NM-48",
    category: "not_found",
    query: "QUANTIVEX",
    note: "Invented name; nearest register label is more than two edits away.",
    lookup: { basis: "invented" },
  },
  {
    id: "NM-49",
    category: "not_found",
    query: "FLURBIPONIX",
    note: "Invented name; nearest register label is more than two edits away.",
    lookup: { basis: "invented" },
  },
  {
    id: "NM-50",
    category: "not_found",
    query: "VEXOMAR",
    note: "Invented name; nearest register label is more than two edits away.",
    lookup: { basis: "invented" },
  },
  {
    id: "NM-51",
    category: "not_found",
    query: "TRIPHALON",
    note: "Invented name; nearest register label is more than two edits away.",
    lookup: { basis: "invented" },
  },
];

const EQUIVALENCE_SAMPLES: readonly {
  readonly brand: string;
  readonly dosage: string;
  readonly form: string;
  readonly why: string;
}[] = [
  { brand: "CELECOMEX", dosage: "200MG", form: "GELULE", why: "Largest equivalence group (17)." },
  { brand: "COXIBREX", dosage: "100MG", form: "GELULE", why: "Large NSAID group (15)." },
  {
    brand: "DARTIX",
    dosage: "5MG/160MG",
    form: "COMPRIME PELLICULE",
    why: "Fixed-dose combination (13).",
  },
  {
    brand: "PROMIVOL",
    dosage: "10MG",
    form: "COMPRIME PELLICULE SECABLE",
    why: "Beta-blocker group (13).",
  },
  {
    brand: "NARUFENE 2%",
    dosage: "20MG/ML",
    form: "SUSPENSION BUVABLE",
    why: "Liquid ibuprofen group (13).",
  },
  {
    brand: "CO-IRBEK",
    dosage: "150MG/12,5MG",
    form: "COMPRIME PELLICULE",
    why: "Combination with decimal comma (12).",
  },
  {
    brand: "GIZLAN-PLUS 300/12,5",
    dosage: "300MG/12,5MG",
    form: "COMPRIME PELLICULE",
    why: "Brand contains strength, group size 11.",
  },
  {
    brand: "TAREG",
    dosage: "160MG",
    form: "COMPRIME PELLICULE",
    why: "Valsartan group (12).",
  },
  {
    brand: "DICLOFAL",
    dosage: "50MG",
    form: "COMPRIME PELLICULE GASTRO-RESISTANT",
    why: "Gastro-resistant form normalises to comprime pellicule (10).",
  },
  {
    brand: "AMOXYPEN",
    dosage: "500MG",
    form: "GELULE",
    why: "Two amoxicilline salts with the same dose and form.",
  },
  {
    brand: "METHYCARE",
    dosage: "250MG",
    form: "COMPRIME PELLICULE",
    why: "Hydrate phrase folds to the same substance (3).",
  },
  {
    brand: "AMLODAL",
    dosage: "10MG",
    form: "COMPRIME SECABLE",
    why: "Singleton; must not merge with a different amlodipine form.",
  },
];

function unique<T>(values: readonly T[]): readonly T[] {
  return [...new Set(values)];
}

function productGroups(
  products: readonly RegisterProduct[],
  brands: readonly string[],
): ExpectedGroup[] {
  return unique(
    products
      .filter((product) => brands.some((brand) => compact(product.brand) === compact(brand)))
      .map((product) => product.brand),
  ).map((label) => ({ kind: "product" as const, label }));
}

function deriveCase(
  spec: CaseSpec,
  artifact: Artifact,
): {
  readonly expected_ids: readonly string[];
  readonly expected_groups: readonly ExpectedGroup[];
  readonly expect_verdict: "resolved" | "ambiguous" | "not_found";
  readonly expect_all_ids: boolean;
} {
  const lookup = spec.lookup;
  if (lookup.basis === "invented") {
    return {
      expected_ids: [],
      expected_groups: [],
      expect_verdict: "not_found",
      expect_all_ids: false,
    };
  }

  if (lookup.basis === "brand" || lookup.basis === "brand_strength" || lookup.basis === "typo") {
    const products = productsMatchingLookup(artifact, {
      ...(lookup.basis === "brand"
        ? { brand: lookup.brand }
        : lookup.basis === "brand_strength"
          ? { brand: lookup.brand }
          : { brands: lookup.brands }),
      ...(lookup.strength === undefined ? {} : { strength: lookup.strength }),
      ...(lookup.form === undefined ? {} : { form: lookup.form }),
    });
    const brands =
      lookup.basis === "brand" || lookup.basis === "brand_strength"
        ? [lookup.brand]
        : lookup.brands;
    return {
      expected_ids: unique(products.map((product) => product.id)).sort(),
      expected_groups: productGroups(products, brands),
      expect_verdict:
        products.length === 0 ? "not_found" : products.length === 1 ? "resolved" : "ambiguous",
      expect_all_ids: true,
    };
  }

  if (lookup.basis === "dci") {
    const substances = substanceEntities(artifact).filter(
      (entity) => fold(entity.label) === fold(lookup.label),
    );
    const dossiers = dossierEntities(artifact).filter(
      (entity) => fold(entity.label) === fold(lookup.label),
    );
    const expected = [...substances, ...dossiers];
    return {
      expected_ids: unique(expected.map((entity) => entity.id)).sort(),
      expected_groups: expected.map((entity) => ({
        kind: entity.id.startsWith("med:") ? ("dossier" as const) : ("substance" as const),
        label: entity.label,
      })),
      expect_verdict:
        expected.length === 0 ? "not_found" : expected.length === 1 ? "resolved" : "ambiguous",
      expect_all_ids: true,
    };
  }

  if (lookup.basis === "dci_salt") {
    const substances = substanceEntities(artifact).filter((entity) =>
      lookup.tokens.every((token) => compact(entity.label).includes(compact(token))),
    );
    if (substances.length === 0) {
      throw new Error(`${spec.id}: no substance matches salt tokens ${lookup.tokens.join(", ")}`);
    }
    return {
      expected_ids: unique(substances.map((entity) => entity.id)).sort(),
      expected_groups: [],
      expect_verdict:
        substances.length === 0 ? "not_found" : substances.length === 1 ? "resolved" : "ambiguous",
      expect_all_ids: false,
    };
  }

  if (lookup.basis === "dossier") {
    const dossiers = dossierEntities(artifact).filter(
      (entity) => fold(entity.label) === fold(lookup.label),
    );
    return {
      expected_ids: unique(dossiers.map((entity) => entity.id)).sort(),
      expected_groups: dossiers.map((entity) => ({
        kind: "dossier" as const,
        label: entity.label,
      })),
      expect_verdict:
        dossiers.length === 0 ? "not_found" : dossiers.length === 1 ? "resolved" : "ambiguous",
      expect_all_ids: true,
    };
  }

  if (lookup.basis === "atc") {
    const classes = classEntities(artifact).filter((entity) => entity.code === lookup.code);
    return {
      expected_ids: unique(classes.map((entity) => entity.id)).sort(),
      expected_groups: classes.map((entity) => ({ kind: "class" as const, label: entity.code })),
      expect_verdict:
        classes.length === 0 ? "not_found" : classes.length === 1 ? "resolved" : "ambiguous",
      expect_all_ids: true,
    };
  }

  if (lookup.basis === "registration") {
    const products = registeredProducts(artifact).filter(
      (product) => fold(product.registrationNumber) === fold(lookup.number),
    );
    return {
      expected_ids: unique(products.map((product) => product.id)).sort(),
      expected_groups: productGroups(
        products,
        products.map((product) => product.brand),
      ),
      expect_verdict:
        products.length === 0 ? "not_found" : products.length === 1 ? "resolved" : "ambiguous",
      expect_all_ids: true,
    };
  }

  const products = productsMatchingLookup(artifact, { brands: lookup.brands });
  return {
    expected_ids: unique(products.map((product) => product.id)).sort(),
    expected_groups: productGroups(products, lookup.brands),
    expect_verdict:
      products.length === 0 ? "not_found" : products.length === 1 ? "resolved" : "ambiguous",
    expect_all_ids: true,
  };
}

function categoryCounts(cases: readonly NameCase[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const item of cases) counts[item.category] = (counts[item.category] ?? 0) + 1;
  return counts;
}

function deriveEquivalenceSamples(
  samples: readonly {
    readonly brand: string;
    readonly dosage: string;
    readonly form: string;
    readonly why: string;
  }[],
  artifact: Artifact,
): readonly {
  readonly productId: string;
  readonly brand: string;
  readonly dosage: string;
  readonly form: string;
  readonly why: string;
  readonly key: string;
  readonly expectedIds: readonly string[];
}[] {
  const products = registeredProducts(artifact);
  const groups = new Map<string, RegisterProduct[]>();
  for (const product of products) {
    const key = productGroupKey(product);
    const list = groups.get(key) ?? [];
    list.push(product);
    groups.set(key, list);
  }

  return samples.map((sample) => {
    const matches = products.filter(
      (product) =>
        compact(product.brand) === compact(sample.brand) &&
        strengthPrefixMatches(product.dosage, sample.dosage) &&
        formMatches(product.form, sample.form),
    );
    if (matches.length !== 1) {
      throw new Error(
        `equivalence sample ${sample.brand} ${sample.dosage} ${sample.form} matched ${matches.length} products`,
      );
    }
    const product = matches[0]!;
    const key = productGroupKey(product);
    const members = groups.get(key) ?? [product];
    return {
      productId: product.id,
      brand: product.brand,
      dosage: product.dosage,
      form: product.form,
      why: sample.why,
      key,
      expectedIds: unique(members.map((member) => member.id)).sort(),
    };
  });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function main(): Promise<void> {
  const artifact = await readArtifact(DEFAULT_ARTIFACT);
  const cases: NameCase[] = CASES.map((spec) => {
    const derived = deriveCase(spec, artifact);
    if (derived.expected_ids.length === 0 && spec.lookup.basis !== "invented") {
      throw new Error(`${spec.id}: fixture derivation returned no expected id`);
    }
    if (derived.expected_ids.length > CANDIDATE_LIMIT) {
      throw new Error(`${spec.id}: expected set ${derived.expected_ids.length} exceeds the limit`);
    }
    return {
      schema_version: 1,
      case_id: spec.id,
      category: spec.category,
      query: spec.query,
      lookup: spec.lookup,
      expect_verdict: derived.expect_verdict,
      expected_ids: derived.expected_ids,
      expected_groups: derived.expected_groups,
      expect_all_ids: derived.expect_all_ids,
      note: spec.note,
    };
  });

  const equivalence = deriveEquivalenceSamples(EQUIVALENCE_SAMPLES, artifact);
  const datasetText = `${cases.map((item) => JSON.stringify(item)).join("\n")}\n`;
  const equivalenceText = `${JSON.stringify(
    {
      schema_version: 1,
      dataset_id: "register-names-equivalence-v1",
      scope: "same base substance + dosage + form",
      samples: equivalence.map((sample) => ({
        product_id: sample.productId,
        brand: sample.brand,
        dosage: sample.dosage,
        form: sample.form,
        why: sample.why,
        group_key: sample.key,
        expected_ids: sample.expectedIds,
      })),
    },
    null,
    2,
  )}\n`;

  await mkdir(DEFAULT_OUT_DIR, { recursive: true });
  await writeFile(`${DEFAULT_OUT_DIR}/names.jsonl`, datasetText, "utf8");
  await writeFile(`${DEFAULT_OUT_DIR}/equivalence.json`, equivalenceText, "utf8");

  const categories = categoryCounts(cases);
  const manifest = {
    dataset_id: DATASET_ID,
    schema_version: 1,
    resolver_version: RESOLVER_VERSION,
    review_status: "pending_human_spot_check",
    review_note:
      "Expected ids are derived from register fields by an independent fixture. A pharmacist has not reviewed the cases.",
    artifact: {
      schema_version: artifact.schemaVersion,
      build_id: artifact.buildId,
      artifact_sha256: artifact.sha256,
    },
    dataset: {
      sha256: createHash("sha256").update(datasetText, "utf8").digest("hex"),
      cases: cases.length,
      categories,
    },
    equivalence: {
      sha256: createHash("sha256").update(equivalenceText, "utf8").digest("hex"),
      samples: equivalence.length,
      scope: "same base substance + dosage + form",
    },
    evaluation: {
      top_k: TOP_K,
      candidate_limit: CANDIDATE_LIMIT,
      max_edit_distance: MAX_EDIT_DISTANCE,
      fuzzy: true,
    },
    thresholds: {
      min_top1_accuracy: 0.98,
      min_top3_recall: 0.9,
      min_topk_precision: 0.98,
      min_verdict_accuracy: 0.98,
      min_exact_set_rate: 0.95,
      max_silent_resolutions: 0,
      max_false_resolutions: 0,
      min_equivalence_exact_matches: 12,
    },
  };
  await writeJson(`${DEFAULT_OUT_DIR}/manifest.json`, manifest);

  console.log(`wrote ${cases.length} name cases`);
  for (const [category, count] of Object.entries(categories).sort()) {
    console.log(`  ${category}: ${count}`);
  }
  console.log(`wrote ${equivalence.length} equivalence samples`);
  console.log(`artifact ${artifact.buildId} sha256 ${artifact.sha256}`);
  console.log(`dataset sha256 ${manifest.dataset.sha256}`);
  console.log(`equivalence sha256 ${manifest.equivalence.sha256}`);
}

await main().catch((error: unknown) => {
  console.error(
    `name fixture generation failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
