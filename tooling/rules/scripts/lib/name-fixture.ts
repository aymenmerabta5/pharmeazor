/**
 * Independent readers and keys for the register-name fixture.
 *
 * The verifier and the dataset generator use these helpers. They deliberately
 * do not import the resolver under test; the only shared code is this fixture
 * toolbox, which has its own fold, strength, salt and form rules. The measurement
 * worker compares the resolver against the fixture produced here.
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export interface ArtifactNode {
  readonly id: string;
  readonly label: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface Artifact {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly sha256: string;
  readonly nodes: readonly ArtifactNode[];
}

export interface RegisterProduct {
  readonly id: string;
  readonly brand: string;
  readonly dosage: string;
  readonly form: string;
  readonly dci: string;
  readonly registrationNumber: string;
}

export interface NamedEntity {
  readonly id: string;
  readonly label: string;
}

export interface RegisterClass extends NamedEntity {
  readonly code: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${context} must be an object`);
  return value;
}

export function requireString(value: unknown, context: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${context} must be a non-empty string`);
  }
  return value;
}

export function textProperty(properties: Readonly<Record<string, unknown>>, key: string): string {
  const value = properties[key];
  return typeof value === "string" ? value.trim() : "";
}

export function nodeId(node: ArtifactNode): string {
  return node.id;
}

export function loadArtifact(rawText: string): Artifact {
  const root = requireRecord(JSON.parse(rawText), "artifact");
  const schemaVersion = requireString(root.schemaVersion, "artifact.schemaVersion");
  const declared = requireString(root.buildId, "artifact.buildId");
  const rawNodes = root.nodes;
  if (!Array.isArray(rawNodes)) throw new Error("artifact.nodes must be an array");
  const nodes = rawNodes.map((value, index) => {
    const record = requireRecord(value, `artifact.nodes[${index}]`);
    return {
      id: requireString(record.id, `artifact.nodes[${index}].id`),
      label: requireString(record.label, `artifact.nodes[${index}].label`),
      properties: requireRecord(record.properties, `artifact.nodes[${index}].properties`),
    };
  });
  const rawEdges = root.edges;
  if (!Array.isArray(rawEdges)) throw new Error("artifact.edges must be an array");
  const canonical = JSON.stringify({ schemaVersion, nodes, edges: rawEdges });
  const computed = createHash("sha256").update(canonical, "utf8").digest("hex");
  if (computed !== declared) {
    throw new Error(`artifact buildId mismatch: declared ${declared}, computed ${computed}`);
  }
  return {
    schemaVersion,
    buildId: declared,
    sha256: createHash("sha256").update(rawText, "utf8").digest("hex"),
    nodes,
  };
}

export async function readArtifact(path: string): Promise<Artifact> {
  return loadArtifact(await readFile(path, "utf8"));
}

/** Lowercase, accent-stripped, whitespace-collapsed fold. */
export function fold(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Fold with every non-letter/non-digit removed. */
export function compact(value: string): string {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

const STRENGTH_PATTERN =
  /\d+(?:[.,]\d+)?\s*(?:mcg|mui|miu|mg|ml|cl|kg|ui|iu|µg|ug|g|l|%)(?:\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?(?:mcg|mui|miu|mg|ml|cl|kg|ui|iu|µg|ug|g|l|%))*/giu;

export function normalizeStrengthText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toUpperCase()
    .replace(/[µμ]/g, "U")
    .replace(/,/g, ".")
    .replace(/\s+/g, "")
    .trim();
}

export function strengthTokens(value: string): readonly string[] {
  return [...value.matchAll(STRENGTH_PATTERN)].map((match) => normalizeStrengthText(match[0]));
}

/**
 * A query strength needs the same leading tokens; a trailing token in the
 * register dose (`500MG/30MG`) is not a conflict when the caller wrote only
 * `500MG`.
 */
export function strengthPrefixMatches(entryDosage: string, queryStrength: string): boolean {
  const queryTokens = strengthTokens(queryStrength);
  if (queryTokens.length === 0) {
    return normalizeStrengthText(entryDosage) === normalizeStrengthText(queryStrength);
  }
  const entryTokens = strengthTokens(entryDosage);
  if (entryTokens.length < queryTokens.length) return false;
  return queryTokens.every((token, index) => entryTokens[index] === token);
}

export function formMatches(entryForm: string, queryForm: string): boolean {
  return compact(entryForm) === compact(queryForm);
}

const SALT_WORDS: ReadonlySet<string> = new Set([
  "dichlorhydrate",
  "chlorhydrate",
  "hydrochloride",
  "dihydrochloride",
  "bromhydrate",
  "hydrobromide",
  "sodium",
  "sodique",
  "potassium",
  "potassique",
  "calcium",
  "calcique",
  "magnesium",
  "magnesien",
  "maleate",
  "maleique",
  "tartrate",
  "citrate",
  "mesylate",
  "mesilate",
  "besylate",
  "besilate",
  "fumarate",
  "succinate",
  "phosphate",
  "sulfate",
  "sulphate",
  "acetate",
  "hydrate",
  "hydratee",
  "monohydrate",
  "monohydratee",
  "dihydrate",
  "dihydratee",
  "trihydrate",
  "trihydratee",
  "sesquihydrate",
  "sesquihydratee",
  "hemihydrate",
  "hemihydratee",
  "decahydrate",
  "anhydre",
  "anhydrous",
  "base",
  "sel",
  "axetil",
  "arginine",
  "erbumine",
  "butylamine",
  "ter",
  "tert",
  "trometamol",
  "tromethamine",
  "micronisee",
  "micronise",
  "micronized",
]);

const TRAILING_CONNECTORS: ReadonlySet<string> = new Set(["de", "du", "des", "d", "e"]);

const SUBSTANCE_SYNONYMS: Readonly<Record<string, string>> = {
  clavulanate: "acide clavulanique",
  "clavulanate de potassium": "acide clavulanique",
  "clavulanate potassique": "acide clavulanique",
};

/**
 * Independent base-substance key: drop a salt explanation, parentheses, a
 * leading salt, and trailing salt/hydrate connectors.
 */
export function baseSubstanceKey(value: string): string {
  let folded = fold(value)
    .replace(/\([^)]*\)/gu, " ")
    .replace(/\*/gu, " ")
    .replace(/^[\s,;:./+-]+|[\s,;:./+-]+$/gu, "");
  folded = folded.replace(
    /^(?:dichlorhydrate|chlorhydrate|bromhydrate|sulfate|sulphate|phosphate|maleate|tartrate|citrate|mesylate|besylate|fumarate|succinate)\s+(?:de\s+|d[' ]\s*)?/u,
    "",
  );
  folded = folded.split(/\b(?:exprime(?:e)? en|sous forme(?: de)?)\b/u)[0] ?? folded;
  const words = folded
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1) {
    const last = words[words.length - 1]!;
    if (!SALT_WORDS.has(last) && !TRAILING_CONNECTORS.has(last)) break;
    words.pop();
  }
  const key = words.join(" ");
  return SUBSTANCE_SYNONYMS[key] ?? key;
}

export function splitSubstanceParts(value: string): readonly string[] {
  return value
    .split(/\s*(?:\/|\+|;|,|\bet\b|\band\b)\s*/iu)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function substanceKeySet(value: string): readonly string[] {
  const keys = new Set<string>();
  for (const part of splitSubstanceParts(value)) {
    const key = baseSubstanceKey(part);
    if (key) keys.add(key);
  }
  return [...keys].sort();
}

interface FormRule {
  readonly key: string;
  readonly patterns: readonly string[];
}

const FORM_RULES: readonly FormRule[] = [
  {
    key: "comprime_pellicule_secable",
    patterns: ["comprime pellicule secable", "comp pelli sec", "comprimes pellicules secables"],
  },
  {
    key: "comprime_pellicule",
    patterns: ["comprime pellicule", "comp pelli", "comprimes pellicules"],
  },
  {
    key: "comprime_secable",
    patterns: ["comprime secable", "comp sec", "comprimes secables"],
  },
  {
    key: "comprime_lp",
    patterns: ["comprime lp", "comprime liberation prolongee", "comp lp"],
  },
  { key: "comprime", patterns: ["comprime", "comp", "comprimes", "tablet", "tablets"] },
  { key: "gelule", patterns: ["gelule", "gles", "gelules", "capsule", "capsules"] },
  {
    key: "suspension_buvable",
    patterns: ["suspension buvable", "susp buv", "suspension orale"],
  },
  { key: "solution_buvable", patterns: ["solution buvable", "sol buv", "solution orale"] },
  {
    key: "solution_injectable",
    patterns: ["solution injectable", "sol inj", "injectable", "injection"],
  },
  {
    key: "poudre_solution_buvable",
    patterns: ["poudre pour solution buvable", "pdre p sol buv", "poudre solution buvable"],
  },
  {
    key: "poudre_suspension_buvable",
    patterns: ["poudre pour suspension buvable", "pdre p susp buv", "poudre suspension buvable"],
  },
  { key: "suppositoire", patterns: ["suppositoire", "suppo", "suppositoires"] },
  { key: "creme", patterns: ["creme", "cream"] },
  { key: "pommade", patterns: ["pommade", "ointment"] },
  { key: "gel", patterns: ["gel dermique", "gel"] },
  { key: "collyre", patterns: ["collyre", "eye drops"] },
  { key: "ovule", patterns: ["ovule", "ovules"] },
  { key: "sirop", patterns: ["sirop", "syrup"] },
  { key: "granule", patterns: ["granule", "granules"] },
  { key: "sachet", patterns: ["sachet", "sachets"] },
  { key: "spray", patterns: ["spray", "aerosol"] },
  { key: "patch", patterns: ["patch", "dispositif transdermique"] },
  {
    key: "solution_perfusion",
    patterns: ["solution pour perfusion", "sol perfusion", "perfusion"],
  },
];

export function formKey(value: string): string {
  const folded = fold(value)
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  let best: { key: string; length: number } | null = null;
  for (const rule of FORM_RULES) {
    for (const pattern of rule.patterns) {
      if (!folded.includes(pattern)) continue;
      if (best === null || pattern.length > best.length)
        best = { key: rule.key, length: pattern.length };
    }
  }
  if (best !== null) return best.key;
  return folded.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "") || "unknown";
}

export function registeredProducts(artifact: Artifact): readonly RegisterProduct[] {
  return artifact.nodes
    .filter(
      (node) =>
        node.label === "MedicinalProduct" &&
        node.properties.inScope === true &&
        node.properties.registrationStatus === "registered",
    )
    .map((node) => ({
      id: node.id,
      brand: textProperty(node.properties, "brand"),
      dosage: textProperty(node.properties, "dosage"),
      form: textProperty(node.properties, "form"),
      dci: textProperty(node.properties, "dci"),
      registrationNumber: textProperty(node.properties, "registrationNumber"),
    }))
    .filter((product) => product.brand.length > 0);
}

export function substanceEntities(artifact: Artifact): readonly NamedEntity[] {
  return artifact.nodes
    .filter((node) => node.label === "Substance")
    .map((node) => ({
      id: node.id,
      label:
        textProperty(node.properties, "dci") || textProperty(node.properties, "label") || node.id,
    }))
    .filter((entity) => entity.label.length > 0);
}

export function dossierEntities(artifact: Artifact): readonly NamedEntity[] {
  return artifact.nodes
    .filter((node) => node.label === "MedicineGroup")
    .map((node) => ({ id: node.id, label: textProperty(node.properties, "label") || node.id }))
    .filter((entity) => entity.label.length > 0);
}

export function classEntities(artifact: Artifact): readonly RegisterClass[] {
  return artifact.nodes
    .filter((node) => node.label === "TherapeuticClass")
    .map((node) => ({
      id: node.id,
      code: textProperty(node.properties, "code"),
      label: textProperty(node.properties, "label") || textProperty(node.properties, "code"),
    }))
    .filter((entity) => entity.code.length > 0);
}

export function productGroupKey(product: RegisterProduct): string {
  return [
    substanceKeySet(product.dci).join("+"),
    normalizeStrengthText(product.dosage),
    formKey(product.form),
  ].join("|");
}

export function productsMatchingLookup(
  artifact: Artifact,
  lookup: {
    readonly brand?: string;
    readonly brands?: readonly string[];
    readonly strength?: string;
    readonly form?: string;
  },
): readonly RegisterProduct[] {
  const brands = new Set(
    (lookup.brands ?? (lookup.brand === undefined ? [] : [lookup.brand])).map(compact),
  );
  return registeredProducts(artifact).filter((product) => {
    if (!brands.has(compact(product.brand))) return false;
    if (lookup.strength !== undefined && !strengthPrefixMatches(product.dosage, lookup.strength)) {
      return false;
    }
    if (lookup.form !== undefined && !formMatches(product.form, lookup.form)) return false;
    return true;
  });
}

export function chunkHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
