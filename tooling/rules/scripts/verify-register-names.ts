/**
 * Read-only verification of the register-name fixture.
 *
 *   bun run names:verify
 *   bun run names:verify -- --artifact <path>
 *
 * The verifier never writes and never imports the resolver under test. It
 * rebuilds every expected id set from register fields with its own lookup and
 * grouping rules, so a resolver or generator bug cannot hide by reusing the
 * implementation that produced the dataset. It checks:
 *
 * - the artifact identity (canonical buildId and raw sha256) against the
 *   manifest, plus the dataset and equivalence file hashes;
 * - the case inventory: ids, categories, counts, unique queries;
 * - every expected id against the artifact, and the expected verdict;
 * - every expected group label against the entity labels;
 * - every equivalence sample against an independent substance + dosage + form
 *   closure.
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import {
  compact,
  fold,
  loadArtifact,
  normalizeStrengthText,
  strengthTokens,
  type Artifact,
  type ArtifactNode,
} from "./lib/name-fixture";

const DEFAULT_ARTIFACT = "tooling/cleaning-lab/output/registry-graph/registry-graph.json";
const DEFAULT_DATASET = "tooling/rules/eval/names/names.jsonl";
const DEFAULT_EQUIVALENCE = "tooling/rules/eval/names/equivalence.json";
const DEFAULT_MANIFEST = "tooling/rules/eval/names/manifest.json";

const CATEGORIES = [
  "brand_exact",
  "brand_variant",
  "brand_understated",
  "dci_exact",
  "dci_salt",
  "dossier_combination",
  "atc_code",
  "registration",
  "typo",
  "ambiguous_conflict",
  "not_found",
] as const;

type Category = (typeof CATEGORIES)[number];

interface Options {
  readonly artifact: string;
  readonly dataset: string;
  readonly equivalence: string;
  readonly manifest: string;
  readonly json: boolean;
  readonly help: boolean;
}

interface RegisterProduct {
  readonly id: string;
  readonly brand: string;
  readonly dosage: string;
  readonly form: string;
  readonly dci: string;
  readonly registrationNumber: string;
}

interface NameCase {
  readonly case_id: string;
  readonly category: Category;
  readonly query: string;
  readonly lookup: Record<string, unknown>;
  readonly expect_verdict: string;
  readonly expected_ids: readonly string[];
  readonly expected_groups: readonly { readonly kind: string; readonly label: string }[];
  readonly expect_all_ids: boolean;
}

interface Derived {
  readonly ids: readonly string[];
  readonly groups: readonly string[];
  readonly verdict: "resolved" | "ambiguous" | "not_found";
  readonly allIds: boolean;
}

interface Problem {
  readonly where: string;
  readonly message: string;
}

function parseArgs(argv: readonly string[]): Options {
  const options = {
    artifact: DEFAULT_ARTIFACT,
    dataset: DEFAULT_DATASET,
    equivalence: DEFAULT_EQUIVALENCE,
    manifest: DEFAULT_MANIFEST,
    json: false,
    help: false,
  };
  const valueAt = (index: number, flag: string): string => {
    const value = argv[index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    if (arg === "--artifact") options.artifact = valueAt((index += 1), arg);
    else if (arg === "--dataset") options.dataset = valueAt((index += 1), arg);
    else if (arg === "--equivalence") options.equivalence = valueAt((index += 1), arg);
    else if (arg === "--manifest") options.manifest = valueAt((index += 1), arg);
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function usage(): string {
  return [
    "Verify the register-name fixture against a registry graph artifact.",
    "",
    "Usage:",
    "  bun run names:verify [options]",
    "",
    "Options:",
    `  --artifact <path>     registry-graph.json (default: ${DEFAULT_ARTIFACT})`,
    `  --dataset <path>      names.jsonl (default: ${DEFAULT_DATASET})`,
    `  --equivalence <path>  equivalence.json (default: ${DEFAULT_EQUIVALENCE})`,
    `  --manifest <path>     manifest.json (default: ${DEFAULT_MANIFEST})`,
    "  --json                print the report instead of the summary",
    "  --help                show this text",
  ].join("\n");
}

function requiredString(value: unknown, context: string): string {
  if (typeof value !== "string") throw new Error(`${context} must be a string`);
  return value;
}

function textProperty(node: ArtifactNode, key: string): string {
  const value = node.properties[key];
  return typeof value === "string" ? value.trim() : "";
}

function orderedProducts(artifact: Artifact): readonly RegisterProduct[] {
  return artifact.nodes
    .filter(
      (node) =>
        node.label === "MedicinalProduct" &&
        node.properties.inScope === true &&
        node.properties.registrationStatus === "registered",
    )
    .map((node) => ({
      id: node.id,
      brand: textProperty(node, "brand"),
      dosage: textProperty(node, "dosage"),
      form: textProperty(node, "form"),
      dci: textProperty(node, "dci"),
      registrationNumber: textProperty(node, "registrationNumber"),
    }))
    .filter((product) => product.brand.length > 0);
}

function substanceLabel(node: ArtifactNode): string {
  return textProperty(node, "dci") || textProperty(node, "label");
}

function dossierLabel(node: ArtifactNode): string {
  return textProperty(node, "label");
}

function classCode(node: ArtifactNode): string {
  return textProperty(node, "code");
}

function strengthPrefixMatches(dosage: string, query: string): boolean {
  const queryTokens = strengthTokens(query);
  if (queryTokens.length === 0) {
    return normalizeStrengthText(dosage) === normalizeStrengthText(query);
  }
  const entryTokens = strengthTokens(dosage);
  return (
    entryTokens.length >= queryTokens.length &&
    queryTokens.every((token, index) => entryTokens[index] === token)
  );
}

/**
 * Independent base-substance key. The list is deliberately short: it covers the
 * salt and hydrate words the fixture samples use, without importing the
 * resolver's table.
 */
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

const CONNECTORS: ReadonlySet<string> = new Set(["de", "du", "des", "d", "e"]);

const SUBSTANCE_SYNONYMS: Readonly<Record<string, string>> = {
  clavulanate: "acide clavulanique",
  "clavulanate de potassium": "acide clavulanique",
  "clavulanate potassique": "acide clavulanique",
};

function substanceKey(value: string): string {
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
  while (
    words.length > 1 &&
    (SALT_WORDS.has(words[words.length - 1]!) || CONNECTORS.has(words[words.length - 1]!))
  ) {
    words.pop();
  }
  const key = words.join(" ");
  return SUBSTANCE_SYNONYMS[key] ?? key;
}

function substanceKeySet(value: string): readonly string[] {
  const keys = new Set<string>();
  for (const part of value.split(/\s*(?:\/|\+|;|,|\bet\b|\band\b)\s*/iu)) {
    const key = substanceKey(part);
    if (key) keys.add(key);
  }
  return [...keys].sort();
}

/**
 * Independent pharmaceutical-form canonicaliser. The longest matching phrase
 * wins, so `POUDRE POUR SOLUTION BUVABLE EN SACHET DOSE` is a powder, not a
 * sachet or a plain solution.
 */
const FORM_RULES: readonly { readonly key: string; readonly patterns: readonly string[] }[] = [
  {
    key: "comprime_pellicule_secable",
    patterns: ["comprime pellicule secable", "comp pelli sec", "comprimes pellicules secables"],
  },
  {
    key: "comprime_pellicule",
    patterns: ["comprime pellicule", "comp pelli", "comprimes pellicules"],
  },
  { key: "comprime_secable", patterns: ["comprime secable", "comp sec", "comprimes secables"] },
  { key: "comprime_lp", patterns: ["comprime lp", "comprime liberation prolongee", "comp lp"] },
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

function formKey(value: string): string {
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

function groupKey(product: RegisterProduct): string {
  return [
    substanceKeySet(product.dci).join("+"),
    normalizeStrengthText(product.dosage),
    formKey(product.form),
  ].join("|");
}

function productMatchesLookup(
  product: RegisterProduct,
  brands: ReadonlySet<string>,
  strength: string | undefined,
  form: string | undefined,
): boolean {
  if (!brands.has(compact(product.brand))) return false;
  if (strength !== undefined && !strengthPrefixMatches(product.dosage, strength)) return false;
  if (form !== undefined && compact(product.form) !== compact(form)) return false;
  return true;
}

function derive(category: Category, lookup: Record<string, unknown>, artifact: Artifact): Derived {
  const products = orderedProducts(artifact);

  if (category === "not_found") {
    return { ids: [], groups: [], verdict: "not_found", allIds: false };
  }

  if (category === "dci_exact" || category === "dossier_combination") {
    const label = requiredString(lookup.label, `${category}.label`);
    const substances =
      category === "dci_exact"
        ? artifact.nodes
            .filter((node) => node.label === "Substance")
            .map((node) => ({ id: node.id, label: substanceLabel(node) }))
            .filter((entity) => fold(entity.label) === fold(label))
        : [];
    const dossiers = artifact.nodes
      .filter((node) => node.label === "MedicineGroup")
      .map((node) => ({ id: node.id, label: dossierLabel(node) }))
      .filter((entity) => fold(entity.label) === fold(label));
    const entities = [...substances, ...dossiers];
    return {
      ids: entities.map((entity) => entity.id).sort(),
      groups: entities.map((entity) => entity.label),
      verdict:
        entities.length === 0 ? "not_found" : entities.length === 1 ? "resolved" : "ambiguous",
      allIds: true,
    };
  }

  if (category === "dci_salt") {
    const tokens = Array.isArray(lookup.tokens)
      ? lookup.tokens.map((token) => requiredString(token, "dci_salt.tokens"))
      : [];
    const substances = artifact.nodes
      .filter((node) => node.label === "Substance")
      .map((node) => ({ id: node.id, label: substanceLabel(node) }))
      .filter((entity) => tokens.every((token) => compact(entity.label).includes(compact(token))));
    const family = artifact.nodes
      .filter((node) => node.label === "Substance")
      .map((node) => substanceLabel(node))
      .filter((label) => compact(label).includes(compact(tokens[0] ?? "")));
    if (family.length < 2) {
      throw new Error(`dci_salt ${tokens.join(" ")} has only one base-substance family row`);
    }
    return {
      ids: substances.map((entity) => entity.id).sort(),
      groups: [],
      verdict:
        substances.length === 0 ? "not_found" : substances.length === 1 ? "resolved" : "ambiguous",
      allIds: false,
    };
  }

  if (category === "atc_code") {
    const code = requiredString(lookup.code, "atc_code.code");
    const classes = artifact.nodes
      .filter((node) => node.label === "TherapeuticClass" && classCode(node) === code)
      .map((node) => ({ id: node.id, label: code }));
    return {
      ids: classes.map((entity) => entity.id).sort(),
      groups: classes.map((entity) => entity.label),
      verdict: classes.length === 0 ? "not_found" : classes.length === 1 ? "resolved" : "ambiguous",
      allIds: true,
    };
  }

  if (category === "registration") {
    const number = requiredString(lookup.number, "registration.number");
    const matched = products.filter((product) => fold(product.registrationNumber) === fold(number));
    return {
      ids: matched.map((product) => product.id).sort(),
      groups: [...new Set(matched.map((product) => product.brand))],
      verdict: matched.length === 0 ? "not_found" : matched.length === 1 ? "resolved" : "ambiguous",
      allIds: true,
    };
  }

  // Brand, typo and ambiguity rows all resolve to products of one or more brands.
  const brands = new Set<string>();
  if (typeof lookup.brand === "string") brands.add(compact(lookup.brand));
  if (Array.isArray(lookup.brands)) {
    for (const brand of lookup.brands) brands.add(compact(requiredString(brand, "brands[]")));
  }
  if (brands.size === 0) throw new Error(`${category}: lookup has no brand`);
  const strength = typeof lookup.strength === "string" ? lookup.strength : undefined;
  const form = typeof lookup.form === "string" ? lookup.form : undefined;
  const matched = products.filter((product) =>
    productMatchesLookup(product, brands, strength, form),
  );
  return {
    ids: matched.map((product) => product.id).sort(),
    groups: [...new Set(matched.map((product) => product.brand))],
    verdict: matched.length === 0 ? "not_found" : matched.length === 1 ? "resolved" : "ambiguous",
    allIds: true,
  };
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function readCases(text: string, problems: Problem[]): readonly NameCase[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line, index) => {
      let record: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          throw new Error("line is not an object");
        }
        record = parsed as Record<string, unknown>;
      } catch (error) {
        problems.push({
          where: `names.jsonl:${index + 1}`,
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      const category = requiredString(record.category, `names.jsonl:${index + 1} category`);
      if (!(CATEGORIES as readonly string[]).includes(category)) {
        problems.push({
          where: `names.jsonl:${index + 1}`,
          message: `unknown category ${category}`,
        });
      }
      return {
        case_id: requiredString(record.case_id, `names.jsonl:${index + 1} case_id`),
        category: category as Category,
        query: requiredString(record.query, `names.jsonl:${index + 1} query`),
        lookup:
          typeof record.lookup === "object" && record.lookup !== null
            ? (record.lookup as Record<string, unknown>)
            : {},
        expect_verdict: requiredString(record.expect_verdict, `names.jsonl:${index + 1} verdict`),
        expected_ids: Array.isArray(record.expected_ids)
          ? record.expected_ids.map((value) => requiredString(value, "expected_ids[]"))
          : [],
        expected_groups: Array.isArray(record.expected_groups)
          ? record.expected_groups.map((value) => {
              if (typeof value !== "object" || value === null) {
                throw new Error(`names.jsonl:${index + 1} expected_groups[] must be objects`);
              }
              const group = value as Record<string, unknown>;
              return {
                kind: requiredString(group.kind, "expected_groups[].kind"),
                label: requiredString(group.label, "expected_groups[].label"),
              };
            })
          : [],
        expect_all_ids: record.expect_all_ids === true,
      };
    });
}

function main(): void {
  void mainAsync().catch((error: unknown) => {
    console.error(
      `name fixture verification failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}

async function mainAsync(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const [artifactText, datasetText, equivalenceText, manifestText] = await Promise.all([
    readFile(options.artifact, "utf8"),
    readFile(options.dataset, "utf8"),
    readFile(options.equivalence, "utf8"),
    readFile(options.manifest, "utf8"),
  ]);
  const artifact = loadArtifact(artifactText);
  const manifest = JSON.parse(manifestText) as Record<string, unknown>;
  const problems: Problem[] = [];

  const artifactRecord = manifest.artifact as Record<string, unknown> | undefined;
  if (artifactRecord?.build_id !== artifact.buildId) {
    problems.push({
      where: "manifest.artifact.build_id",
      message: `${String(artifactRecord?.build_id)} does not match ${artifact.buildId}`,
    });
  }
  if (artifactRecord?.artifact_sha256 !== artifact.sha256) {
    problems.push({
      where: "manifest.artifact.artifact_sha256",
      message: `${String(artifactRecord?.artifact_sha256)} does not match ${artifact.sha256}`,
    });
  }

  const datasetHash = createHash("sha256").update(datasetText, "utf8").digest("hex");
  const datasetRecord = manifest.dataset as Record<string, unknown> | undefined;
  if (datasetRecord?.sha256 !== datasetHash) {
    problems.push({
      where: "manifest.dataset.sha256",
      message: `${String(datasetRecord?.sha256)} does not match ${datasetHash}`,
    });
  }

  const equivalenceHash = createHash("sha256").update(equivalenceText, "utf8").digest("hex");
  const equivalenceRecord = manifest.equivalence as Record<string, unknown> | undefined;
  if (equivalenceRecord?.sha256 !== equivalenceHash) {
    problems.push({
      where: "manifest.equivalence.sha256",
      message: `${String(equivalenceRecord?.sha256)} does not match ${equivalenceHash}`,
    });
  }

  const cases = readCases(datasetText, problems);
  if (datasetRecord?.cases !== cases.length) {
    problems.push({
      where: "manifest.dataset.cases",
      message: `${String(datasetRecord?.cases)} does not match ${cases.length}`,
    });
  }

  const counts = new Map<string, number>();
  for (const item of cases) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  const declaredCounts = (datasetRecord?.categories ?? {}) as Record<string, unknown>;
  for (const category of CATEGORIES) {
    if ((declaredCounts[category] ?? 0) !== (counts.get(category) ?? 0)) {
      problems.push({
        where: `manifest.dataset.categories.${category}`,
        message: `${String(declaredCounts[category] ?? 0)} does not match ${counts.get(category) ?? 0}`,
      });
    }
  }

  const queries = new Set<string>();
  const ids = new Set<string>();
  for (const item of cases) {
    if (ids.has(item.case_id)) {
      problems.push({ where: item.case_id, message: "duplicate case id" });
    }
    ids.add(item.case_id);
    if (!/^NM-\d{2}$/u.test(item.case_id)) {
      problems.push({ where: item.case_id, message: "case id must look like NM-01" });
    }
    const foldedQuery = fold(item.query);
    if (queries.has(foldedQuery)) {
      problems.push({ where: item.case_id, message: `duplicate query ${item.query}` });
    }
    queries.add(foldedQuery);

    let derived: Derived;
    try {
      derived = derive(item.category, item.lookup, artifact);
    } catch (error) {
      problems.push({
        where: item.case_id,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    if (!sameSet(item.expected_ids, derived.ids)) {
      problems.push({
        where: item.case_id,
        message: `expected ids ${item.expected_ids.length} differ from derived ${derived.ids.length}`,
      });
    }
    if (item.expect_verdict !== derived.verdict) {
      problems.push({
        where: item.case_id,
        message: `expected verdict ${item.expect_verdict} but derived ${derived.verdict}`,
      });
    }
    if (item.expect_all_ids !== derived.allIds) {
      problems.push({
        where: item.case_id,
        message: `expect_all_ids ${String(item.expect_all_ids)} but derived ${String(derived.allIds)}`,
      });
    }
    if (derived.groups.length > 0) {
      const declared = item.expected_groups.map((group) => group.label);
      if (!sameSet(declared, derived.groups)) {
        problems.push({
          where: item.case_id,
          message: `expected group labels ${declared.length} differ from derived ${derived.groups.length}`,
        });
      }
    }

    const artifactIds = new Set(artifact.nodes.map((node) => node.id));
    for (const id of item.expected_ids) {
      if (!artifactIds.has(id)) {
        problems.push({ where: item.case_id, message: `expected id ${id} is not in the artifact` });
      }
    }
  }

  const equivalence = JSON.parse(equivalenceText) as {
    dataset_id?: string;
    samples?: readonly {
      product_id?: string;
      group_key?: string;
      expected_ids?: readonly string[];
    }[];
  };
  const samples = equivalence.samples ?? [];
  if (equivalenceRecord?.samples !== samples.length) {
    problems.push({
      where: "manifest.equivalence.samples",
      message: `${String(equivalenceRecord?.samples)} does not match ${samples.length}`,
    });
  }

  const products = orderedProducts(artifact);
  const groups = new Map<string, string[]>();
  for (const product of products) {
    const key = groupKey(product);
    const members = groups.get(key) ?? [];
    members.push(product.id);
    groups.set(key, members);
  }

  for (const sample of samples) {
    const productId = requiredString(sample.product_id, "equivalence.product_id");
    const product = products.find((entry) => entry.id === productId);
    if (!product) {
      problems.push({ where: productId, message: "sample product is not a registered product" });
      continue;
    }
    const expectedKey = groupKey(product);
    if (sample.group_key !== expectedKey) {
      problems.push({
        where: productId,
        message: `group key ${String(sample.group_key)} does not match derived ${expectedKey}`,
      });
    }
    const expected = groups.get(expectedKey) ?? [];
    if (!sameSet(sample.expected_ids ?? [], expected)) {
      problems.push({
        where: productId,
        message: `equivalence set ${(sample.expected_ids ?? []).length} differs from derived ${expected.length}`,
      });
    }
  }

  const summary = {
    artifact: {
      build_id: artifact.buildId,
      sha256: artifact.sha256,
      nodes: artifact.nodes.length,
      products: products.length,
    },
    dataset: {
      sha256: datasetHash,
      cases: cases.length,
      categories: Object.fromEntries([...counts.entries()].sort()),
    },
    equivalence: {
      sha256: equivalenceHash,
      samples: samples.length,
      groups: groups.size,
      multiProductGroups: [...groups.values()].filter((members) => members.length > 1).length,
    },
    problems,
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(
      `artifact ${artifact.buildId} sha256 ${artifact.sha256}\n` +
        `dataset ${datasetHash} cases ${cases.length}\n` +
        `equivalence ${equivalenceHash} samples ${samples.length} groups ${groups.size} multi ${summary.equivalence.multiProductGroups}\n`,
    );
    for (const [category, count] of Object.entries(summary.dataset.categories)) {
      process.stdout.write(`  ${category}: ${count}\n`);
    }
    if (problems.length === 0) {
      process.stdout.write("ok: every expected set matches the artifact\n");
    } else {
      process.stdout.write(`FAILED: ${problems.length} problem(s)\n`);
      for (const problem of problems) {
        process.stdout.write(`  ${problem.where}: ${problem.message}\n`);
      }
    }
  }

  if (problems.length > 0) process.exitCode = 1;
}

main();
