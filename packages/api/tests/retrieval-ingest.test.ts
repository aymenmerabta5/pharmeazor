import { describe, expect, it } from "bun:test";

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readRetrievalRuntimeConfig } from "../src/adapters/retrieval/config";
import {
  describeEmbeddingSpace,
  planEmbeddingSpaceWrite,
  rebuildBackupFileName,
  type EmbeddingSpace,
} from "../src/workers/retrieval/embedding-space";
import {
  hasValidNoteProvenance,
  isLegacyUnprovenancedNote,
  parseOptions,
  readContextNotesFile,
  requireHttpEmbeddingRevision,
  resolveIngestEmbeddingRevision,
  validateProvenancedNoteRecord,
} from "../src/workers/retrieval/ingest";

/**
 * The ingest worker must never mix two embedding spaces in one index. These
 * tests cover the decision that runs before any write, and the CLI rules that
 * make `--rebuild` an explicit, full-run-only action. The database loop itself
 * needs PostgreSQL and is not exercised here.
 */

const MODEL = "BAAI/bge-m3";
const PINNED: EmbeddingSpace = { model: MODEL, revision: "5617a9f6", chunks: 120 };
const UNPINNED: EmbeddingSpace = { model: MODEL, revision: null, chunks: 12 };
const OTHER_MODEL: EmbeddingSpace = { model: "another-embedder", revision: null, chunks: 3 };

const INCOMING = { model: MODEL, revision: "5617a9f6" } as const;

describe("ingest embedding-space guard", () => {
  it("proceeds on an empty index", () => {
    expect(planEmbeddingSpaceWrite([], INCOMING, { rebuild: false, full: true })).toEqual([]);
  });

  it("proceeds when every stored row matches the incoming model and revision", () => {
    expect(planEmbeddingSpaceWrite([PINNED], INCOMING, { rebuild: false, full: true })).toEqual([]);
  });

  it("rejects a null incoming revision against a pinned index", () => {
    expect(() =>
      planEmbeddingSpaceWrite(
        [PINNED],
        { model: MODEL, revision: null },
        {
          rebuild: false,
          full: true,
        },
      ),
    ).toThrow(/5617a9f6/);
    expect(() =>
      planEmbeddingSpaceWrite(
        [PINNED],
        { model: MODEL, revision: null },
        {
          rebuild: false,
          full: true,
        },
      ),
    ).toThrow(/no revision/);
  });

  it("rejects a revision change even on a full run", () => {
    expect(() =>
      planEmbeddingSpaceWrite(
        [PINNED],
        { model: MODEL, revision: "other" },
        {
          rebuild: false,
          full: true,
        },
      ),
    ).toThrow(/must never mix/);
  });

  it("rejects another model's vectors", () => {
    expect(() =>
      planEmbeddingSpaceWrite([OTHER_MODEL], INCOMING, { rebuild: false, full: true }),
    ).toThrow(/another-embedder/);
  });

  it("lists every stored space when the index is already mixed", () => {
    let message = "";
    try {
      planEmbeddingSpaceWrite([PINNED, UNPINNED], INCOMING, { rebuild: false, full: true });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("BAAI/bge-m3@5617a9f6 (120 chunk(s))");
    expect(message).toContain("BAAI/bge-m3@(no revision) (12 chunk(s))");
  });

  it("discards only the mismatched spaces when --rebuild is explicit", () => {
    expect(
      planEmbeddingSpaceWrite([PINNED, UNPINNED], INCOMING, { rebuild: true, full: true }),
    ).toEqual([UNPINNED]);
  });

  it("refuses --rebuild on a filtered run", () => {
    expect(() =>
      planEmbeddingSpaceWrite([PINNED], INCOMING, { rebuild: true, full: false }),
    ).toThrow(/full, unfiltered/);
  });

  it("names the model and revision of a space, including an unknown revision", () => {
    expect(describeEmbeddingSpace(PINNED)).toBe("BAAI/bge-m3@5617a9f6 (120 chunk(s))");
    expect(describeEmbeddingSpace(UNPINNED)).toBe("BAAI/bge-m3@(no revision) (12 chunk(s))");
  });
});

describe("operator-asserted embedding revision", () => {
  function incoming(env: Record<string, string> = {}) {
    const config = readRetrievalRuntimeConfig({
      RETRIEVAL_EMBEDDING_URL: "http://tei.test",
      ...env,
    } as NodeJS.ProcessEnv);
    return { model: config.embedding.model, revision: config.embedding.revision };
  }

  it("is unasserted by default, so a pinned index is refused", () => {
    const served = incoming();
    expect(served).toEqual({ model: MODEL, revision: null });
    expect(() => planEmbeddingSpaceWrite([PINNED], served, { rebuild: false, full: true })).toThrow(
      /no revision/,
    );
  });

  it("treats an empty value as unasserted", () => {
    expect(incoming({ RETRIEVAL_EMBEDDING_REVISION: "" }).revision).toBeNull();
    expect(incoming({ RETRIEVAL_EMBEDDING_REVISION: "   " }).revision).toBeNull();
  });

  it("proceeds when the assertion matches the stored revision", () => {
    expect(
      planEmbeddingSpaceWrite([PINNED], incoming({ RETRIEVAL_EMBEDDING_REVISION: "5617a9f6" }), {
        rebuild: false,
        full: true,
      }),
    ).toEqual([]);
  });

  it("trims the assertion before comparing it", () => {
    expect(
      planEmbeddingSpaceWrite([PINNED], incoming({ RETRIEVAL_EMBEDDING_REVISION: " 5617a9f6 " }), {
        rebuild: false,
        full: true,
      }),
    ).toEqual([]);
  });

  it("refuses when the assertion mismatches the stored revision", () => {
    expect(() =>
      planEmbeddingSpaceWrite([PINNED], incoming({ RETRIEVAL_EMBEDDING_REVISION: "other" }), {
        rebuild: false,
        full: true,
      }),
    ).toThrow(/must never mix/);
  });
});

describe("ingest CLI", () => {
  it("parses --rebuild and refuses it together with a filter", () => {
    expect(parseOptions(["--rebuild", "--dry-run"]).rebuild).toBe(true);
    expect(parseOptions(["--dry-run"]).rebuild).toBe(false);
    expect(() => parseOptions(["--rebuild", "--limit", "1"])).toThrow(/full, unfiltered/);
    expect(() => parseOptions(["--rebuild", "--medicine", "MED013"])).toThrow(/full, unfiltered/);
  });

  it("prunes by default on a full, unfiltered run only", () => {
    expect(parseOptions(["--dry-run"]).prune).toBe(true);
    expect(parseOptions(["--dry-run", "--no-prune"]).prune).toBe(false);
    expect(parseOptions(["--dry-run", "--limit", "1"]).prune).toBe(false);
    expect(parseOptions(["--dry-run", "--medicine", "MED013"]).prune).toBe(false);
    expect(parseOptions(["--dry-run", "--artifact", "ART1"]).prune).toBe(false);
    // Artifact-as-source corpora are not manifest-derived: no default prune.
    expect(parseOptions(["--dry-run", "--vectors", "some/dir", "--vectors-as-source"]).prune).toBe(
      false,
    );
    expect(() => parseOptions(["--prune", "--limit", "1"])).toThrow(/full, unfiltered/);
  });
});

describe("mandatory HTTP embedding revision (ingest only)", () => {
  it("trims and returns an asserted revision", () => {
    expect(requireHttpEmbeddingRevision(" 5617a9f6 ")).toBe("5617a9f6");
  });

  it("fails clearly when no revision is asserted", () => {
    expect(() => requireHttpEmbeddingRevision(null)).toThrow(/RETRIEVAL_EMBEDDING_REVISION/);
    expect(() => requireHttpEmbeddingRevision("")).toThrow(/RETRIEVAL_EMBEDDING_REVISION/);
    expect(() => requireHttpEmbeddingRevision("   ")).toThrow(/RETRIEVAL_EMBEDDING_REVISION/);
  });
});

describe("ingest embedding revision resolution", () => {
  it("keeps a precomputed artifact's null revision without demanding the HTTP assertion", () => {
    expect(
      resolveIngestEmbeddingRevision({ vectorSource: { revision: null }, httpRevision: null }),
    ).toBeNull();
  });

  it("keeps a precomputed artifact's own revision", () => {
    expect(
      resolveIngestEmbeddingRevision({
        vectorSource: { revision: "5617a9f6" },
        httpRevision: null,
      }),
    ).toBe("5617a9f6");
  });

  it("still requires the assertion on the HTTP path (no vector source)", () => {
    expect(() =>
      resolveIngestEmbeddingRevision({ vectorSource: null, httpRevision: null }),
    ).toThrow(/RETRIEVAL_EMBEDDING_REVISION/);
    expect(() =>
      resolveIngestEmbeddingRevision({ vectorSource: null, httpRevision: "   " }),
    ).toThrow(/RETRIEVAL_EMBEDDING_REVISION/);
    expect(resolveIngestEmbeddingRevision({ vectorSource: null, httpRevision: " 5617a9f6 " })).toBe(
      "5617a9f6",
    );
  });
});

describe("context note provenance at ingest", () => {
  const DOCUMENT =
    "# DOLIPRANE\n\n## 4.8 Effets indésirables\n\nLa dose maximale est de 1,5 g par prise.\n";
  const SHA = "a".repeat(64);
  const NOTE =
    "Rubrique 4.8 Effets indésirables du RCP de DOLIPRANE, qui décrit les fréquences et la dose de 1,5 g par prise pour cette spécialité.";

  it("accepts a fully provenanced, grounded v1 note (long summaries allowed)", () => {
    const record = {
      note: `${NOTE} ${"contexte ".repeat(80)}`,
      model: "m",
      promptVersion: "context-summary-v1",
      promptSha256: SHA,
    };
    expect(hasValidNoteProvenance(record)).toBe(true);
    expect(validateProvenancedNoteRecord(record, DOCUMENT, "fr")).toEqual([]);
  });

  it("tolerates a legacy unprovenanced note without validating it", () => {
    const record = { note: "Note legacy sans provenance avec dose de 999 mg inventée." };
    expect(isLegacyUnprovenancedNote(record)).toBe(true);
    expect(hasValidNoteProvenance(record)).toBe(false);
    expect(validateProvenancedNoteRecord(record, DOCUMENT, "fr")).toEqual([]);
  });

  it("rejects partial or malformed provenance", () => {
    const partial = validateProvenancedNoteRecord({ note: NOTE, model: "m" }, DOCUMENT, "fr");
    expect(partial).toContain("note has no prompt_version/prompt_profile provenance");
    expect(partial).toContain("note has no valid prompt_sha256 provenance");
    const badSha = validateProvenancedNoteRecord(
      { note: NOTE, model: "m", promptVersion: "context-summary-v1", promptSha256: "nope" },
      DOCUMENT,
      "fr",
    );
    expect(badSha).toContain("note has no valid prompt_sha256 provenance");
  });

  it("rejects unsupported numbers and wrong script when provenance is present", () => {
    const invented = validateProvenancedNoteRecord(
      {
        note: "Rubrique 4.8 Effets indésirables du RCP de DOLIPRANE avec une dose de 500 mg par prise pour cette spécialité.",
        model: "m",
        promptVersion: "context-summary-v1",
        promptSha256: SHA,
      },
      DOCUMENT,
      "fr",
    );
    expect(invented).toContain('number "500" is absent from the document');
    const wrongScript = validateProvenancedNoteRecord(
      { note: NOTE, model: "m", promptVersion: "context-summary-v1", promptSha256: SHA },
      DOCUMENT,
      "ar",
    );
    expect(wrongScript).toContain("note script latin is not ar");
  });

  it("reads notes with prompt_profile aliases, last-wins, and counts legacy rows", async () => {
    const dir = await mkdtemp(join(tmpdir(), "retrieval-notes-"));
    const path = join(dir, "notes.jsonl");
    await writeFile(
      path,
      [
        JSON.stringify({ context_key: "k-legacy", note: "ancienne note" }),
        JSON.stringify({
          context_key: "k-new",
          note: "nouvelle note",
          model: "m",
          prompt_profile: "context-summary-v1",
          prompt_sha256: SHA,
        }),
        JSON.stringify({ context_key: "k-dup", note: "legacy puis remplacée" }),
        JSON.stringify({
          context_key: "k-dup",
          note: "remplacée par une note prouvée",
          model: "m",
          prompt_version: "context-note-v2.1",
          prompt_sha256: SHA,
        }),
      ].join("\n"),
      "utf8",
    );
    const file = await readContextNotesFile(path);
    expect(file.textByKey.get("k-new")).toBe("nouvelle note");
    expect(file.recordsByKey.get("k-new")?.promptVersion).toBe("context-summary-v1");
    expect(file.textByKey.get("k-dup")).toBe("remplacée par une note prouvée");
    expect(file.legacyUnprovenancedNotes).toBe(1);
  });
});

describe("rebuild backup naming", () => {
  it("produces a timestamped JSON file name without colons", () => {
    const name = rebuildBackupFileName(new Date("2026-01-02T03:04:05.000Z"));
    expect(name).toBe("rebuild-backup-2026-01-02T03-04-05-000Z.json");
    expect(name).not.toContain(":");
  });
});
