import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  doublePrecision,
  halfvec,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Retrieval tables.
 *
 * This file is exported as `@repo/database/retrieval` because
 * `src/schema/index.ts` is generator-owned by GhostInit and cannot be edited.
 * The matching DDL lives in `src/workers/database/ensure-retrieval.ts`; those
 * two files must change together.
 *
 * Vectors are BGE-M3 dense embeddings stored as `halfvec(1024)`; the lexical
 * arm is a real BM25 inverted index (`retrieval_chunk_terms`), not `ts_rank`.
 * The pinned model revision is stored beside the model name so vectors from
 * two revisions can never be mixed silently.
 */

export const retrievalDocuments = pgTable("retrieval_documents", {
  artifactId: text("artifact_id").primaryKey(),
  documentId: text("document_id").notNull(),
  partId: text("part_id"),
  sourceId: text("source_id").notNull(),
  sourceName: text("source_name").notNull(),
  authorityLevel: smallint("authority_level").notNull(),
  authorityTier: text("authority_tier"),
  jurisdiction: text("jurisdiction"),
  documentType: text("document_type").notNull(),
  language: text("language").notNull(),
  medicineIds: text("medicine_ids")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  medicineNames: text("medicine_names")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  inn: text("inn"),
  brandName: text("brand_name"),
  strengthForm: text("strength_form"),
  title: text("title").notNull(),
  sourceUrls: text("source_urls")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  publicationDate: timestamp("publication_date", { withTimezone: true }),
  collectedAt: timestamp("collected_at", { withTimezone: true }),
  revisionDate: timestamp("revision_date", { withTimezone: true }),
  contentSha256: text("content_sha256").notNull(),
  contentMarkdown: text("content_markdown").notNull(),
  metadata: jsonb("metadata").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Superseded document snapshots.
 *
 * `retrieval_documents` keeps one live row per artifact, so a revised notice
 * would otherwise overwrite its predecessor in place. Every write whose
 * content hash changes archives the outgoing row here first: the snapshot is
 * the full previous row (dates stringified), keyed by artifact plus hash. That
 * is what makes "what did this document say before, and when did it change"
 * answerable without touching the live retrieval path.
 */
export const retrievalDocumentVersions = pgTable(
  "retrieval_document_versions",
  {
    versionId: text("version_id").primaryKey(),
    artifactId: text("artifact_id").notNull(),
    documentId: text("document_id").notNull(),
    contentSha256: text("content_sha256").notNull(),
    supersededBySha256: text("superseded_by_sha256"),
    publicationDate: timestamp("publication_date", { withTimezone: true }),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    revisionDate: timestamp("revision_date", { withTimezone: true }),
    snapshot: jsonb("snapshot").notNull(),
    supersededAt: timestamp("superseded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("retrieval_document_versions_artifact_sha_idx").on(
      table.artifactId,
      table.contentSha256,
    ),
    index("retrieval_document_versions_artifact_idx").on(table.artifactId),
    index("retrieval_document_versions_superseded_at_idx").on(table.supersededAt),
  ],
);

/**
 * The original collected file behind a clean document.
 *
 * The cleaning manifest keeps only the clean Markdown; the source document id
 * joins back to the collection metadata, where the raw file path, the true
 * source URL and the content hash live. The viewer resolves a chunk to its
 * artifact, the artifact to this row, and this row to a stored object.
 */
export const retrievalSourceFiles = pgTable(
  "retrieval_source_files",
  {
    documentId: text("document_id").primaryKey(),
    medicineId: text("medicine_id"),
    sourceId: text("source_id").notNull(),
    sourceUrl: text("source_url"),
    finalUrl: text("final_url"),
    filePath: text("file_path").notNull(),
    contentType: text("content_type"),
    fileSize: integer("file_size"),
    sha256: text("sha256"),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("retrieval_source_files_source_idx").on(table.sourceId)],
);

/**
 * Saved annotation layers for the source-document viewer.
 *
 * One row per user and artifact: the viewer's annotation bundle is stored as
 * our own JSON envelope (binary resources base64-encoded), keyed by the
 * document version it was made on so a stale layer can be recognized.
 */
export const retrievalAnnotationLayers = pgTable(
  "retrieval_annotation_layers",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").notNull(),
    artifactId: text("artifact_id").notNull(),
    chunkId: text("chunk_id").notNull(),
    documentId: text("document_id"),
    baseSha256: text("base_sha256"),
    bundle: jsonb("bundle").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("retrieval_annotation_layers_user_artifact_idx").on(table.userId, table.artifactId),
  ],
);

export const retrievalChunks = pgTable(
  "retrieval_chunks",
  {
    chunkId: text("chunk_id").primaryKey(),
    /**
     * Stable content-addressed identity. `chunk_id` stays the legacy
     * positional key so stored citations and the committed benchmark keep
     * working; new code resolves through `chunk_uid`.
     */
    chunkUid: text("chunk_uid").notNull().default(""),
    documentUid: text("document_uid").notNull().default(""),
    legacyChunkId: text("legacy_chunk_id"),
    identityVersion: text("identity_version").notNull().default("legacy"),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => retrievalDocuments.artifactId, { onDelete: "cascade" }),
    sectionCode: text("section_code").notNull(),
    sectionCodes: text("section_codes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sectionHeading: text("section_heading").notNull(),
    sectionPath: text("section_path").notNull(),
    sectionSource: text("section_source").notNull().default("heading"),
    sectionConfidence: doublePrecision("section_confidence").notNull().default(1),
    sectionMixed: boolean("section_mixed").notNull().default(false),
    /** The note key actually used to build `contextualized_content`. */
    contextKey: text("context_key").notNull().default(""),
    ordinal: integer("ordinal").notNull(),
    content: text("content").notNull(),
    contextualizedContent: text("contextualized_content").notNull(),
    contentHash: text("content_hash").notNull(),
    termCount: integer("term_count").notNull(),
    tokenEstimate: integer("token_estimate").notNull(),
    language: text("language").notNull(),
    medicineIds: text("medicine_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    medicineNames: text("medicine_names")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sourceId: text("source_id").notNull(),
    sourceName: text("source_name").notNull(),
    authorityLevel: smallint("authority_level").notNull(),
    documentType: text("document_type").notNull(),
    sourceUrls: text("source_urls")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    embeddingModel: text("embedding_model").notNull(),
    embeddingRevision: text("embedding_revision"),
    embedding: halfvec("embedding", { dimensions: 1024 }).notNull(),
    injectionRisk: boolean("injection_risk").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("retrieval_chunks_artifact_idx").on(table.artifactId),
    index("retrieval_chunks_source_idx").on(table.sourceId),
    index("retrieval_chunks_section_idx").on(table.sectionCode),
    index("retrieval_chunks_language_idx").on(table.language),
    // The partial predicate matches the canonical DDL: legacy rows share the
    // empty default, so a full unique index would allow only one of them.
    uniqueIndex("retrieval_chunks_chunk_uid_idx")
      .on(table.chunkUid)
      .where(sql`${table.chunkUid} <> ''`),
    index("retrieval_chunks_document_uid_idx").on(table.documentUid),
    // These three exist in the canonical DDL; a schema without them lets
    // drizzle-kit drop the dense-retrieval HNSW index and the filter GIN indexes.
    index("retrieval_chunks_embedding_hnsw")
      .using("hnsw", table.embedding.op("halfvec_cosine_ops"))
      .with({ m: 16, ef_construction: 64 }),
    index("retrieval_chunks_medicine_ids_idx").using("gin", table.medicineIds),
    index("retrieval_chunks_section_codes_idx").using("gin", table.sectionCodes),
  ],
);

/**
 * Every time a legacy `chunk_id` is reused for a different chunk identity, the
 * previous identity is recorded here before the row is overwritten. This is
 * what makes the positional legacy id auditable instead of silently lossy.
 */
export const retrievalChunkIdentityHistory = pgTable(
  "retrieval_chunk_identity_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    chunkId: text("chunk_id").notNull(),
    previousChunkUid: text("previous_chunk_uid").notNull(),
    nextChunkUid: text("next_chunk_uid").notNull(),
    artifactId: text("artifact_id").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("retrieval_chunk_identity_history_chunk_idx").on(table.chunkId),
    index("retrieval_chunk_identity_history_artifact_idx").on(table.artifactId),
  ],
);

/**
 * Legacy-to-current identity map. The benchmark and stored citations resolve
 * a legacy id through this table; an ambiguous legacy id is never guessed.
 */
export const retrievalChunkIdMap = pgTable(
  "retrieval_chunk_id_map",
  {
    legacyChunkId: text("legacy_chunk_id").primaryKey(),
    chunkUid: text("chunk_uid").notNull(),
    documentUid: text("document_uid").notNull(),
    artifactId: text("artifact_id").notNull(),
    /** `current`, `superseded`, or `ambiguous`. */
    status: text("status").notNull().default("current"),
    mappedAt: timestamp("mapped_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("retrieval_chunk_id_map_uid_idx").on(table.chunkUid),
    index("retrieval_chunk_id_map_status_idx").on(table.status),
  ],
);

/**
 * BM25 postings. One row per distinct term in a chunk. `tf` is the raw term
 * frequency; document length lives on `retrieval_chunks.term_count`.
 */
export const retrievalChunkTerms = pgTable(
  "retrieval_chunk_terms",
  {
    chunkId: text("chunk_id")
      .notNull()
      .references(() => retrievalChunks.chunkId, { onDelete: "cascade" }),
    term: text("term").notNull(),
    tf: integer("tf").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.chunkId, table.term] }),
    index("retrieval_chunk_terms_term_idx").on(table.term),
  ],
);

export const retrievalIndexMeta = pgTable("retrieval_index_meta", {
  embeddingModel: text("embedding_model").primaryKey(),
  embeddingRevision: text("embedding_revision"),
  chunkCount: integer("chunk_count").notNull(),
  averageDocumentLength: doublePrecision("average_document_length").notNull(),
  tokenizerVersion: text("tokenizer_version").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Brand-to-substance aliases for query expansion.
 *
 * The corpus is written with substance names (`paracétamol`) while a user
 * asks with the Algerian brand (`DOLKO`). Measured: 36.1% of the 2,144 known
 * brands never occur anywhere in the indexed text, so neither retrieval arm
 * can reach them. This table lets the lexical arm append the substance terms
 * the brand stands for.
 *
 * `alias_norm` is folded with the same `lexical-fold-v1` analyser as the
 * postings, so an alias and a chunk term cannot live in different token
 * spaces. `ambiguous` is true when one brand covers more than one substance
 * (combination products); those are surfaced to the agent instead of expanded,
 * because silently picking one sense is how a combination product gets dosed
 * as a single agent.
 */
export const retrievalAliases = pgTable(
  "retrieval_aliases",
  {
    aliasNorm: text("alias_norm").primaryKey(),
    aliasRaw: text("alias_raw").notNull(),
    /** Folded substance labels this alias expands to; empty when ambiguous. */
    dciNorms: text("dci_norms")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Display labels, kept so the agent can name the substance it searched. */
    dciLabels: text("dci_labels")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    medicineIds: text("medicine_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ambiguous: boolean("ambiguous").notNull().default(false),
    sourceId: text("source_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("retrieval_aliases_ambiguous_idx").on(table.ambiguous)],
);

/**
 * The Algerian product register, merged from the Ministry nomenclature and
 * Pharm'Net.
 *
 * These are facts similarity search answers badly: whether a product is still
 * registered, which dispensing schedule it sits on, whether it is a generic or
 * a reference product, and how many brands share a substance. The agent reads
 * them through a deterministic lookup, not by retrieving a prose chunk.
 *
 * The two sources overlap on 9,448 registration numbers and are complementary
 * rather than redundant: the nomenclature carries withdrawal dates and
 * reasons, Pharm'Net carries observations. Nomenclature wins where they
 * disagree; the importer reports disagreements instead of hiding them.
 */
export const retrievalProducts = pgTable(
  "retrieval_products",
  {
    /**
     * Registration number plus brand and dosage. The registration number alone
     * is not unique in the source register: one dossier can carry several brand
     * names (`LYANA` and `YASMINE` share `285/11 H 078/21`), so keying on it
     * silently dropped a brand. Pack variants stay one row; the register answer
     * is about the product, not each box size.
     */
    productKey: text("product_key").primaryKey(),
    registrationNumber: text("registration_number").notNull(),
    /** Folded registration number without spaces; lookup matches this. */
    registrationNorm: text("registration_norm").notNull(),
    brand: text("brand").notNull(),
    /** Accent- and case-folded brand; lookup matches this. */
    brandNorm: text("brand_norm").notNull(),
    dci: text("dci"),
    /** Accent- and case-folded substance; lookup matches this. */
    dciNorm: text("dci_norm"),
    dciCode: text("dci_code"),
    form: text("form"),
    dosage: text("dosage"),
    pack: text("pack"),
    /** `LISTE I`, `LISTE II`, `STUPEFIANT`, or null. */
    schedule: text("schedule"),
    holder: text("holder"),
    holderCountry: text("holder_country"),
    /** `GE` (generic), `RE` (reference), `BIO`, or null. */
    productType: text("product_type"),
    /** `registered`, `withdrawn`, `non_renewed`, or `unknown`. */
    registrationStatus: text("registration_status").notNull(),
    withdrawalDate: text("withdrawal_date"),
    withdrawalReason: text("withdrawal_reason"),
    shelfLife: text("shelf_life"),
    observation: text("observation"),
    isCombination: boolean("is_combination").notNull().default(false),
    inScope: boolean("in_scope").notNull().default(false),
    medicineIds: text("medicine_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sources: text("sources")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sourceSheet: text("source_sheet"),
    /**
     * Per-source provenance dates: source id -> ISO collected/verified date
     * (e.g. `{ SANTE_MSP: "2026-11-20T12:53:48", PHARMNET_CATALOG: "..." }`).
     * Nullable: a product carried by a catalogue without a date keeps null
     * rather than borrowing another source's date. Mirrored in
     * `ensure-retrieval.ts`; populate via `retrieval:import-registry`.
     * Applied by `retrieval:ensure-schema` (the canonical migration path
     * for retrieval tables), not by a Drizzle migration file.
     */
    sourceDates: jsonb("source_dates").$type<Record<string, string> | null>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("retrieval_products_registration_norm_idx").on(table.registrationNorm),
    index("retrieval_products_brand_norm_idx").on(table.brandNorm),
    index("retrieval_products_dci_norm_idx").on(table.dciNorm),
    index("retrieval_products_status_idx").on(table.registrationStatus),
  ],
);

/**
 * The ANSM Thesaurus of drug interactions, one row per unique pair.
 *
 * This is a *foreign institutional* reference (authority level 3): it
 * supplements the Algerian SmPC and never replaces it. Rows are parsed
 * offline from the official PDFs by `tooling/cleaning-lab/thesaurus.py` and
 * imported by `retrieval:import-interactions`; nothing writes them at request
 * time.
 *
 * `severity_rank` follows ANSM's four constraint levels, most severe first:
 * 1 contre-indication, 2 association déconseillée, 3 précaution d'emploi,
 * 4 à prendre en compte. A pair that carries several levels keeps the most
 * severe rank and every label in `severity_labels`, so a warning is never
 * downgraded.
 */
export const retrievalInteractions = pgTable(
  "retrieval_interactions",
  {
    /** Sorted `a_norm|b_norm`, so a mirrored entry cannot create a second row. */
    pairKey: text("pair_key").primaryKey(),
    aLabel: text("a_label").notNull(),
    aNorm: text("a_norm").notNull(),
    /** `substance` or `class`. */
    aKind: text("a_kind").notNull(),
    bLabel: text("b_label").notNull(),
    bNorm: text("b_norm").notNull(),
    bKind: text("b_kind").notNull(),
    severity: text("severity").notNull(),
    severityRank: smallint("severity_rank").notNull(),
    severityLabels: text("severity_labels")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    riskText: text("risk_text"),
    /**
     * Source PDF page(s) the passage was read from. The offline parser emits
     * them; they locate the verbatim `risk_text` inside the published edition.
     * Empty when the parser could not attribute a page.
     */
    sourcePages: integer("source_pages")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    sourceId: text("source_id").notNull(),
    sourceUrl: text("source_url").notNull(),
    edition: text("edition").notNull(),
    medicineIds: text("medicine_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("retrieval_interactions_a_norm_idx").on(table.aNorm),
    index("retrieval_interactions_b_norm_idx").on(table.bNorm),
    index("retrieval_interactions_severity_rank_idx").on(table.severityRank),
  ],
);

/**
 * Substance-to-therapeutic-class membership from the Thesaurus class index.
 *
 * The Thesaurus states many interactions at class level ("antivitamines K +
 * ..."). A lookup for a substance must therefore expand to its classes, or it
 * silently misses the interaction.
 */
export const retrievalInteractionClasses = pgTable(
  "retrieval_interaction_classes",
  {
    substanceNorm: text("substance_norm").notNull(),
    substanceLabel: text("substance_label").notNull(),
    classNorm: text("class_norm").notNull(),
    classLabel: text("class_label").notNull(),
    sourceId: text("source_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.substanceNorm, table.classNorm] }),
    index("retrieval_interaction_classes_class_norm_idx").on(table.classNorm),
  ],
);

/**
 * Knowledge-graph entities are a sidecar of retrieval, not a retrieval arm.
 * They live in a separate module so the retrieval contract stays small, but
 * are re-exported here because `schema/index.ts` is generated.
 */
export * from "./kg";

/** Convenience re-export so adapter code can import one type. */
export type RetrievalDocumentRow = typeof retrievalDocuments.$inferSelect;
export type RetrievalChunkRow = typeof retrievalChunks.$inferSelect;
export type RetrievalChunkTermRow = typeof retrievalChunkTerms.$inferSelect;
export type RetrievalInteractionRow = typeof retrievalInteractions.$inferSelect;
export type RetrievalInteractionClassRow = typeof retrievalInteractionClasses.$inferSelect;
