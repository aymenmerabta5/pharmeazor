# Optional extensions - status

- Date: 2026-12-11
- Scope: the four optional extensions of the brief (revue d'ordonnance, fiche
  conseil au comptoir, suivi des versions d'une notice, autres classes
  thérapeutiques).
- Environment: Docker is not running, so no Postgres/Neo4j/Redis command was
  executed. `.env.local` was not read. Every runtime statement below is marked
  with what was actually run.

## Status

| Extension                       | Status                                               | Evidence / pointer                                                                                                                                                        |
| ------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Revue d'ordonnance              | Delivered: agent tool, no dedicated UI view          | `review_prescription` tool: bounded intake, register resolution with visible ambiguity, pairwise Thesaurus alerts with pages. See `docs/prescription-review.md`.          |
| Fiche conseil au comptoir       | Delivered: agent tool, unit-tested                   | `counseling_sheet` tool, `packages/modules/src/retrieval/counseling/` (French output, caps and length bounds), 24 + 8 focused tests. See `docs/counseling-sheet.md`.      |
| Suivi des versions d'une notice | Delivered (panel, route, demo, side-by-side compare) | `packages/api/src/retrieval/document-versions-http.ts`, the web/mobile versions panel and comparison, `packages/api/tests/document-versions-flow.test.ts`; runbook below. |
| Autres classes thérapeutiques   | Not implemented: requires new collection             | The collected corpus, register projection and R2 manifest are all scoped to the same 40 medicines in 3 classes (evidence below).                                          |

## Suivi des versions d'une notice

What exists:

- Storage: every re-import whose content hash changed archives the outgoing
  `retrieval_documents` row in `retrieval_document_versions` before replacing it
  (`packages/api/src/workers/retrieval/document-versions.ts`, called by both
  `retrieval:import:documents` and `retrieval:ingest`).
- Read path: authenticated, private, bounded `GET
  /api/agent/documents/versions?chunk=<chunk-id>`
  (`packages/api/src/retrieval/document-versions-http.ts`).
- UI: the versions panel in the source-document sheet on web and mobile, with
  an on-demand line diff of each archived snapshot against the live document,
  and a side-by-side comparison of any two snapshots (including the live
  document). Each side shows the archived Markdown, its dates and its hash; the
  line counts are the measured diff.
- Limits: no committed multi-version notice exists (the collection is closed),
  so the panel honestly shows "No earlier version is archived" until a changed
  document is re-imported. An as-of query is not delivered: the archive stores
  supersession time but no validity interval, so reconstructing "what was served
  on date X" would be a guess. The comparison therefore shows stored snapshots,
  not an as-of view.

### Reproducible demo without a database

`packages/api/tests/document-versions-flow.test.ts` drives the whole flow with
an in-memory store and injected route dependencies: v1 imported (no history),
v2 re-imported with a changed dosage (v1 archived under its own SHA-256), the
versions route serving live v2 plus archived v1 with the hash chain, and the
panel's line-diff input showing exactly the changed line.

```bash
cd packages/api
bun test --conditions=react-server --preload ../../scripts/test-env.ts tests/document-versions-flow.test.ts
```

Run on 2026-12-11: 2 pass, 0 fail, 21 expect() calls.

### Reproducing against a real Postgres - NOT RUN HERE

Docker/Postgres are not running in this environment, so none of these commands
was executed here. Replace `<artifact-id>` / `<chunk-id>` with a real document
and passage. Run them in Git Bash or WSL (they use `cp`, `sha256sum` and
`psql`); on PowerShell either use those equivalents or run the block under WSL.

```bash
# 0. Prerequisites: the development stack (Postgres 18.7 + pgvector) is up, the
#    schema is current, and the cleaning output is present -
#    tooling/cleaning-lab/output/manifest.jsonl plus the files its output_path
#    rows name. Regenerate it with the cleaning pipeline if the tree is empty.
#    DATABASE_URL comes from the operator environment; psql must be on PATH.
bun run db:push

# 1. Import v1 as it is committed.
bun run retrieval:import:documents -- --root tooling/cleaning-lab/output --artifact <artifact-id>

# 2. Make v2 with changed content: copy the corpus root to a scratch directory,
#    edit the clean Markdown of that artifact, and update its manifest line.
#    IMPORTANT: the importer trusts a manifest content_sha256 when present, so
#    either recompute it (sha256sum) or delete the field from that line so the
#    importer hashes the edited file. The artifact_id must stay the same.
cp -r tooling/cleaning-lab/output .versions-demo
#    edit .versions-demo/documents/<slug>/<file>.md and .versions-demo/manifest.jsonl

# 3. Re-import v2. A changed hash archives v1; the same hash is a plain upsert.
bun run retrieval:import:documents -- --root .versions-demo --artifact <artifact-id>

# 4. Check the archive (never print .env.local; DATABASE_URL is supplied by the shell).
psql "$DATABASE_URL" -c "select version_id, content_sha256, superseded_by_sha256, superseded_at from retrieval_document_versions where artifact_id = '<artifact-id>' order by superseded_at desc;"

# 5. Open the panel: bun run dev, http://localhost:3000, sign in, ask a question
#    that returns a passage of that document, open the source document and expand
#    "Versions". The panel lists the archive; choose two snapshots in "Compare
#    two versions" for the side-by-side view, or open a row's before/after diff.
bun run dev
```

Note: the versions panel resolves the chunk to the live document, so it works
right after the document re-import. The served passages keep the old text until
the chunks are re-ingested (`retrieval:ingest`) with fresh embeddings.

## Autres classes thérapeutiques

Verdict: **not implemented: requires new collection.** No notice, clean
document, chunk, embedding, benchmark question or graph row exists for a
medicine outside the 40 in three classes.

Evidence checked in this checkout (2026-12-11):

| Check                       | Result                                                                                                                                                                                         | Path                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Scope list                  | 40 medicines, 3 classes                                                                                                                                                                        | `docs/data/medicines.csv`                                        |
| Collection input list       | Same 40 medicines, 3 classes                                                                                                                                                                   | `tooling/collection-lab/data/input/medicines.csv`                |
| Collected raw corpus        | 40 medicine directories (plus `_shared`)                                                                                                                                                       | `tooling/collection-lab/data/raw/`                               |
| Cleaned corpus              | Generated, gitignored artifact: `manifest.jsonl` covers MED001-MED040 (624 rows, 561 with `output_path` on 2026-12-11); the `documents/` tree is not committed and can be absent after a clone | `tooling/cleaning-lab/output/manifest.jsonl`                     |
| Register projection         | `MedicineGroup` = 40; all 2,101 products map to MED001-MED040; `productScope: "in_scope"`                                                                                                      | `tooling/cleaning-lab/output/registry-graph/manifest.json`       |
| R2 manifest                 | `collection-raw` = 340 objects under one prefix; no fourth-class prefix                                                                                                                        | `docs/data/bucket-manifest.json`                                 |
| National nomenclature input | 5,425 products, 1,412 DCIs; 1,395 DCIs do not match the 40 target INNs                                                                                                                         | `tooling/collection-lab/data/input/nomenclature_algerienne.xlsx` |

The last row is the only register data outside the 40: the national
nomenclature input lists other classes. It carries no notices, no cleaned
documents, no chunks, no vectors, no golden questions and no graph rows, and the
application's register projection and R2 collection stay 40-scoped. Extending
therefore needs a new collection run:

1. Import one or more DCIs of the chosen class into the collection input
   (`tooling/collection-lab/README.md`, `import-meds`) and discover/download
   their ANPP notices (network access, owner approval).
2. Clean them with `tooling/cleaning-lab/`, then chunk/contextualise and embed.
3. Add golden questions and measure retrieval, name resolution and reasoning
   before touching the defaults.
4. Rebuild and apply the registry graph, then re-run the benchmark gates.

This is deferred by the owner decision in `docs/PLAN-REMEDIATION-W5-W6.md`
("official clinical coverage expansion - deferred").

## Not verified here

- Any real database state or multi-version notice: no Postgres is running.
- O1/O2 runtime behaviour: their code and tests are described in
  `docs/prescription-review.md` and the O2 record; neither was exercised
  against a live database or model in this environment.
