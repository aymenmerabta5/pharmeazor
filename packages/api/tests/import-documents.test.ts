import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

import {
  documentRecordFromManifest,
  documentVersionRecord,
  importDocuments,
  parseImportDocumentsArgs,
  selectDocumentRows,
  type DocumentRecord,
  type ManifestRow,
  type StoredDocument,
} from "../src/workers/retrieval/import-documents";

const ROW: ManifestRow = {
  artifact_id: "MED013__SRC_ANPP__RCP",
  artifact_type: "document",
  status: "clean",
  output_path: "documents\\amoxicilline\\MED013__SRC_ANPP__RCP.md",
  document_id: "MED013__SRC_ANPP__DOC001",
  part_id: "rcp",
  source_id: "SRC_ANPP",
  source_name: "ANPP",
  authority_level: 1,
  authority_tier: "primary",
  jurisdiction: "DZ",
  document_type: "rcp",
  language: "fr",
  medicine_ids: ["MED013"],
  medicine_names: ["Amoxicilline"],
  inn: "AMOXICILLINE",
  brand_name: "AMOXIL",
  strength_form: "500MG",
  title: "RCP AMOXIL",
  source_urls: ["https://example.test/rcp"],
  publication_date: "2024-01-02",
  collected_at: "2026-12-04T10:00:00.000Z",
  revision_date: "2024-06-01",
  content_sha256: "b".repeat(64),
};

const MARKDOWN = `---\ntitle: ignored\n---\n# RCP\n\nAmoxicilline est indiquée.\n`;

describe("document metadata importer", () => {
  it("parses filters and resolves the default manifest", () => {
    const parsed = parseImportDocumentsArgs(
      ["--root", "corpus", "--medicine", "MED013,MED014", "--limit", "2", "--dry-run"],
      {},
    );
    expect(parsed).toMatchObject({
      root: resolve("corpus"),
      manifest: resolve("corpus", "manifest.jsonl"),
      medicineIds: ["MED013", "MED014"],
      limit: 2,
      dryRun: true,
    });
  });

  it("selects only clean documents and applies medicine and artifact filters", () => {
    const rows: ManifestRow[] = [
      ROW,
      { ...ROW, artifact_id: "MED014__DOC", medicine_ids: ["MED014"] },
      { ...ROW, artifact_id: "structured", artifact_type: "structured_reference" },
      { ...ROW, artifact_id: "draft", status: "excluded" },
    ];
    expect(
      selectDocumentRows(rows, { limit: null, medicineIds: [], artifactId: null }),
    ).toHaveLength(2);
    expect(
      selectDocumentRows(rows, { limit: null, medicineIds: ["MED014"], artifactId: null }).map(
        (row) => row.artifact_id,
      ),
    ).toEqual(["MED014__DOC"]);
    expect(
      selectDocumentRows(rows, {
        limit: null,
        medicineIds: [],
        artifactId: "MED013__SRC_ANPP__RCP",
      }),
    ).toHaveLength(1);
  });

  it("strips front matter and keeps provenance fields", () => {
    const before = new Date("2026-12-04T12:00:00.000Z");
    const record = documentRecordFromManifest(ROW, MARKDOWN, before);
    expect(record.contentMarkdown).toBe("# RCP\n\nAmoxicilline est indiquée.\n");
    expect(record.contentSha256).toBe("b".repeat(64));
    expect(record.sourceId).toBe("SRC_ANPP");
    expect(record.medicineIds).toEqual(["MED013"]);
    expect(record.publicationDate).toEqual(new Date("2024-01-02"));
    expect(record.metadata).toMatchObject({ artifact_type: "document" });
  });

  it("computes a content hash when the manifest has none", () => {
    const { content_sha256: _ignored, ...withoutHash } = ROW;
    const record = documentRecordFromManifest(withoutHash, MARKDOWN);
    expect(record.contentSha256).toBe(
      createHash("sha256").update(record.contentMarkdown, "utf8").digest("hex"),
    );
  });

  it("imports selected rows through the injectable writer", async () => {
    const root = resolve("corpus");
    const manifestPath = resolve(root, "manifest.jsonl");
    const documentPath = resolve(root, "documents", "amoxicilline", "MED013__SRC_ANPP__RCP.md");
    const written: DocumentRecord[][] = [];
    const result = await importDocuments(
      {
        root,
        manifest: manifestPath,
        limit: null,
        medicineIds: [],
        artifactId: null,
        dryRun: false,
      },
      {
        readFile: async (path) => {
          if (path === manifestPath) return `${JSON.stringify(ROW)}\n`;
          if (path === documentPath) return MARKDOWN;
          throw new Error(`Unexpected path ${path}`);
        },
        write: async (records) => {
          written.push([...records]);
        },
      },
    );

    expect(result).toEqual({ selected: 1, written: 1 });
    expect(written).toHaveLength(1);
    expect(written[0]![0]).toMatchObject({
      artifactId: "MED013__SRC_ANPP__RCP",
      documentId: "MED013__SRC_ANPP__DOC001",
      partId: "rcp",
      title: "RCP AMOXIL",
    });
  });

  it("archives the previous row when a re-import changes the content", () => {
    const previous: StoredDocument = {
      artifactId: "MED013__SRC_ANPP__RCP",
      documentId: "MED013__SRC_ANPP__DOC001",
      sourceId: "SRC_ANPP",
      sourceName: "ANPP",
      authorityLevel: 1,
      title: "RCP AMOXIL",
      sourceUrls: ["https://example.test/rcp"],
      publicationDate: new Date("2024-01-02T00:00:00.000Z"),
      collectedAt: new Date("2026-12-04T10:00:00.000Z"),
      revisionDate: new Date("2024-06-01T00:00:00.000Z"),
      contentSha256: "c".repeat(64),
      contentMarkdown: "# Old\n",
      metadata: { artifact_type: "document" },
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };
    const next = documentRecordFromManifest(ROW, MARKDOWN, new Date("2026-12-10T00:00:00.000Z"));

    const version = documentVersionRecord(previous, next);
    expect(version).toMatchObject({
      versionId: `MED013__SRC_ANPP__RCP:${"c".repeat(64)}`,
      artifactId: "MED013__SRC_ANPP__RCP",
      documentId: "MED013__SRC_ANPP__DOC001",
      contentSha256: "c".repeat(64),
      supersededBySha256: "b".repeat(64),
      supersededAt: new Date("2026-12-10T00:00:00.000Z"),
    });
    expect(version?.snapshot).toMatchObject({
      contentMarkdown: "# Old\n",
      publicationDate: "2024-01-02T00:00:00.000Z",
      collectedAt: "2026-12-04T10:00:00.000Z",
    });
    // Re-importing the same content is not a new version.
    expect(documentVersionRecord(previous, { ...next, contentSha256: "c".repeat(64) })).toBeNull();
  });

  it("does not write during a dry run", async () => {
    let writes = 0;
    const root = resolve("corpus");
    const manifestPath = resolve(root, "manifest.jsonl");
    const documentPath = resolve(root, "documents", "amoxicilline", "MED013__SRC_ANPP__RCP.md");
    const result = await importDocuments(
      {
        root,
        manifest: manifestPath,
        limit: null,
        medicineIds: [],
        artifactId: null,
        dryRun: true,
      },
      {
        readFile: async (path) => {
          if (path === manifestPath) return `${JSON.stringify(ROW)}\n`;
          if (path === documentPath) return MARKDOWN;
          throw new Error(`Unexpected path ${path}`);
        },
        write: async () => {
          writes += 1;
        },
      },
    );
    expect(result).toEqual({ selected: 1, written: 0 });
    expect(writes).toBe(0);
  });
});
