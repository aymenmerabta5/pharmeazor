/**
 * Deterministic registry-graph builder.
 *
 * Input is the Postgres register (`retrieval_products`) plus the collection
 * lab's medicine map and source registry. Output is a validated node/edge
 * batch in the exact shape the existing published-graph reader serves:
 * `:GraphEntity` with a canonical `candidateClusterId`, `label`, `aliases`
 * and the three lifecycle fields.
 *
 * There is no model, no embedding and no network access in this file. The same
 * input always produces the same graph, which is what makes the build
 * reproducible and reviewable.
 */

import {
  GRAPH_EDGE_TYPES,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  graphCommonEdgeProperties,
  graphCommonProperties,
  graphDocumentId,
  graphDoseFormId,
  graphMedicineId,
  graphOrganizationId,
  graphProductId,
  graphRouteId,
  graphSourceId,
  graphSubstanceId,
  graphTherapeuticClassId,
  type GraphBatch,
  type GraphEdge,
  type GraphNode,
  type GraphNodeLabel,
  type GraphPropertyValue,
} from "./graph-schema";
import {
  foldRegisterKey,
  normalizeDosageForm,
  normalizeOrganizationKey,
  splitSubstances,
} from "../normalize";

export interface RegistrySourceInput {
  readonly sourceId: string;
  readonly name: string;
  readonly authorityLevel: number;
  readonly jurisdiction?: string | null;
}

export interface RegistryMedicineInput {
  readonly medicineId: string;
  readonly label: string;
  readonly dci?: string | null;
  readonly atcCode?: string | null;
  readonly therapeuticClass?: string | null;
  /** True when the medicine map carries more than one ATC code for this id. */
  readonly atcConflict?: boolean;
}

export interface RegistryProductInput {
  readonly productKey: string;
  readonly registrationNumber: string;
  readonly registrationNorm: string;
  readonly brand: string;
  readonly brandNorm: string;
  readonly dci: string | null;
  readonly dciNorm: string | null;
  readonly dciCode: string | null;
  readonly form: string | null;
  /** Not present in `retrieval_products` yet; omitted when null. */
  readonly route?: string | null;
  readonly dosage: string | null;
  readonly pack: string | null;
  readonly schedule: string | null;
  readonly holder: string | null;
  readonly holderCountry: string | null;
  readonly productType: string | null;
  readonly registrationStatus: string;
  readonly withdrawalDate: string | null;
  readonly withdrawalReason?: string | null;
  readonly shelfLife?: string | null;
  readonly observation?: string | null;
  readonly isCombination: boolean;
  readonly inScope: boolean;
  readonly medicineIds: readonly string[];
  readonly sources: readonly string[];
}

export interface RegistryDocumentInput {
  readonly artifactId: string;
  readonly documentId: string;
  readonly sourceId: string;
  readonly title: string;
  readonly language: string | null;
  readonly documentType: string | null;
  readonly publicationDate: string | null;
  readonly medicineIds: readonly string[];
}

export interface RegistryGraphInput {
  readonly sources: readonly RegistrySourceInput[];
  readonly medicines: readonly RegistryMedicineInput[];
  readonly products: readonly RegistryProductInput[];
  readonly documents: readonly RegistryDocumentInput[];
  readonly generatedAt: string;
}

/** Normalize a register number for the name-map join without changing display data. */
export function registrationLookupKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/gu, " ");
}

/**
 * Derive product-to-medicine memberships from the collection lab's name map.
 *
 * The map can carry several medicine rows for one registration number (a
 * combination product belongs to more than one dossier). The import keeps the
 * register's own `medicine_ids` column, but that column is not always complete;
 * joining the map by registration number restores the multi-membership without
 * inventing a dossier or trusting a brand string.
 */
export function deriveProductMedicineMemberships(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, number>();
  header.forEach((name, position) => index.set(name.trim().toLowerCase(), position));
  const medicineIdIndex = index.get("medicine_id");
  const registrationIndex = index.get("num_enregistrement");
  if (medicineIdIndex === undefined || registrationIndex === undefined) return new Map();

  const memberships = new Map<string, Set<string>>();
  for (const row of rows) {
    const medicineId = row[medicineIdIndex]?.trim();
    const registrationNumber = row[registrationIndex]?.trim();
    if (!medicineId || !registrationNumber) continue;
    const key = registrationLookupKey(registrationNumber);
    const ids = memberships.get(key) ?? new Set<string>();
    ids.add(medicineId);
    memberships.set(key, ids);
  }

  return new Map(
    [...memberships.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([registrationNumber, ids]) => [registrationNumber, [...ids].sort()]),
  );
}

export interface GraphBuildWarning {
  readonly code: string;
  readonly message: string;
  readonly subject?: string;
}

export interface RegistryGraphReport {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly inputCounts: {
    readonly sources: number;
    readonly medicines: number;
    readonly products: number;
    readonly documents: number;
  };
  readonly counts: {
    readonly nodes: Readonly<Record<GraphNodeLabel, number>>;
    readonly edges: Readonly<Record<string, number>>;
  };
  readonly coverage: {
    readonly productsWithSubstance: number;
    readonly productsWithForm: number;
    readonly productsWithHolder: number;
    readonly productsWithClass: number;
    readonly productsWithMedicine: number;
    readonly productsWithSource: number;
    readonly combinationProducts: number;
  };
  readonly warningCounts: Readonly<Record<string, number>>;
  readonly warnings: readonly GraphBuildWarning[];
}

export interface RegistryGraphResult extends GraphBatch {
  readonly report: RegistryGraphReport;
}

const WARNING_SAMPLE_LIMIT = 100;

function collector(): {
  add: (code: string, message: string, subject?: string) => void;
  counts: () => Record<string, number>;
  samples: () => GraphBuildWarning[];
} {
  const counts = new Map<string, number>();
  const samples: GraphBuildWarning[] = [];
  return {
    add(code, message, subject) {
      counts.set(code, (counts.get(code) ?? 0) + 1);
      if (samples.length < WARNING_SAMPLE_LIMIT) {
        samples.push(subject ? { code, message, subject } : { code, message });
      }
    },
    counts: () => Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b))),
    samples: () => samples,
  };
}

function withOptional(
  base: Record<string, GraphPropertyValue>,
  key: string,
  value: string | number | boolean | null | undefined,
): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string" && value.trim() === "") return;
  base[key] = value;
}

function sortedUniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function stringValues(value: GraphPropertyValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/**
 * Deterministic merge winner, independent of input row order: for scalars
 * the lexicographically smallest JSON-stringified value wins; string arrays
 * are unioned and sorted so no element is lost to a first-writer race.
 */
function mergePropertyValue(
  existing: GraphPropertyValue | undefined,
  candidate: GraphPropertyValue,
): GraphPropertyValue {
  if (existing === undefined) return candidate;
  if (
    Array.isArray(existing) &&
    Array.isArray(candidate) &&
    existing.every((entry) => typeof entry === "string") &&
    candidate.every((entry) => typeof entry === "string")
  ) {
    return sortedUniqueStrings([...stringValues(existing), ...stringValues(candidate)]);
  }
  return JSON.stringify(candidate) < JSON.stringify(existing) ? candidate : existing;
}

function addNode(
  nodes: Map<string, GraphNode>,
  label: GraphNodeLabel,
  id: string,
  labelText: string,
  aliases: readonly string[],
  properties: Record<string, GraphPropertyValue>,
): void {
  const candidateAliases = sortedUniqueStrings([...aliases, ...stringValues(properties.aliases)]);
  const candidate: Record<string, GraphPropertyValue> = {
    ...graphCommonProperties(id, labelText, aliases),
    ...properties,
    aliases: candidateAliases,
  };
  const existing = nodes.get(id);
  if (!existing) {
    nodes.set(id, { id, label, properties: candidate });
    return;
  }
  if (existing.label !== label) return;
  // Reference nodes (a substance, an organization) are shared by many rows.
  // Merge aliases and conflicting scalars with the deterministic rule above
  // instead of keeping whichever spelling the input happened to visit first.
  const merged: Record<string, GraphPropertyValue> = { ...existing.properties };
  for (const [key, value] of Object.entries(candidate)) {
    if (key === "aliases") {
      merged.aliases = sortedUniqueStrings([
        ...stringValues(merged.aliases),
        ...stringValues(value),
      ]);
      continue;
    }
    merged[key] = mergePropertyValue(merged[key], value);
  }
  nodes.set(id, { id, label, properties: merged });
}

function addEdge(edges: Map<string, GraphEdge>, candidate: GraphEdge): void {
  const edge: GraphEdge = {
    ...candidate,
    properties: { ...graphCommonEdgeProperties(), ...candidate.properties },
  };
  const key = `${edge.type}|${edge.from}|${edge.to}`;
  const existing = edges.get(key);
  if (!existing) {
    edges.set(key, edge);
    return;
  }
  const merged: Record<string, GraphPropertyValue> = { ...existing.properties };
  for (const [name, value] of Object.entries(edge.properties)) {
    merged[name] = mergePropertyValue(merged[name], value);
  }
  edges.set(key, { ...existing, properties: merged });
}

/**
 * Derive one medicine row per `medicine_id` from the collection lab's name
 * map. The map repeats medicine-level ATC/class on every brand row, including
 * combination brands, so the mode is the only safe summary. `atcConflict`
 * reports a medicine whose rows disagree.
 */
export function deriveRegistryMedicines(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): RegistryMedicineInput[] {
  const index = new Map<string, number>();
  header.forEach((name, position) => index.set(name.trim().toLowerCase(), position));
  const medicineIdIndex = index.get("medicine_id");
  if (medicineIdIndex === undefined) return [];
  const dciIndex = index.get("dci");
  const atcIndex = index.get("atc");
  const classIndex = index.get("class");

  interface Bucket {
    readonly dci: Map<string, number>;
    readonly atc: Map<string, number>;
    readonly therapeuticClass: Map<string, number>;
  }
  const buckets = new Map<string, Bucket>();
  for (const row of rows) {
    const medicineId = row[medicineIdIndex]?.trim();
    if (!medicineId) continue;
    const bucket = buckets.get(medicineId) ?? {
      dci: new Map<string, number>(),
      atc: new Map<string, number>(),
      therapeuticClass: new Map<string, number>(),
    };
    const bump = (map: Map<string, number>, value: string | undefined): void => {
      const trimmed = value?.trim();
      if (!trimmed) return;
      map.set(trimmed, (map.get(trimmed) ?? 0) + 1);
    };
    bump(bucket.dci, dciIndex === undefined ? undefined : row[dciIndex]);
    bump(bucket.atc, atcIndex === undefined ? undefined : row[atcIndex]);
    bump(bucket.therapeuticClass, classIndex === undefined ? undefined : row[classIndex]);
    buckets.set(medicineId, bucket);
  }

  const mode = (map: Map<string, number>): string | null => {
    let best: string | null = null;
    let bestCount = 0;
    for (const [value, count] of map) {
      // Highest count wins; ties break lexicographically so the winner does
      // not depend on the order the name-map rows were visited in.
      if (
        count > bestCount ||
        (count === bestCount && (best === null || value.localeCompare(best) < 0))
      ) {
        best = value;
        bestCount = count;
      }
    }
    return best;
  };

  return [...buckets.entries()]
    .map(([medicineId, bucket]) => {
      const dci = mode(bucket.dci);
      return {
        medicineId,
        label: dci ?? medicineId,
        dci,
        atcCode: mode(bucket.atc),
        therapeuticClass: mode(bucket.therapeuticClass),
        atcConflict: bucket.atc.size > 1,
      };
    })
    .sort((left, right) => left.medicineId.localeCompare(right.medicineId));
}

function substanceComponents(product: RegistryProductInput): readonly string[] {
  if (!product.dci) return [];
  const components = splitSubstances(product.dci);
  if (components.length === 1 && product.dciNorm) {
    // The register's own normalized key is authoritative for a single
    // substance; recomputing it here would be a second fold that can drift.
    return [product.dciNorm];
  }
  return components;
}

function strengthParts(product: RegistryProductInput, count: number): readonly (string | null)[] {
  if (!product.dosage) return [];
  if (!product.isCombination) return [product.dosage];
  const parts = product.dosage.split("/").map((part) => part.trim());
  if (parts.length !== count) return [];
  return parts;
}

export function buildRegistryGraph(input: RegistryGraphInput): RegistryGraphResult {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const warnings = collector();

  // Duplicate ids resolve to the smallest JSON-stringified row, so a
  // permuted input cannot change which duplicate the builder sees.
  const keepSmallestRow = <T>(map: Map<string, T>, key: string, row: T): void => {
    const existing = map.get(key);
    if (!existing || JSON.stringify(row) < JSON.stringify(existing)) map.set(key, row);
  };

  const sourceById = new Map<string, RegistrySourceInput>();
  for (const source of input.sources) {
    keepSmallestRow(sourceById, source.sourceId, source);
    const properties: Record<string, GraphPropertyValue> = {
      sourceId: source.sourceId,
      name: source.name,
      authorityLevel: source.authorityLevel,
    };
    withOptional(properties, "jurisdiction", source.jurisdiction ?? null);
    addNode(
      nodes,
      "Source",
      graphSourceId(source.sourceId),
      source.name,
      [source.sourceId, source.name],
      properties,
    );
  }

  const medicineById = new Map<string, RegistryMedicineInput>();
  for (const medicine of input.medicines) {
    keepSmallestRow(medicineById, medicine.medicineId, medicine);
    if (medicine.atcConflict) {
      warnings.add(
        "medicine-atc-conflict",
        `Medicine ${medicine.medicineId} has more than one ATC code in the name map; the most frequent one is used`,
        medicine.medicineId,
      );
    }
    const properties: Record<string, GraphPropertyValue> = {
      medicineId: medicine.medicineId,
      medicineIds: [medicine.medicineId],
    };
    withOptional(properties, "dci", medicine.dci ?? null);
    withOptional(properties, "atcCode", medicine.atcCode ?? null);
    withOptional(properties, "therapeuticClass", medicine.therapeuticClass ?? null);
    addNode(
      nodes,
      "MedicineGroup",
      graphMedicineId(medicine.medicineId),
      medicine.label,
      [medicine.medicineId, medicine.label],
      properties,
    );
  }

  const productsWithSubstance = new Set<string>();
  const productsWithForm = new Set<string>();
  const productsWithHolder = new Set<string>();
  const productsWithClass = new Set<string>();
  const productsWithMedicine = new Set<string>();
  const productsWithSource = new Set<string>();
  const substanceDossiers = new Map<string, Set<string>>();
  const classDossiers = new Map<string, Set<string>>();
  let combinationProducts = 0;

  for (const product of input.products) {
    if (!product.productKey || !product.registrationNumber) {
      warnings.add(
        "product-missing-identity",
        "Register row has no product key or registration number and was skipped",
        product.brand,
      );
      continue;
    }
    const productNodeId = graphProductId(product.productKey);
    const properties: Record<string, GraphPropertyValue> = {
      productKey: product.productKey,
      registrationNumber: product.registrationNumber,
      registrationNorm: product.registrationNorm,
      brand: product.brand,
      brandNorm: product.brandNorm,
      registrationStatus: product.registrationStatus,
      isCombination: product.isCombination,
      inScope: product.inScope,
    };
    withOptional(properties, "dci", product.dci);
    withOptional(properties, "dciNorm", product.dciNorm);
    withOptional(properties, "dciCode", product.dciCode);
    withOptional(properties, "form", product.form);
    withOptional(properties, "route", product.route ?? null);
    withOptional(properties, "dosage", product.dosage);
    withOptional(properties, "pack", product.pack);
    withOptional(properties, "schedule", product.schedule);
    withOptional(properties, "holder", product.holder);
    withOptional(properties, "holderCountry", product.holderCountry);
    withOptional(properties, "productType", product.productType);
    withOptional(properties, "withdrawalDate", product.withdrawalDate);
    withOptional(properties, "withdrawalReason", product.withdrawalReason ?? null);
    withOptional(properties, "shelfLife", product.shelfLife ?? null);
    withOptional(properties, "observation", product.observation ?? null);
    properties.medicineIds = [...product.medicineIds].sort();
    properties.sourceIds = [...product.sources].sort();
    const productDossiers = product.medicineIds.filter((id) => medicineById.has(id));
    const aliases = [product.brand, product.brandNorm, product.registrationNumber];
    if (product.dci) aliases.push(product.dci);
    addNode(nodes, "MedicinalProduct", productNodeId, product.brand, aliases, properties);
    if (product.isCombination) combinationProducts += 1;

    const components = substanceComponents(product);
    if (components.length === 0) {
      warnings.add(
        "product-without-dci",
        "Register row has no DCI and cannot be attached to a substance",
        product.productKey,
      );
    }
    const strengths = strengthParts(product, components.length);
    if (product.isCombination && components.length > 1 && strengths.length === 0) {
      warnings.add(
        "combination-strength-unaligned",
        "Combination dosage does not split into one strength per substance",
        product.productKey,
      );
    }
    components.forEach((component, position) => {
      const componentNorm = foldRegisterKey(component);
      if (!componentNorm) return;
      const substanceId = graphSubstanceId(componentNorm);
      addNode(nodes, "Substance", substanceId, componentNorm, [componentNorm], {
        dci: componentNorm,
        dciNorm: componentNorm,
      });
      if (productDossiers.length > 0) {
        const bucket = substanceDossiers.get(substanceId) ?? new Set<string>();
        for (const dossier of productDossiers) bucket.add(dossier);
        substanceDossiers.set(substanceId, bucket);
      }
      const edgeProperties: Record<string, GraphPropertyValue> = {
        position: position + 1,
        role: "active",
      };
      const strength = strengths[position];
      if (strength) edgeProperties.strength = strength;
      addEdge(edges, {
        type: "CONTAINS_SUBSTANCE",
        from: productNodeId,
        to: substanceId,
        fromLabel: "MedicinalProduct",
        toLabel: "Substance",
        properties: edgeProperties,
      });
      productsWithSubstance.add(product.productKey);
    });

    if (product.form) {
      const form = normalizeDosageForm(product.form);
      const formId = graphDoseFormId(form.key);
      addNode(nodes, "DoseForm", formId, form.label, [form.key, form.label], {
        key: form.key,
      });
      addEdge(edges, {
        type: "HAS_DOSE_FORM",
        from: productNodeId,
        to: formId,
        fromLabel: "MedicinalProduct",
        toLabel: "DoseForm",
        properties: {},
      });
      productsWithForm.add(product.productKey);
    }

    if (product.route) {
      const routeKey = foldRegisterKey(product.route);
      if (routeKey) {
        const routeId = graphRouteId(routeKey);
        addNode(
          nodes,
          "RouteOfAdministration",
          routeId,
          product.route.trim(),
          [routeKey, product.route.trim()],
          { key: routeKey },
        );
        addEdge(edges, {
          type: "HAS_ROUTE",
          from: productNodeId,
          to: routeId,
          fromLabel: "MedicinalProduct",
          toLabel: "RouteOfAdministration",
          properties: {},
        });
      }
    }

    if (product.holder) {
      const holderKey = normalizeOrganizationKey(product.holder);
      if (holderKey) {
        const organizationId = graphOrganizationId(holderKey);
        const organizationProperties: Record<string, GraphPropertyValue> = {
          name: product.holder.trim(),
          nameNorm: holderKey,
        };
        withOptional(organizationProperties, "country", product.holderCountry);
        addNode(
          nodes,
          "Organization",
          organizationId,
          product.holder.trim(),
          [product.holder.trim(), holderKey],
          organizationProperties,
        );
        addEdge(edges, {
          type: "AUTHORIZATION_HOLDER",
          from: productNodeId,
          to: organizationId,
          fromLabel: "MedicinalProduct",
          toLabel: "Organization",
          properties: { role: "holder" },
        });
        productsWithHolder.add(product.productKey);
      }
    }

    // Classify only when the register row is a single substance and its DCI
    // matches the dossier. The name map repeats the dossier's ATC on every
    // brand row, so a naive join would label ACTIFED as paracetamol's class.
    const medicineId = product.medicineIds.length === 1 ? product.medicineIds[0] : null;
    const medicine = medicineId ? medicineById.get(medicineId) : undefined;
    if (product.isCombination) {
      warnings.add(
        "combination-class-not-assigned",
        "Combination product has no ATC of its own in the register; no CLASSIFIED_AS edge was written",
        product.productKey,
      );
    } else if (!medicine) {
      warnings.add(
        "product-class-unmapped",
        "Product is not attached to exactly one medicine dossier, so its class cannot be assigned",
        product.productKey,
      );
    } else if (!medicine.atcCode) {
      warnings.add(
        "medicine-without-atc",
        `Medicine ${medicine.medicineId} has no ATC code in the name map`,
        product.productKey,
      );
    } else if (
      !product.dciNorm ||
      !medicine.dci ||
      foldRegisterKey(medicine.dci) !== product.dciNorm
    ) {
      warnings.add(
        "product-class-dci-mismatch",
        `Product DCI does not match medicine ${medicine.medicineId}; no CLASSIFIED_AS edge was written`,
        product.productKey,
      );
    } else {
      const classId = graphTherapeuticClassId(medicine.atcCode);
      const classLabel = medicine.therapeuticClass ?? medicine.atcCode;
      addNode(nodes, "TherapeuticClass", classId, classLabel, [medicine.atcCode, classLabel], {
        code: medicine.atcCode,
      });
      if (productDossiers.length > 0) {
        const bucket = classDossiers.get(classId) ?? new Set<string>();
        for (const dossier of productDossiers) bucket.add(dossier);
        classDossiers.set(classId, bucket);
      }
      addEdge(edges, {
        type: "CLASSIFIED_AS",
        from: productNodeId,
        to: classId,
        fromLabel: "MedicinalProduct",
        toLabel: "TherapeuticClass",
        properties: { method: "medicine_map" },
      });
      productsWithClass.add(product.productKey);
    }

    for (const sourceId of product.sources) {
      if (!sourceById.has(sourceId)) {
        warnings.add(
          "unknown-source",
          `Product references source ${sourceId} which is missing from the source registry`,
          product.productKey,
        );
        continue;
      }
      addEdge(edges, {
        type: "REGISTERED_IN",
        from: productNodeId,
        to: graphSourceId(sourceId),
        fromLabel: "MedicinalProduct",
        toLabel: "Source",
        properties: { status: product.registrationStatus },
      });
      productsWithSource.add(product.productKey);
    }

    for (const medicineIdValue of product.medicineIds) {
      if (!medicineById.has(medicineIdValue)) {
        warnings.add(
          "unknown-medicine",
          `Product references medicine ${medicineIdValue} which is missing from the name map`,
          product.productKey,
        );
        continue;
      }
      addEdge(edges, {
        type: "HAS_PRODUCT",
        from: graphMedicineId(medicineIdValue),
        to: productNodeId,
        fromLabel: "MedicineGroup",
        toLabel: "MedicinalProduct",
        properties: { mapping: "register", isCombination: product.isCombination },
      });
      productsWithMedicine.add(product.productKey);
    }
  }

  // A shared substance or class node is reachable from many products. The
  // union of their dossiers is what lets a query for the substance resolve to
  // the corpus documents, not only to the register row.
  const attachDossiers = (index: Map<string, Set<string>>): void => {
    for (const [id, dossiers] of index) {
      const node = nodes.get(id);
      if (!node) continue;
      nodes.set(id, {
        ...node,
        properties: { ...node.properties, medicineIds: [...dossiers].sort() },
      });
    }
  };
  attachDossiers(substanceDossiers);
  attachDossiers(classDossiers);

  for (const medicine of input.medicines) {
    const hasProduct = [...edges.values()].some(
      (edge) => edge.type === "HAS_PRODUCT" && edge.from === graphMedicineId(medicine.medicineId),
    );
    if (!hasProduct) {
      warnings.add(
        "medicine-without-product",
        `Medicine ${medicine.medicineId} has no register product`,
        medicine.medicineId,
      );
    }
  }

  // A clean document is split into parts (`smpc`, `notice`, ...). They share
  // one `documentId` and the existing `:Document {documentId}` uniqueness
  // constraint, so the graph carries one node per document, not per part.
  const documentsById = new Map<string, RegistryDocumentInput[]>();
  for (const document of input.documents) {
    if (!document.documentId || !document.sourceId) {
      warnings.add(
        "document-missing-identity",
        "Document has no document id or source id and was skipped",
        document.title,
      );
      continue;
    }
    const list = documentsById.get(document.documentId) ?? [];
    list.push(document);
    documentsById.set(document.documentId, list);
  }

  for (const [documentId, parts] of documentsById) {
    // Sorted here, not by the caller: the part that supplies the scalar
    // properties below is the smallest artifactId regardless of input order.
    const sortedParts = [...parts].sort(
      (left, right) =>
        left.artifactId.localeCompare(right.artifactId) ||
        left.sourceId.localeCompare(right.sourceId) ||
        left.title.localeCompare(right.title),
    );
    const first = sortedParts[0]!;
    const sourceIds = [...new Set(sortedParts.map((part) => part.sourceId))].sort();
    const artifactIds = [...new Set(sortedParts.map((part) => part.artifactId))].sort();
    const medicineIds = [...new Set(sortedParts.flatMap((part) => part.medicineIds))].sort();
    const knownSources: RegistrySourceInput[] = [];
    for (const sourceId of sourceIds) {
      const source = sourceById.get(sourceId);
      if (source) {
        knownSources.push(source);
      } else {
        warnings.add(
          "document-unknown-source",
          `Document ${documentId} references source ${sourceId} which is missing from the source registry`,
          documentId,
        );
      }
    }
    // Parts of one document legitimately carry different titles ("RCP",
    // "Notice"). The smallest-artifactId part (sorted above) supplies the
    // node title and optional scalars.
    const documentProperties: Record<string, GraphPropertyValue> = {
      documentId,
      sourceId: first.sourceId,
      title: first.title,
      artifactIds,
      medicineIds,
      sourceIds,
    };
    withOptional(documentProperties, "language", first.language);
    withOptional(documentProperties, "documentType", first.documentType);
    withOptional(documentProperties, "publicationDate", first.publicationDate);
    if (knownSources.length > 0) {
      documentProperties.authorityLevel = Math.min(
        ...knownSources.map((source) => source.authorityLevel),
      );
    }
    const documentNodeId = graphDocumentId(documentId);
    addNode(
      nodes,
      "Document",
      documentNodeId,
      first.title,
      [first.title, documentId, ...artifactIds],
      documentProperties,
    );
    for (const source of knownSources) {
      addEdge(edges, {
        type: "PUBLISHED_BY",
        from: documentNodeId,
        to: graphSourceId(source.sourceId),
        fromLabel: "Document",
        toLabel: "Source",
        properties: {},
      });
    }
  }

  const labelOrder = new Map<GraphNodeLabel, number>(
    GRAPH_NODE_LABELS.map((label, position) => [label, position]),
  );
  const sortedNodes = [...nodes.values()].sort((left, right) => {
    const labelDelta = (labelOrder.get(left.label) ?? 0) - (labelOrder.get(right.label) ?? 0);
    return labelDelta !== 0 ? labelDelta : left.id.localeCompare(right.id);
  });
  const sortedEdges = [...edges.values()].sort((left, right) => {
    const typeDelta = left.type.localeCompare(right.type);
    if (typeDelta !== 0) return typeDelta;
    const fromDelta = left.from.localeCompare(right.from);
    return fromDelta !== 0 ? fromDelta : left.to.localeCompare(right.to);
  });

  const nodeCounts = Object.fromEntries(GRAPH_NODE_LABELS.map((label) => [label, 0])) as Record<
    GraphNodeLabel,
    number
  >;
  for (const node of sortedNodes) nodeCounts[node.label] += 1;
  const edgeCounts = Object.fromEntries(GRAPH_EDGE_TYPES.map((type) => [type, 0])) as Record<
    string,
    number
  >;
  for (const edge of sortedEdges) edgeCounts[edge.type] = (edgeCounts[edge.type] ?? 0) + 1;

  return {
    nodes: sortedNodes,
    edges: sortedEdges,
    report: {
      schemaVersion: GRAPH_SCHEMA_VERSION,
      generatedAt: input.generatedAt,
      inputCounts: {
        sources: input.sources.length,
        medicines: input.medicines.length,
        products: input.products.length,
        documents: input.documents.length,
      },
      counts: { nodes: nodeCounts, edges: edgeCounts },
      coverage: {
        productsWithSubstance: productsWithSubstance.size,
        productsWithForm: productsWithForm.size,
        productsWithHolder: productsWithHolder.size,
        productsWithClass: productsWithClass.size,
        productsWithMedicine: productsWithMedicine.size,
        productsWithSource: productsWithSource.size,
        combinationProducts,
      },
      warningCounts: warnings.counts(),
      warnings: warnings.samples(),
    },
  };
}
