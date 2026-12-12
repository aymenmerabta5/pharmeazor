#!/usr/bin/env bun
/**
 * Section-taxonomy parity check: cleaning lab <-> production chunker.
 *
 * Run:  bun scripts/check-section-taxonomy-parity.mjs
 * (also works under plain `node scripts/check-section-taxonomy-parity.mjs`)
 *
 * Why this exists
 * ---------------
 * The cleaning lab (`tooling/cleaning-lab/pipeline/sections.py`) classifies
 * raw document headings into its own code vocabulary, while the production
 * chunker (`packages/modules/src/retrieval/chunk.ts`, `HEADING_CODES` +
 * `sectionCodeForHeading`) re-classifies the cleaned Markdown headings into
 * the codes the index actually stores. The two vocabularies are close but
 * deliberately not identical. Without this check, adding a code on one side
 * silently strands a section: the cleaner emits a code the chunker can only
 * bucket as `other`, or the chunker gains a code no cleaner output can
 * produce. This script diffs both sides against the explicit mapping table
 * below and exits nonzero on any unmapped drift, in either direction.
 *
 * Mapping decisions (cleaning-lab code -> production chunker code)
 * ----------------------------------------------------------------
 * Most codes map 1:1 (identity): indications, dosage, contraindications,
 * interactions, warnings, pregnancy, adverse_effects, overdose,
 * pharmacodynamics, pharmacokinetics, pharmacology, composition,
 * denomination, nomenclature_registered, nomenclature_non_renewed,
 * nomenclature_withdrawn, storage, package, excipients,
 * patient_information, revision, pharmaceutical_data.
 *
 * Deliberate folds (the chunker has one coarser bucket):
 * - administrative_data, marketing_authorization, authorization_number and
 *   first_authorization -> `administrative`. The chunker's HEADING_CODES has
 *   a single `administrative` bucket (titulaire / marketing authorization /
 *   administrative information); the cleaner keeps the four apart because
 *   they are different registry facts.
 * - shelf_life -> `storage`. The chunker's storage keywords include
 *   "shelf life", so a shelf-life heading lands in `storage` in production.
 * - clinical_pharmacology -> `pharmacology`. The chunker's pharmacology
 *   keywords include "clinical pharmacology".
 * - patient_counseling -> `patient_information`. The chunker's
 *   patient_information keywords include "patient counseling".
 *
 * Deliberate fall-through to `other` (no production bucket exists; the
 * chunker stores these under its fallback code `other`):
 * - driving, preclinical, clinical_studies, clinical_data, dosage_forms,
 *   description, incompatibilities, disposal, other_information, price,
 *   reimbursement, smr, asmr, stock.
 * These are real cleaner codes (some, like price/stock, are dropped before
 * rendering), but production grouping intentionally has no dedicated bucket
 * for them, so they must stay visible in this table rather than vanish.
 *
 * Production-only code:
 * - `other` is not a HEADING_CODES entry; it is the fallback
 *   `sectionCodeForHeading` returns for unmapped headings. It is always
 *   allowed and is the target of the fall-through list above.
 *
 * The check fails (exit 1) when:
 * - a cleaning-lab code has no entry in CLEANING_TO_PRODUCTION,
 * - the mapping names a cleaning-lab code that no longer exists,
 * - a production HEADING_CODES code is not a target of the mapping
 *   (other than the `other` fallback), or
 * - a mapping target is not a production HEADING_CODES code.
 * Adding a code on either side therefore forces a conscious decision here.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sectionsPy = join(root, "tooling/cleaning-lab/pipeline/sections.py");
const chunkTs = join(root, "packages/modules/src/retrieval/chunk.ts");

/** cleaning-lab code -> production chunker code (see header decisions). */
const CLEANING_TO_PRODUCTION = {
  // identity
  indications: "indications",
  dosage: "dosage",
  contraindications: "contraindications",
  interactions: "interactions",
  warnings: "warnings",
  pregnancy: "pregnancy",
  adverse_effects: "adverse_effects",
  overdose: "overdose",
  pharmacodynamics: "pharmacodynamics",
  pharmacokinetics: "pharmacokinetics",
  pharmacology: "pharmacology",
  composition: "composition",
  denomination: "denomination",
  nomenclature_registered: "nomenclature_registered",
  nomenclature_non_renewed: "nomenclature_non_renewed",
  nomenclature_withdrawn: "nomenclature_withdrawn",
  storage: "storage",
  package: "package",
  excipients: "excipients",
  patient_information: "patient_information",
  revision: "revision",
  pharmaceutical_data: "pharmaceutical_data",
  // deliberate folds
  administrative_data: "administrative",
  marketing_authorization: "administrative",
  authorization_number: "administrative",
  first_authorization: "administrative",
  shelf_life: "storage",
  clinical_pharmacology: "pharmacology",
  patient_counseling: "patient_information",
  // deliberate fall-through to the production fallback
  driving: "other",
  preclinical: "other",
  clinical_studies: "other",
  clinical_data: "other",
  dosage_forms: "other",
  description: "other",
  incompatibilities: "other",
  disposal: "other",
  other_information: "other",
  price: "other",
  reimbursement: "other",
  smr: "other",
  asmr: "other",
  stock: "other",
};

/** Production codes that need no mapping target (the fallback). */
const PRODUCTION_FALLBACK_CODES = new Set(["other"]);

function cleaningCodes(source) {
  const codes = new Set();
  for (const match of source.matchAll(/SectionDef\(\s*"([a-z0-9_]+)"/g)) {
    codes.add(match[1]);
  }
  return codes;
}

function productionCodes(source) {
  const start = source.indexOf("HEADING_CODES");
  if (start < 0) throw new Error("HEADING_CODES not found in chunk.ts");
  const block = source.slice(start, source.indexOf("];", start));
  const codes = new Set();
  // Entries start at two-space indent in chunk.ts, either on one line
  // (`  ["interactions", [` or split (`  [\n    "contraindications",`).
  // Keyword arrays are indented deeper and must not be read as codes.
  for (const match of block.matchAll(/^ {2}\[\s*"([a-z0-9_]+)"/gm)) {
    codes.add(match[1]);
  }
  return codes;
}

function reportDrift(label, codes) {
  if (codes.length === 0) return 0;
  console.error(`${label}: ${codes.join(", ")}`);
  return codes.length;
}

const cleaning = cleaningCodes(readFileSync(sectionsPy, "utf8"));
const production = productionCodes(readFileSync(chunkTs, "utf8"));
const mappedCleaning = new Set(Object.keys(CLEANING_TO_PRODUCTION));
const mappedProduction = new Set(
  Object.values(CLEANING_TO_PRODUCTION).filter((code) => !PRODUCTION_FALLBACK_CODES.has(code)),
);

let failures = 0;
failures += reportDrift(
  "cleaning-lab codes without a mapping in this script",
  [...cleaning].filter((code) => !mappedCleaning.has(code)).sort(),
);
failures += reportDrift(
  "mapping entries for cleaning-lab codes that no longer exist",
  [...mappedCleaning].filter((code) => !cleaning.has(code)).sort(),
);
failures += reportDrift(
  "production HEADING_CODES codes without a mapping target",
  [...production].filter((code) => !mappedProduction.has(code)).sort(),
);
failures += reportDrift(
  "mapping targets that are not production HEADING_CODES codes",
  [...mappedProduction].filter((code) => !production.has(code)).sort(),
);

if (failures > 0) {
  console.error(
    "Section taxonomy parity FAILED: unmapped drift between sections.py and chunk.ts HEADING_CODES.",
  );
  console.error(
    "Update CLEANING_TO_PRODUCTION in scripts/check-section-taxonomy-parity.mjs deliberately.",
  );
  process.exit(1);
}

console.log(
  `Section taxonomy parity OK: ${cleaning.size} cleaning-lab codes, ` +
    `${production.size} production codes (${PRODUCTION_FALLBACK_CODES.size} fallback).`,
);
