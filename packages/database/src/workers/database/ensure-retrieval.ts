/**
 * Idempotent DDL for the owner-approved retrieval extension.
 *
 * GhostInit owns `packages/database/src/schema/index.ts`, so the retrieval
 * tables cannot be registered with drizzle-kit. This worker is the canonical
 * migration path: it is safe to run repeatedly and must be run before the
 * first ingest and after any change to `schema/retrieval.ts`.
 *
 *   bun run retrieval:ensure-schema
 */
import { pool } from "@repo/database";

const MARKER = "--retrieval-schema";

const DDL = `
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS retrieval_documents (
  artifact_id        text PRIMARY KEY,
  document_id        text NOT NULL,
  part_id            text,
  source_id          text NOT NULL,
  source_name        text NOT NULL,
  authority_level    smallint NOT NULL,
  authority_tier     text,
  jurisdiction       text,
  document_type      text NOT NULL,
  language           text NOT NULL,
  medicine_ids       text[] NOT NULL DEFAULT '{}',
  medicine_names     text[] NOT NULL DEFAULT '{}',
  inn                text,
  brand_name         text,
  strength_form      text,
  title              text NOT NULL,
  source_urls        text[] NOT NULL DEFAULT '{}',
  publication_date   timestamptz,
  collected_at       timestamptz,
  revision_date      timestamptz,
  content_sha256     text NOT NULL,
  content_markdown   text NOT NULL,
  metadata           jsonb NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS retrieval_document_versions (
  version_id           text PRIMARY KEY,
  artifact_id          text NOT NULL,
  document_id          text NOT NULL,
  content_sha256       text NOT NULL,
  superseded_by_sha256 text,
  publication_date     timestamptz,
  collected_at         timestamptz,
  revision_date        timestamptz,
  snapshot             jsonb NOT NULL,
  superseded_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS retrieval_document_versions_artifact_sha_idx
  ON retrieval_document_versions (artifact_id, content_sha256);
CREATE INDEX IF NOT EXISTS retrieval_document_versions_artifact_idx
  ON retrieval_document_versions (artifact_id);
CREATE INDEX IF NOT EXISTS retrieval_document_versions_superseded_at_idx
  ON retrieval_document_versions (superseded_at);

CREATE TABLE IF NOT EXISTS retrieval_source_files (
  document_id   text PRIMARY KEY,
  medicine_id   text,
  source_id     text NOT NULL,
  source_url    text,
  final_url     text,
  file_path     text NOT NULL,
  content_type  text,
  file_size     integer,
  sha256        text,
  collected_at  timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS retrieval_source_files_source_idx
  ON retrieval_source_files (source_id);

CREATE TABLE IF NOT EXISTS retrieval_annotation_layers (
  id           bigserial PRIMARY KEY,
  user_id      text NOT NULL,
  artifact_id  text NOT NULL,
  chunk_id     text NOT NULL,
  document_id  text,
  base_sha256  text,
  bundle       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS retrieval_annotation_layers_user_artifact_idx
  ON retrieval_annotation_layers (user_id, artifact_id);

CREATE TABLE IF NOT EXISTS retrieval_chunks (
  chunk_id               text PRIMARY KEY,
  chunk_uid              text NOT NULL DEFAULT '',
  document_uid           text NOT NULL DEFAULT '',
  legacy_chunk_id        text,
  identity_version       text NOT NULL DEFAULT 'legacy',
  artifact_id            text NOT NULL REFERENCES retrieval_documents(artifact_id) ON DELETE CASCADE,
  section_code           text NOT NULL,
  section_codes          text[] NOT NULL DEFAULT '{}',
  section_heading        text NOT NULL,
  section_path           text NOT NULL,
  section_source         text NOT NULL DEFAULT 'heading',
  section_confidence     double precision NOT NULL DEFAULT 1,
  section_mixed          boolean NOT NULL DEFAULT false,
  context_key            text NOT NULL DEFAULT '',
  ordinal                integer NOT NULL,
  content                text NOT NULL,
  contextualized_content text NOT NULL,
  content_hash           text NOT NULL,
  term_count             integer NOT NULL,
  token_estimate         integer NOT NULL,
  language               text NOT NULL,
  medicine_ids           text[] NOT NULL DEFAULT '{}',
  medicine_names         text[] NOT NULL DEFAULT '{}',
  source_id              text NOT NULL,
  source_name            text NOT NULL,
  authority_level        smallint NOT NULL,
  document_type          text NOT NULL,
  source_urls            text[] NOT NULL DEFAULT '{}',
  embedding_model        text NOT NULL,
  embedding_revision     text,
  embedding              halfvec(1024) NOT NULL,
  injection_risk         boolean NOT NULL DEFAULT false,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS retrieval_chunk_terms (
  chunk_id  text NOT NULL REFERENCES retrieval_chunks(chunk_id) ON DELETE CASCADE,
  term      text NOT NULL,
  tf        integer NOT NULL,
  PRIMARY KEY (chunk_id, term)
);

CREATE TABLE IF NOT EXISTS retrieval_index_meta (
  embedding_model          text PRIMARY KEY,
  embedding_revision       text,
  chunk_count              integer NOT NULL,
  average_document_length  double precision NOT NULL,
  tokenizer_version        text NOT NULL,
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS retrieval_chunks_embedding_hnsw
  ON retrieval_chunks USING hnsw (embedding halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Existing databases were created before the embedding revision was recorded.
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS embedding_revision text;
ALTER TABLE retrieval_index_meta
  ADD COLUMN IF NOT EXISTS embedding_revision text;

-- Packed chunks cover several sections, so the section filter is an overlap
-- test over an array. The column is added separately for databases created
-- before it existed.
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS section_codes text[] NOT NULL DEFAULT '{}';
UPDATE retrieval_chunks SET section_codes = ARRAY[section_code] WHERE section_codes = '{}';

-- Content-addressed identity, added beside the legacy positional id so the
-- committed benchmark and stored citations keep resolving during migration.
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS chunk_uid text NOT NULL DEFAULT '';
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS document_uid text NOT NULL DEFAULT '';
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS legacy_chunk_id text;
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS identity_version text NOT NULL DEFAULT 'legacy';
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS section_source text NOT NULL DEFAULT 'heading';
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS section_confidence double precision NOT NULL DEFAULT 1;
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS section_mixed boolean NOT NULL DEFAULT false;
ALTER TABLE retrieval_chunks
  ADD COLUMN IF NOT EXISTS context_key text NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS retrieval_chunks_chunk_uid_idx
  ON retrieval_chunks (chunk_uid)
  WHERE chunk_uid <> '';
CREATE INDEX IF NOT EXISTS retrieval_chunks_document_uid_idx
  ON retrieval_chunks (document_uid);

CREATE TABLE IF NOT EXISTS retrieval_chunk_identity_history (
  id                 bigserial PRIMARY KEY,
  chunk_id           text NOT NULL,
  previous_chunk_uid text NOT NULL,
  next_chunk_uid     text NOT NULL,
  artifact_id        text NOT NULL,
  observed_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS retrieval_chunk_identity_history_chunk_idx
  ON retrieval_chunk_identity_history (chunk_id);
CREATE INDEX IF NOT EXISTS retrieval_chunk_identity_history_artifact_idx
  ON retrieval_chunk_identity_history (artifact_id);

CREATE TABLE IF NOT EXISTS retrieval_chunk_id_map (
  legacy_chunk_id text PRIMARY KEY,
  chunk_uid       text NOT NULL,
  document_uid    text NOT NULL,
  artifact_id     text NOT NULL,
  status          text NOT NULL DEFAULT 'current',
  mapped_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS retrieval_chunk_id_map_uid_idx
  ON retrieval_chunk_id_map (chunk_uid);
CREATE INDEX IF NOT EXISTS retrieval_chunk_id_map_status_idx
  ON retrieval_chunk_id_map (status);

CREATE INDEX IF NOT EXISTS retrieval_chunks_medicine_ids_idx
  ON retrieval_chunks USING gin (medicine_ids);
CREATE INDEX IF NOT EXISTS retrieval_chunks_section_codes_idx
  ON retrieval_chunks USING gin (section_codes);
CREATE INDEX IF NOT EXISTS retrieval_chunks_artifact_idx
  ON retrieval_chunks (artifact_id);
CREATE INDEX IF NOT EXISTS retrieval_chunks_source_idx
  ON retrieval_chunks (source_id);
CREATE INDEX IF NOT EXISTS retrieval_chunks_section_idx
  ON retrieval_chunks (section_code);
CREATE INDEX IF NOT EXISTS retrieval_chunks_language_idx
  ON retrieval_chunks (language);
CREATE INDEX IF NOT EXISTS retrieval_chunk_terms_term_idx
  ON retrieval_chunk_terms (term);

CREATE TABLE IF NOT EXISTS retrieval_aliases (
  alias_norm    text PRIMARY KEY,
  alias_raw     text NOT NULL,
  dci_norms     text[] NOT NULL DEFAULT '{}',
  dci_labels    text[] NOT NULL DEFAULT '{}',
  medicine_ids  text[] NOT NULL DEFAULT '{}',
  ambiguous     boolean NOT NULL DEFAULT false,
  source_id     text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS retrieval_aliases_ambiguous_idx
  ON retrieval_aliases (ambiguous);

-- retrieval_products shipped briefly with the registration number as the
-- primary key, which cannot represent one dossier carrying several brand
-- names. The table is a rebuildable projection of the two register CSVs, so a
-- shape change drops it instead of migrating derived rows in place.
DO $$
BEGIN
  IF to_regclass('public.retrieval_products') IS NOT NULL
     AND (
       NOT EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'retrieval_products'
           AND column_name = 'product_key'
       )
       OR NOT EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'retrieval_products'
           AND column_name = 'brand_norm'
       )
     ) THEN
    DROP TABLE retrieval_products;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS retrieval_products (
  product_key          text PRIMARY KEY,
  registration_number  text NOT NULL,
  registration_norm    text NOT NULL,
  brand                text NOT NULL,
  brand_norm           text NOT NULL,
  dci                  text,
  dci_norm             text,
  dci_code             text,
  form                 text,
  dosage               text,
  pack                 text,
  schedule             text,
  holder               text,
  holder_country       text,
  product_type         text,
  registration_status  text NOT NULL,
  withdrawal_date      text,
  withdrawal_reason    text,
  shelf_life           text,
  observation          text,
  is_combination       boolean NOT NULL DEFAULT false,
  in_scope             boolean NOT NULL DEFAULT false,
  medicine_ids         text[] NOT NULL DEFAULT '{}',
  sources              text[] NOT NULL DEFAULT '{}',
  source_sheet         text,
  source_dates         jsonb,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- Existing databases predate the per-source provenance dates column.
ALTER TABLE retrieval_products
  ADD COLUMN IF NOT EXISTS source_dates jsonb;

CREATE INDEX IF NOT EXISTS retrieval_products_registration_norm_idx
  ON retrieval_products (registration_norm);
CREATE INDEX IF NOT EXISTS retrieval_products_brand_norm_idx
  ON retrieval_products (brand_norm);
CREATE INDEX IF NOT EXISTS retrieval_products_dci_norm_idx
  ON retrieval_products (dci_norm);
CREATE INDEX IF NOT EXISTS retrieval_products_status_idx
  ON retrieval_products (registration_status);

CREATE TABLE IF NOT EXISTS retrieval_interactions (
  pair_key         text PRIMARY KEY,
  a_label          text NOT NULL,
  a_norm           text NOT NULL,
  a_kind           text NOT NULL,
  b_label          text NOT NULL,
  b_norm           text NOT NULL,
  b_kind           text NOT NULL,
  severity         text NOT NULL,
  severity_rank    smallint NOT NULL,
  severity_labels  text[] NOT NULL DEFAULT '{}',
  risk_text        text,
  source_pages     integer[] NOT NULL DEFAULT '{}',
  source_id        text NOT NULL,
  source_url       text NOT NULL,
  edition          text NOT NULL,
  medicine_ids     text[] NOT NULL DEFAULT '{}',
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS retrieval_interactions_a_norm_idx
  ON retrieval_interactions (a_norm);
CREATE INDEX IF NOT EXISTS retrieval_interactions_b_norm_idx
  ON retrieval_interactions (b_norm);
CREATE INDEX IF NOT EXISTS retrieval_interactions_severity_rank_idx
  ON retrieval_interactions (severity_rank);

ALTER TABLE retrieval_interactions
  ADD COLUMN IF NOT EXISTS source_pages integer[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS retrieval_interaction_classes (
  substance_norm   text NOT NULL,
  substance_label  text NOT NULL,
  class_norm       text NOT NULL,
  class_label      text NOT NULL,
  source_id        text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (substance_norm, class_norm)
);

CREATE INDEX IF NOT EXISTS retrieval_interaction_classes_class_norm_idx
  ON retrieval_interaction_classes (class_norm);

`;

async function main(): Promise<void> {
  if (!process.argv.includes(MARKER)) {
    throw new Error(`Run this worker through: bun run retrieval:ensure-schema (missing ${MARKER})`);
  }
  const startedAt = performance.now();
  await pool.query(DDL);
  console.log(
    JSON.stringify({
      ok: true,
      schema: "retrieval",
      elapsedMs: Math.round(performance.now() - startedAt),
    }),
  );
}

main()
  .then(async () => {
    await pool.end();
  })
  .catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
  });
