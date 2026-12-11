# Data delivery

**Decision: Cloudflare R2 is the delivery channel for corpus artifacts; the Git
repository delivers code, documentation and committed evaluation fixtures.**

The bucket is the `pharmeazor` bucket on Cloudflare R2, reached through its
S3-compatible API. The bucket name and credentials live in `.env.local` and are
never committed. `S3_ENDPOINT` is the account-level endpoint
(`https://<account>.r2.cloudflarestorage.com`); in this repository it is
configured with the bucket as a path suffix, which
`tooling/storage_lab/config.py` normalizes, and `STORAGE_BUCKET` names the
bucket.

## What the bucket holds

Measured on 2026-12-10 with `python tooling/bucket_operations.py status`; the
machine-readable copy is [`data/bucket-manifest.json`](./data/bucket-manifest.json).

| Dataset               | Prefix                       | Remote objects | Local files |
| --------------------- | ---------------------------- | -------------: | ----------: |
| collection-raw        | `collection-lab/raw/`        |            340 |         340 |
| collection-metadata   | `collection-lab/metadata/`   |             10 |          10 |
| collection-reports    | `collection-lab/reports/`    |             11 |          11 |
| collection-input      | `collection-lab/input/`      |              5 |           5 |
| collection-logs       | `collection-lab/logs/`       |              5 |           5 |
| collection-quarantine | `collection-lab/quarantine/` |              2 |           2 |
| cleaning-output       | `cleaning-lab/`              |          1,321 |       2,202 |
| embedding-output      | `embedding-lab/`             |             13 |          13 |

The manifest also records `collection-recon` and `collection-evaluation` at 0
remote / 0 local objects; its remote total is 1,707.

`status` reports "in sync" when the remote dataset carries its marker and the
local tree is non-empty; it does not compare object sets. The cleaning prefix
has fewer remote objects than local files, so the bucket must not be described
as a byte-for-byte mirror of the cleaning tree.

## Restore

```powershell
# Everything, or one group at a time.
python tooling/bucket_operations.py pull
python tooling/bucket_operations.py pull --group collection
python tooling/bucket_operations.py pull --group cleaning
python tooling/bucket_operations.py pull --group embedding
```

`pull` restores each dataset into its canonical local root
(`tooling/collection-lab/data/raw/`, `tooling/cleaning-lab/output/`,
`tooling/embedding-lab/output/`) and verifies each object's SHA-256 before
publishing it. `verify` streams a prefix back through SHA-256 without writing it
to disk.

## Regenerate instead of delivering

These are rebuilt from the bucket or from the committed trace, not shipped as
opaque artifacts:

- The retrieval database: `bun run retrieval:ensure-schema`, then the import and
  ingest workers (`retrieval:import:documents`, `retrieval:import:source-files`,
  `retrieval:import-registry`, `retrieval:import-interactions`,
  `retrieval:ingest`). The vector index needs the local BGE-M3 service.
- The knowledge graph: `bun run retrieval:fetch:graph` restores the pinned
  artifact, then `retrieval:graph:apply` and `retrieval:graph:verify`.
- Retrieval metrics: `bun run --cwd packages/benchmark benchmark retrieval evaluate`
  replays the committed 50-question trace and gold set; this is the CI gate.
- Generation-arm answers: they need a Groq key and are not committed; the
  adjudicated verdicts and reports are.

## What is not delivered

- Secrets, `.env*` files, database dumps and benchmark run directories.
- Any real patient data: the corpus is public regulatory material only.
