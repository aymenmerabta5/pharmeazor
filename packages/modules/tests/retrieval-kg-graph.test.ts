import { describe, expect, it } from "bun:test";
import {
  GRAPH_EDGE_ENDPOINTS,
  GRAPH_EDGE_TYPES,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  buildRegistryGraph,
  deriveProductMedicineMemberships,
  deriveRegistryMedicines,
  graphDocumentId,
  registrationLookupKey,
  graphMedicineId,
  graphProductId,
  graphSourceId,
  graphSubstanceId,
  graphTherapeuticClassId,
  validateGraphBatch,
  type GraphBatch,
  type RegistryGraphInput,
} from "@repo/modules/retrieval";

const SOURCES = [
  {
    sourceId: "SANTE_MSP",
    name: "Ministere de la Sante - nomenclature",
    authorityLevel: 1,
    jurisdiction: "Algeria",
  },
];

const MEDICINES = [
  {
    medicineId: "MED001",
    label: "paracetamol",
    dci: "paracetamol",
    atcCode: "N02BE01",
    therapeuticClass: "Antalgiques et anti-inflammatoires",
  },
];

function product(overrides: Partial<RegistryGraphInput["products"][number]> = {}) {
  return {
    productKey: "acetadol-key",
    registrationNumber: "503/03 B 061/16",
    registrationNorm: "503/03B061/16",
    brand: "ACETADOL",
    brandNorm: "ACETADOL",
    dci: "paracetamol",
    dciNorm: "PARACETAMOL",
    dciCode: "03 B 061",
    form: "SOLUTION BUVABLE",
    dosage: "0,03",
    pack: "B/1",
    schedule: null,
    holder: "AFROPHARM SPA",
    holderCountry: "ALGERIE",
    productType: "GE",
    registrationStatus: "registered",
    withdrawalDate: null,
    isCombination: false,
    inScope: true,
    medicineIds: ["MED001"],
    sources: ["SANTE_MSP"],
    ...overrides,
  };
}

function input(): RegistryGraphInput {
  return {
    sources: SOURCES,
    medicines: MEDICINES,
    products: [
      product(),
      product({
        productKey: "actifed-key",
        registrationNumber: "112/22 A 001/98",
        registrationNorm: "112/22A001/98",
        brand: "ACTIFED",
        brandNorm: "ACTIFED",
        dci: "TRIPROLIDINE/PSEUDOEPHEDRINE/PARACETAMOL",
        dciNorm: "TRIPROLIDINE/PSEUDOEPHEDRINE/PARACETAMOL",
        dciCode: "22 A 001",
        form: "COMP.",
        dosage: "2,5MG/50MG/300MG",
        holder: "ANGLETERRE",
        holderCountry: "ALGERIE",
        isCombination: true,
      }),
    ],
    documents: [
      {
        artifactId: "MED001__SRC_SANTE_MSP__NOMENCLATURE",
        documentId: "MED001",
        sourceId: "SANTE_MSP",
        title: "Nomenclature - paracetamol",
        language: "fr",
        documentType: "nomenclature",
        publicationDate: "2026-08-01",
        medicineIds: ["MED001"],
      },
    ],
    generatedAt: "2026-11-28T00:00:00.000Z",
  };
}

describe("graph schema", () => {
  it("declares the nine labels and nine edges of kg-v1", () => {
    expect(GRAPH_SCHEMA_VERSION).toBe("kg-v1");
    expect(GRAPH_NODE_LABELS).toHaveLength(9);
    expect(GRAPH_EDGE_TYPES).toHaveLength(9);
    expect(new Set(GRAPH_NODE_LABELS).size).toBe(9);
    expect(new Set(GRAPH_EDGE_TYPES).size).toBe(9);
    for (const type of GRAPH_EDGE_TYPES) {
      expect(GRAPH_EDGE_ENDPOINTS[type].from.length).toBeGreaterThan(0);
      expect(GRAPH_EDGE_ENDPOINTS[type].to.length).toBeGreaterThan(0);
    }
  });

  it("builds stable, prefixed canonical ids", () => {
    expect(graphMedicineId("MED001")).toBe("med:MED001");
    expect(graphProductId("abc")).toBe("product:abc");
    expect(graphSubstanceId("PARACETAMOL")).toBe("substance:PARACETAMOL");
    expect(graphTherapeuticClassId("N02BE01")).toBe("class:N02BE01");
    expect(graphSourceId("SANTE_MSP")).toBe("source:SANTE_MSP");
    expect(graphDocumentId("MED001__SRC")).toBe("doc:MED001__SRC");
    expect(() => graphMedicineId("  ")).toThrow();
  });
});

describe("graph validation", () => {
  it("accepts the registry batch", () => {
    const batch = buildRegistryGraph(input());
    const result = validateGraphBatch(batch);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects an edge with a missing endpoint", () => {
    const batch: GraphBatch = {
      nodes: [
        {
          id: "product:one",
          label: "MedicinalProduct",
          properties: {
            productKey: "one",
            registrationNumber: "1",
            brand: "ONE",
            registrationStatus: "registered",
          },
        },
      ],
      edges: [
        {
          type: "CONTAINS_SUBSTANCE",
          from: "product:one",
          to: "substance:missing",
          fromLabel: "MedicinalProduct",
          toLabel: "Substance",
          properties: {},
        },
      ],
    };
    const result = validateGraphBatch(batch);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.code === "missing-endpoint")).toBe(true);
  });

  it("rejects an edge whose endpoint pair is not allowed", () => {
    const batch: GraphBatch = {
      nodes: [
        {
          id: "product:one",
          label: "MedicinalProduct",
          properties: {
            productKey: "one",
            registrationNumber: "1",
            brand: "ONE",
            registrationStatus: "registered",
          },
        },
        {
          id: "source:SANTE_MSP",
          label: "Source",
          properties: { sourceId: "SANTE_MSP", name: "MSP", authorityLevel: 1 },
        },
      ],
      edges: [
        {
          type: "HAS_DOSE_FORM",
          from: "product:one",
          to: "source:SANTE_MSP",
          fromLabel: "MedicinalProduct",
          toLabel: "Source",
          properties: {},
        },
      ],
    };
    const result = validateGraphBatch(batch);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.code === "invalid-endpoint")).toBe(true);
  });

  it("rejects a node with a mismatched schema version", () => {
    const [node] = buildRegistryGraph(input()).nodes;
    const batch: GraphBatch = {
      nodes: [
        {
          ...node!,
          properties: { ...node!.properties, schemaVersion: "kg-v2" },
        },
      ],
      edges: [],
    };
    const result = validateGraphBatch(batch);

    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.code === "schema-version-mismatch")).toBe(true);
  });

  it("rejects a node missing a required property", () => {
    const batch: GraphBatch = {
      nodes: [{ id: "product:one", label: "MedicinalProduct", properties: { productKey: "one" } }],
      edges: [],
    };
    const result = validateGraphBatch(batch);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.code === "missing-property")).toBe(true);
  });
});

describe("registry graph builder", () => {
  it("projects products, substances, forms, holders, classes and documents", () => {
    const result = buildRegistryGraph(input());
    const byLabel = (label: string) => result.nodes.filter((node) => node.label === label);
    const byType = (type: string) => result.edges.filter((edge) => edge.type === type);

    expect(byLabel("MedicineGroup")).toHaveLength(1);
    expect(byLabel("MedicinalProduct")).toHaveLength(2);
    expect(byLabel("Substance")).toHaveLength(3);
    expect(byLabel("Organization")).toHaveLength(2);
    expect(byLabel("TherapeuticClass")).toHaveLength(1);
    expect(byLabel("Source")).toHaveLength(1);
    expect(byLabel("Document")).toHaveLength(1);

    expect(byType("CONTAINS_SUBSTANCE")).toHaveLength(4);
    expect(byType("HAS_DOSE_FORM")).toHaveLength(2);
    expect(byType("AUTHORIZATION_HOLDER")).toHaveLength(2);
    expect(byType("REGISTERED_IN")).toHaveLength(2);
    expect(byType("PUBLISHED_BY")).toHaveLength(1);
    expect(byType("HAS_PRODUCT")).toHaveLength(2);
  });

  it("classifies only the single-substance product that matches the dossier", () => {
    const result = buildRegistryGraph(input());
    const classified = result.edges.filter((edge) => edge.type === "CLASSIFIED_AS");
    expect(classified).toHaveLength(1);
    expect(classified[0]?.from).toBe(graphProductId("acetadol-key"));
    expect(classified[0]?.to).toBe(graphTherapeuticClassId("N02BE01"));
    expect(result.report.warningCounts["combination-class-not-assigned"]).toBe(1);
  });

  it("splits a combination into one substance edge per component with its strength", () => {
    const result = buildRegistryGraph(input());
    const combinationEdges = result.edges
      .filter(
        (edge) => edge.type === "CONTAINS_SUBSTANCE" && edge.from === graphProductId("actifed-key"),
      )
      .sort((left, right) => Number(left.properties.position) - Number(right.properties.position));
    expect(combinationEdges.map((edge) => edge.to)).toEqual([
      graphSubstanceId("TRIPROLIDINE"),
      graphSubstanceId("PSEUDOEPHEDRINE"),
      graphSubstanceId("PARACETAMOL"),
    ]);
    expect(combinationEdges.map((edge) => edge.properties.strength)).toEqual([
      "2,5MG",
      "50MG",
      "300MG",
    ]);
  });

  it("is deterministic", () => {
    expect(buildRegistryGraph(input())).toEqual(buildRegistryGraph(input()));
  });

  it("carries dossier ids so the graph arm can expand a query to documents", () => {
    const result = buildRegistryGraph(input());
    const node = (id: string) => result.nodes.find((entry) => entry.id === id);
    expect(node(graphMedicineId("MED001"))?.properties.medicineIds).toEqual(["MED001"]);
    expect(node(graphSubstanceId("PARACETAMOL"))?.properties.medicineIds).toEqual(["MED001"]);
    expect(node(graphTherapeuticClassId("N02BE01"))?.properties.medicineIds).toEqual(["MED001"]);
    expect(node(graphDocumentId("MED001"))?.properties.sourceIds).toEqual(["SANTE_MSP"]);
  });

  it("collapses document parts into one node keyed on documentId", () => {
    const base = input();
    const result = buildRegistryGraph({
      ...base,
      documents: [
        ...base.documents,
        {
          artifactId: "MED001__SRC_SANTE_MSP__NOMENCLATURE__notice",
          documentId: "MED001",
          sourceId: "SANTE_MSP",
          title: "Nomenclature - paracetamol",
          language: "fr",
          documentType: "notice",
          publicationDate: "2026-08-01",
          medicineIds: ["MED001", "MED002"],
        },
      ],
    });

    const documents = result.nodes.filter((node) => node.label === "Document");
    expect(documents).toHaveLength(1);
    expect(documents[0]?.properties.artifactIds).toEqual([
      "MED001__SRC_SANTE_MSP__NOMENCLATURE",
      "MED001__SRC_SANTE_MSP__NOMENCLATURE__notice",
    ]);
    expect(documents[0]?.properties.medicineIds).toEqual(["MED001", "MED002"]);
    expect(result.edges.filter((edge) => edge.type === "PUBLISHED_BY")).toHaveLength(1);
  });

  it("reports coverage and leaves the batch valid", () => {
    const result = buildRegistryGraph(input());
    expect(result.report.coverage.productsWithSubstance).toBe(2);
    expect(result.report.coverage.productsWithClass).toBe(1);
    expect(result.report.coverage.combinationProducts).toBe(1);
    expect(validateGraphBatch(result).ok).toBe(true);
  });
});

describe("medicine map derivation", () => {
  it("derives every medicine membership for a shared registration number", () => {
    const header = ["medicine_id", "num_enregistrement"];
    const memberships = deriveProductMedicineMemberships(header, [
      ["MED013", "042/13 G 051/98"],
      ["MED014", "042/13 G 051/98"],
      ["MED014", " 262/13 g 204/04 "],
      ["MED013", ""],
    ]);
    expect(memberships.get(registrationLookupKey("042/13 G 051/98"))).toEqual(["MED013", "MED014"]);
    expect(memberships.get(registrationLookupKey("262/13 G 204/04"))).toEqual(["MED014"]);
    expect(memberships.size).toBe(2);
  });

  it("summarizes one row per medicine and flags conflicting ATC codes", () => {
    const header = ["medicine_id", "dci", "atc", "class"];
    const medicines = deriveRegistryMedicines(header, [
      ["MED001", "paracetamol", "N02BE01", "Antalgiques"],
      ["MED001", "paracetamol", "N02BE01", "Antalgiques"],
      ["MED002", "ibuprofene", "M01AE01", "Anti-inflammatoires"],
      ["MED002", "ibuprofene", "M01AE01", "Anti-inflammatoires"],
      ["MED002", "ibuprofene", "N02BE01", "Antalgiques"],
    ]);
    expect(medicines).toHaveLength(2);
    expect(medicines[0]).toMatchObject({
      medicineId: "MED001",
      atcCode: "N02BE01",
      atcConflict: false,
    });
    expect(medicines[1]).toMatchObject({
      medicineId: "MED002",
      atcCode: "M01AE01",
      atcConflict: true,
    });
  });
});
