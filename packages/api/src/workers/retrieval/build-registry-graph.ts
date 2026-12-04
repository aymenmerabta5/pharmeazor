/**
 * Build the deterministic registry graph artifact.
 *
 *   bun run retrieval:graph:build
 *   bun run retrieval:graph:build -- --dry-run
 *   bun run retrieval:graph:build -- --all-products
 *
 * Input is the Postgres register (`retrieval_products`), the indexed documents
 * (`retrieval_documents`), the collection lab's medicine map and the source
 * registry. The output is one JSON artifact with a content hash. No model, no
 * embedding and no network access: the same inputs always produce the same
 * graph, which is what makes it reviewable.
 *
 * This is a projection, not a second source of truth. Rebuilding it never
 * changes a register fact.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "@repo/database";
import {
  GRAPH_SCHEMA_VERSION,
  buildRegistryGraph,
  deriveProductMedicineMemberships,
  deriveRegistryMedicines,
  registrationLookupKey,
  validateGraphBatch,
  type RegistryDocumentInput,
  type RegistryProductInput,
  type RegistrySourceInput,
} from "@repo/modules/retrieval";

import { parseCsv } from "./provenance";

const DEFAULT_NAME_MAP = "tooling/retrieval-lab/data/metadata/name_map.csv";
const DEFAULT_SOURCES = "tooling/retrieval-lab/data/metadata/sources.csv";
const DEFAULT_OUT = "tooling/cleaning-lab/output/registry-graph";

interface Options {
  readonly nameMap: string;
  readonly sources: string;
  readonly out: string;
  readonly dryRun: boolean;
  readonly allProducts: boolean;
  readonly help: boolean;
}

interface ProductRow extends Record<string, unknown> {
  product_key: string;
  registration_number: string;
  registration_norm: string;
  brand: string;
  brand_norm: string;
  dci: string | null;
  dci_norm: string | null;
  dci_code: string | null;
  form: string | null;
  dosage: string | null;
  pack: string | null;
  schedule: string | null;
  holder: string | null;
  holder_country: string | null;
  product_type: string | null;
  registration_status: string;
  withdrawal_date: string | null;
  withdrawal_reason: string | null;
  shelf_life: string | null;
  observation: string | null;
  is_combination: boolean;
  in_scope: boolean;
  medicine_ids: string[] | null;
  sources: string[] | null;
}

interface DocumentRow extends Record<string, unknown> {
  artifact_id: string;
  document_id: string;
  source_id: string;
  title: string;
  language: string | null;
  document_type: string | null;
  publication_date: Date | string | null;
  medicine_ids: string[] | null;
}

function parseArgs(argv: readonly string[]): Options {
  let nameMap = DEFAULT_NAME_MAP;
  let sources = DEFAULT_SOURCES;
  let out = DEFAULT_OUT;
  let dryRun = false;
  let allProducts = false;
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--all-products") allProducts = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--name-map") {
      nameMap = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--sources") {
      sources = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--out") {
      out = argv[index + 1] ?? "";
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!nameMap || !sources || !out) throw new Error("A path argument is empty");
  return { nameMap, sources, out, dryRun, allProducts, help };
}

function helpText(): string {
  return `Build the deterministic registry graph artifact.

  --dry-run        validate and print the report; write nothing
  --all-products   include out-of-scope register rows (default: in_scope only)
  --name-map PATH  collection-lab medicine map (default: ${DEFAULT_NAME_MAP})
  --sources PATH   source registry (default: ${DEFAULT_SOURCES})
  --out PATH       artifact directory (default: ${DEFAULT_OUT})
  --help           show this text`;
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function isoDate(value: Date | string | null): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

async function readSources(path: string): Promise<RegistrySourceInput[]> {
  const [header, ...rows] = parseCsv(await readFile(path, "utf8"));
  if (!header) throw new Error(`Source registry is empty: ${path}`);
  const index = new Map(header.map((name, position) => [name.trim(), position]));
  for (const required of ["source_id", "source_name", "authority_level"]) {
    if (!index.has(required)) throw new Error(`Source registry is missing ${required}`);
  }
  const sources: RegistrySourceInput[] = [];
  for (const row of rows) {
    const sourceId = (row[index.get("source_id")!] ?? "").trim();
    if (!sourceId) continue;
    const authorityLevel = Number.parseInt((row[index.get("authority_level")!] ?? "").trim(), 10);
    if (!Number.isInteger(authorityLevel)) {
      throw new Error(`Source ${sourceId} has no integer authority_level`);
    }
    sources.push({
      sourceId,
      name: (row[index.get("source_name")!] ?? sourceId).trim(),
      authorityLevel,
      jurisdiction: text(row[index.get("jurisdiction")!]) ?? null,
    });
  }
  return sources;
}

function productInput(row: ProductRow): RegistryProductInput {
  return {
    productKey: row.product_key,
    registrationNumber: row.registration_number,
    registrationNorm: row.registration_norm,
    brand: row.brand,
    brandNorm: row.brand_norm,
    dci: text(row.dci),
    dciNorm: text(row.dci_norm),
    dciCode: text(row.dci_code),
    form: text(row.form),
    route: null,
    dosage: text(row.dosage),
    pack: text(row.pack),
    schedule: text(row.schedule),
    holder: text(row.holder),
    holderCountry: text(row.holder_country),
    productType: text(row.product_type),
    registrationStatus: row.registration_status,
    withdrawalDate: text(row.withdrawal_date),
    withdrawalReason: text(row.withdrawal_reason),
    shelfLife: text(row.shelf_life),
    observation: text(row.observation),
    isCombination: row.is_combination === true,
    inScope: row.in_scope === true,
    medicineIds: row.medicine_ids ?? [],
    sources: row.sources ?? [],
  };
}

function documentInput(row: DocumentRow): RegistryDocumentInput {
  return {
    artifactId: row.artifact_id,
    documentId: row.document_id,
    sourceId: row.source_id,
    title: row.title,
    language: text(row.language),
    documentType: text(row.document_type),
    publicationDate: isoDate(row.publication_date),
    medicineIds: row.medicine_ids ?? [],
  };
}

async function loadProducts(allProducts: boolean): Promise<RegistryProductInput[]> {
  const result = await db.execute<ProductRow>(sql`
    SELECT product_key, registration_number, registration_norm, brand, brand_norm,
           dci, dci_norm, dci_code, form, dosage, pack, schedule, holder, holder_country,
           product_type, registration_status, withdrawal_date, withdrawal_reason,
           shelf_life, observation, is_combination, in_scope, medicine_ids, sources
    FROM retrieval_products
    ${allProducts ? sql`` : sql`WHERE in_scope = true`}
    ORDER BY product_key
  `);
  return result.rows.map(productInput);
}

async function loadDocuments(): Promise<RegistryDocumentInput[]> {
  const result = await db.execute<DocumentRow>(sql`
    SELECT artifact_id, document_id, source_id, title, language, document_type,
           publication_date, medicine_ids
    FROM retrieval_documents
    ORDER BY artifact_id
  `);
  return result.rows.map(documentInput);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return;
  }

  const [sourceRows, products, documents, nameMapText] = await Promise.all([
    readSources(options.sources),
    loadProducts(options.allProducts),
    loadDocuments(),
    readFile(options.nameMap, "utf8"),
  ]);
  const [nameHeader, ...nameRows] = parseCsv(nameMapText);
  if (!nameHeader) throw new Error(`Medicine map is empty: ${options.nameMap}`);
  const medicines = deriveRegistryMedicines(nameHeader, nameRows);
  const memberships = deriveProductMedicineMemberships(nameHeader, nameRows);
  const knownMedicineIds = new Set(medicines.map((medicine) => medicine.medicineId));
  const productsWithMemberships = products.map((product) => {
    const fromMap = memberships.get(registrationLookupKey(product.registrationNumber)) ?? [];
    const medicineIds = [
      ...new Set([
        ...product.medicineIds,
        ...fromMap.filter((medicineId) => knownMedicineIds.has(medicineId)),
      ]),
    ].sort();
    return { ...product, medicineIds };
  });

  const generatedAt = new Date().toISOString();
  const result = buildRegistryGraph({
    sources: sourceRows,
    medicines,
    products: productsWithMemberships,
    documents,
    generatedAt,
  });
  const validation = validateGraphBatch(result);
  const report = {
    ...result.report,
    productScope: options.allProducts ? "all" : "in_scope",
    validation: {
      ok: validation.ok,
      errors: validation.errors.length,
      warnings: validation.warnings.length,
    },
  };

  if (!validation.ok) {
    console.error(JSON.stringify({ ...report, errors: validation.errors.slice(0, 50) }, null, 2));
    throw new Error(`Graph validation failed with ${validation.errors.length} error(s)`);
  }

  const buildId = createHash("sha256")
    .update(
      JSON.stringify({
        schemaVersion: GRAPH_SCHEMA_VERSION,
        nodes: result.nodes,
        edges: result.edges,
      }),
      "utf8",
    )
    .digest("hex");

  if (options.dryRun) {
    console.log(JSON.stringify({ ...report, buildId, dryRun: true }, null, 2));
    return;
  }

  const artifact = {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    buildId,
    generatedAt,
    report,
    nodes: result.nodes,
    edges: result.edges,
  };
  const artifactText = `${JSON.stringify(artifact, null, 2)}\n`;
  const artifactSha256 = createHash("sha256").update(artifactText, "utf8").digest("hex");
  const manifest = {
    schemaVersion: 1,
    artifact: "registry-graph.json",
    artifactSha256,
    buildId,
    generatedAt,
    counts: report.counts,
    coverage: report.coverage,
    warningCounts: report.warningCounts,
    productScope: report.productScope,
  };

  await mkdir(options.out, { recursive: true });
  await writeFile(join(options.out, "registry-graph.json"), artifactText, "utf8");
  await writeFile(
    join(options.out, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  console.log(
    JSON.stringify(
      {
        out: options.out,
        buildId,
        artifactSha256,
        counts: report.counts,
        coverage: report.coverage,
        warningCounts: report.warningCounts,
      },
      null,
      2,
    ),
  );
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
