# Team database sync

Every developer runs the same Compose stack, but the `postgres_data` and
`neo4j_data` volumes are local to one machine. The register, the retrieval
chunks, the embeddings, and the graph therefore drift as soon as two people
seed, import, or edit different data.

`db:sync` publishes a versioned PostgreSQL snapshot to the private R2 bucket
and restores it on another machine. Neo4j is not copied: it is a derived
projection of PostgreSQL (`docs/KG.md`), so the receiving machine rebuilds it
from the restored database with the existing graph workers.

This is a point-in-time snapshot workflow, not replication and not a shared
live database. The last push wins; there is no row-level merge.

## Why snapshots

- **Neo4j Community has no replication.** Clustering is an Enterprise feature,
  and copying a live `neo4j_data` directory is unsupported. The registry graph
  is rebuildable from PostgreSQL, so copying the volume is unnecessary.
- **PostgreSQL logical replication does not fit local development.** It does
  not replicate DDL or sequences, it needs a stable publisher, and concurrent
  writes on both sides produce conflicts that a developer cannot resolve
  locally.
- **A shared live database couples every workstation.** One destructive import
  or migration becomes everyone's incident, and offline work is impossible.
- **A snapshot is reviewable and reversible.** It has a label, an author, a
  git commit, a schema hash, row counts, and a SHA-256 digest. The previous
  local database is backed up before a restore.

## What moves

| Layer                                      | Synced              | Mechanism                                      |
| ------------------------------------------ | ------------------- | ---------------------------------------------- |
| PostgreSQL schema and data                 | Yes                 | `pg_dump -Fc` through the `postgres` container |
| `sessions`, `verifications`, `rate_limits` | No, by default      | `--exclude-table-data`                         |
| Neo4j registry projection                  | Rebuilt, not copied | `retrieval:graph:build` + `apply -- --apply`   |
| Neo4j extracted candidates                 | No                  | Approval-gated `retrieval:graph:import`        |
| `.env.local`, bucket objects, model caches | No                  | Never leaves the machine                       |

The registry graph is deterministic and derived from `retrieval_products`,
`retrieval_documents`, and the committed metadata under
`tooling/collection-lab/data/`. Extracted entity and relationship candidates
are inferences and remain behind the approval gate described in `docs/KG.md`.

## Prerequisites

- Bun `1.4.5` and a reachable Docker daemon.
- The local stack: `docker compose --env-file .env.local up -d postgres neo4j`.
- The same PostgreSQL image as the snapshot: PostgreSQL `18.7` with pgvector
  `0.8.7`, built from `docker/postgres/Dockerfile`. `pg_dump` refuses to
  restore a dump produced by a newer server major version.
- The existing R2 settings in `.env.local`:

```text
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
STORAGE_BUCKET=...
```

`S3_ENDPOINT` may include the bucket as a path suffix
(`https://<account-id>.r2.cloudflarestorage.com/<bucket>`); the script strips
it to the account-level endpoint. HTTPS is required, and the endpoint must not
embed credentials. Virtual-hosted style (`https://<bucket>.<host>`) is also
accepted.

The bucket must be **private**. A snapshot contains the whole application
database, including `users` and `accounts` rows with password hashes and OAuth
tokens. Never publish the bucket, never commit a dump, and never attach one to
an issue.

Optional overrides:

| Variable         | Default          | Purpose                             |
| ---------------- | ---------------- | ----------------------------------- |
| `DB_SYNC_BUCKET` | `STORAGE_BUCKET` | Use a dedicated private bucket      |
| `DB_SYNC_PREFIX` | `db-snapshots`   | Object-key prefix inside the bucket |

A dedicated bucket is preferable because the storage credentials already have
access to application objects.

## Commands

Run everything from the repository root.

| Command                                 | Effect                                                              |
| --------------------------------------- | ------------------------------------------------------------------- |
| `bun run db:sync status`                | Compare local PostgreSQL and the graph with `latest.json`.          |
| `bun run db:sync push`                  | Dump and upload; skipped when the content already matches `latest`. |
| `bun run db:sync pull`                  | Show the snapshot plan; no changes without `--yes`.                 |
| `bun run db:sync pull --yes`            | Sync PostgreSQL (skipped when unchanged) and reconcile Neo4j.       |
| `bun run db:sync list`                  | List remote snapshots, newest first.                                |
| `bun run db:sync graph`                 | Rebuild and apply the registry graph from local PostgreSQL.         |
| `bun run db:sync graph --dry-run`       | Build the artifact and validate it without writing to Neo4j.        |
| `bun run db:sync restore --file <dump>` | Restore a local dump, with an automatic pre-restore backup.         |
| `bun run db:sync prune --keep 5 --yes`  | Delete older remote snapshots, keeping `latest.json`.               |

Common options:

| Option                | Commands                                    | Meaning                                                     |
| --------------------- | ------------------------------------------- | ----------------------------------------------------------- |
| `--label NAME`        | `push`, `pull`                              | Explicit snapshot label. Default: timestamp, git SHA, user. |
| `--yes`               | `pull`, `restore`, `prune`                  | Confirm a restore or a graph reconciliation.                |
| `--dry-run`           | `push`, `pull`, `graph`, `restore`, `prune` | Print the plan without remote changes.                      |
| `--json`              | `status`, `push`, `pull`, `list`, `restore` | Machine-readable output.                                    |
| `--schema-only`       | `push`                                      | Dump the schema without table data.                         |
| `--include-ephemeral` | `push`                                      | Include session, verification, and rate-limit data.         |
| `--no-graph`          | `pull`, `restore`                           | Restore PostgreSQL only; the graph may go stale.            |
| `--no-backup`         | `pull`, `restore`                           | Skip the automatic pre-restore backup. Not recommended.     |
| `--keep-dump`         | `push`, `pull`                              | Keep the local `.dump` (and a dry-run manifest).            |
| `--force`             | `push`, `pull`                              | Replace a label, push unchanged data, or restore anyway.    |
| `--force-latest`      | `push`                                      | Advance `latest.json` even when the new snapshot is older.  |
| `--keep N`            | `prune`                                     | Number of recent snapshots to keep (default `5`).           |
| `--file PATH`         | `restore`                                   | Local `.dump` to restore.                                   |
| `--manifest PATH`     | `restore`                                   | Optional metadata used to verify the restore.               |

## Change detection

Every snapshot records a **logical content fingerprint**. It is not a hash of
the Docker volume, and it never will be: a live PostgreSQL volume always
changes (WAL, statistics, temporary files), and Neo4j's volume is not the source
of truth. The fingerprint answers the question that matters — _are these the
same rows?_

The algorithm is `pg-hashtextextended-v1`:

1. Render every row with PostgreSQL's native text output, under fixed
   `TimeZone=UTC`, `DateStyle=ISO, YMD`, `extra_float_digits=3`, and
   `bytea_output=hex`.
2. Fold each table's rows into an order-independent 64-bit hash, then mix in
   the row count. Duplicate rows are counted, not cancelled.
3. Combine the per-table hashes with the schema hash into a SHA-256 digest.

The manifest stores both the overall `content.hash` and a per-table hash map.
Row order, physical layout, `ctid`, and WAL position do not affect it. Restoring
the dump on another machine produces the same fingerprint; the restore is
verified against it before Neo4j is touched.

Tables excluded from the dump contribute a constant marker instead of their
data. By default that means `sessions`, `verifications`, and `rate_limits` do
not make two databases look different, so signing in does not force a pull.
`--include-ephemeral` includes them. A `--schema-only` snapshot fingerprints
only the schema.

The fingerprint drives three behaviors:

- `status` prints `content match` or `content differs`, the tables whose hashes
  changed, and whether the difference came from this machine or the team. Row
  counts alone are not enough: a one-row edit keeps every count identical and
  still shows up here.
- `push` compares the local fingerprint with `latest.json`. If they match it
  does not dump or upload anything; `--force` overrides that.
- `pull` compares before downloading. If they match it skips the PostgreSQL
  restore but **still reconciles Neo4j**; `--force` restores anyway.

### Who changed it

A two-way comparison cannot tell "the team published new data" from "I have
unpushed work". `push` and `pull` record the fingerprint they converged on in
`.db-sync/state.json`, so the next comparison is three-way:

| Local vs baseline | Snapshot vs baseline | Status         | Meaning                              |
| ----------------- | -------------------- | -------------- | ------------------------------------ |
| unchanged         | unchanged            | `in sync`      | nothing to do                        |
| unchanged         | changed              | `remote-ahead` | pull the new snapshot                |
| changed           | unchanged            | `local-ahead`  | push your work                       |
| changed           | changed              | `diverged`     | both moved; reconcile before syncing |

`push` refuses to replace a snapshot that moved under it (`remote-ahead` or
`diverged`), and `pull` refuses to overwrite local changes (`local-ahead` or
`diverged`). Both require `--force` for an intentional override. Without a
baseline the status is `unknown`: the two-way comparison still runs, and the
normal `--yes` confirmation applies.

The fingerprint is a development tool, not a security control. It assumes the
pinned PostgreSQL image: changing the server major version can change text
rendering and therefore every hash.

## Push

Pick the machine whose data should become the team baseline. Then:

```bash
bun run db:migrate
bun run db:verify
bun run db:sync push --label register-2026-12-04
```

`push` reads the database identity, schema hash, extension versions, selected
row counts, content fingerprint, and the current git commit. It computes the
fingerprint before and after the dump; if it changed, the database was written
to during the dump and the push aborts instead of publishing a manifest that
describes different rows. It writes the dump to a temporary file inside the
container, copies it out with `docker compose cp`, hashes it, and uploads:

```text
<prefix>/<database>/<label>.dump
<prefix>/<database>/<label>.json
<prefix>/<database>/latest.json
```

If the local fingerprint already equals `latest.json`, `push` stops before
dumping. `--force` uploads a new snapshot with the same content anyway, for
example when only the recorded git commit changed.

A successful push records the published fingerprint as the local baseline. If
the snapshot moved since your last sync but local data did not, `push` stops
instead of overwriting the newer team data. `--force` replaces it deliberately.

`latest.json` only advances when the new snapshot is at least as new as the
current one. Use `--force-latest` only when you intentionally want to pin an
older snapshot.

By default the dump excludes table **data** for `sessions`, `verifications`,
and `rate_limits`. The tables and their schema remain, so the application still
starts; existing browser sessions simply do not transfer. Pass
`--include-ephemeral` if you really need those rows, and remember that they are
live bearer tokens. The content fingerprint uses the same exclusion, so a login
does not make the database look changed.

`--schema-only` is useful when only migrations changed. A schema-only snapshot
cannot be used to compare row counts, and its fingerprint covers only the
schema.

## Pull

Stop the dev server first. The restore drops the target database with
`WITH (FORCE)`, which terminates open connections, and the application should
reconnect cleanly afterwards.

Check the plan first:

```bash
bun run db:sync status
bun run db:sync pull
```

`pull` without `--yes` fetches only the small manifest, computes the local
content fingerprint, prints the local and remote summaries, and stops. It does
not download the dump.

Apply it:

```bash
bun run db:sync pull --yes
```

The sequence is deliberate:

1. Compare the local content fingerprint with the manifest.
2. If they match, skip the PostgreSQL restore and go straight to the Neo4j
   reconciliation. `--force` restores anyway.
3. If only the local database moved since the last sync, stop: push that work
   or pass `--force` to discard it. If both sides moved, stop for the same
   reason. A snapshot never silently overwrites unpushed local changes.
4. Otherwise download the dump unless a cached copy already matches the
   manifest hash.
5. Verify the file size and SHA-256 against the manifest.
6. Back up the current database to `.db-sync/backups/`.
7. Create a temporary database and run `pg_restore --exit-on-error
   --single-transaction`.
8. Verify the `vector` extension, table count, schema hash, row counts, and the
   full content fingerprint.
9. Drop the old database and rename the temporary database into place.
10. Rebuild the registry graph from the restored PostgreSQL and apply it to
    Neo4j.

Until step 9, the existing database is untouched. If the restore fails, the
temporary database is removed and the local database still works. If the swap
itself fails after the old database was dropped, the restored data remains in
the temporary database and the pre-pull backup remains in `.db-sync/backups/`;
the error prints both facts.

A pull is not finished when PostgreSQL is restored. Even when PostgreSQL
already matched and the restore was skipped, `pull --yes` rebuilds the artifact
from the current database, applies it, and verifies the Neo4j counts. That is
the only way to repair a stale or partially applied graph, because Neo4j
verification alone cannot see registry nodes left behind by an older build.
`--no-graph` is the explicit opt-out, and it warns that the graph may be stale.

After a successful pull:

```bash
bun run db:verify
bun run dev
```

Check out the commit recorded in the snapshot when possible. The graph builder
also reads the committed name map and source registry, so a different working
tree can produce a graph that does not match the database. `status` prints
whether the local commit matches `latest.json`.

## Neo4j semantics

`bun run db:sync graph` runs the existing workers in order:

```bash
bun run retrieval:graph:build
bun run retrieval:graph:apply -- --apply
bun run retrieval:graph:verify
```

`build` reads the restored PostgreSQL and writes
`tooling/cleaning-lab/output/registry-graph/`. `apply` refuses a mismatched
checksum, `buildId`, or schema version, and it only replaces nodes produced by
the registry builder. It also removes registry nodes and edges left over from an
earlier build. Extracted candidates are never touched.

`pull --yes` runs the same three workers even when the PostgreSQL restore was
skipped. That is intentional. `verify` matches nodes by the current `buildId`,
so a node left behind by an older build is invisible to it; only `apply`
removes those nodes. Rebuilding and applying on every pull is what makes the
graph converge, not just the database. The only opt-out is `--no-graph`, which
prints a stale-graph warning.

This means a pull does not transfer extracted candidates, their mentions, or
their observations. Those remain approval-gated and travel through
`retrieval:graph:import` with a recorded approval, followed by
`retrieval:graph:publish` for the approved subset, as `docs/KG.md` requires.
Do not copy the Neo4j volume to work around that gate.

## Local state

```text
.db-sync/
  state.json   last synced fingerprint and direction
  incoming/    downloaded or freshly created dumps
  backups/     pre-pull and pre-restore backups
  manifests/   copies of pushed manifests
```

`.db-sync/` is gitignored. It can grow quickly because every pull keeps a full
backup. Delete old backups manually once you no longer need them; `prune` only
manages remote snapshots.

## Security

- Treat a snapshot as production-grade credential material: password hashes,
  OAuth tokens, email addresses, and billing rows.
- Keep the bucket private and scoped to the team. Prefer a dedicated
  `DB_SYNC_BUCKET` over the application storage bucket.
- The script refuses a non-local `POSTGRES_HOST` or `DATABASE_URL` and refuses
  the `postgres` and `template*` databases. It only manages the local Docker
  stack.
- `pull`, `restore`, and `prune` require `--yes`; `pull` and `restore` take a
  backup first.
- Every download is verified against the manifest SHA-256 before it is used.
- Never use `docker compose down -v` in a sync workflow. It deletes both
  `postgres_data` and `neo4j_data`.
- A snapshot is not a production backup. Production backups are pgBackRest
  PITR plus weekly logical/Eve backup sets under the `prod/` prefix; see
  `docs/BACKUP.md`. This tool remains developer-only.

## Recovery

If a pull fails before the swap, rerun it; the local database was not changed.

If the restore succeeded but the graph failed, PostgreSQL is already restored.
Fix the Neo4j service or credentials and run:

```bash
bun run db:sync graph
```

If you pulled the wrong snapshot, restore the automatic backup:

```bash
bun run db:sync restore --file .db-sync/backups/<backup>.dump --yes
```

If the graph apply refuses the artifact, do not bypass the checksum. Rebuild
the artifact from the restored database and inspect the refusal:

```bash
bun run retrieval:graph:build
bun run retrieval:graph:apply
```

## Limits

- **Last writer wins.** Two developers pushing different data do not merge.
  Coordinate who publishes the baseline.
- **No migration synthesis.** The snapshot carries the schema from the source
  commit. A teammate on incompatible code must check out the matching commit
  before pulling.
- **Sessions do not transfer by default.** Expect to sign in again.
- **The dump is whole-database.** There is no table-level selection beyond the
  fixed ephemeral exclusion and `--schema-only`.
- **The fingerprint assumes the pinned image.** PostgreSQL `18.7` from
  `docker/postgres/Dockerfile`. A different server major version can render
  values differently and make identical data hash differently.
- **The graph is reconciled on every pull.** `--no-graph` is the only way to
  skip it, and it leaves Neo4j possibly stale until `db:sync graph` runs.
- **R2 is the transport.** A machine without the bucket credentials can still
  use `restore --file` with a dump copied by other means.
- **Developer tooling only.** `db:sync` is not part of CI, the production
  image, or the application runtime.

## Troubleshooting

| Symptom                                            | Cause and fix                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `Docker daemon is not reachable`                   | Start Docker Desktop or the Docker service.                                                            |
| `The postgres service is not running`              | `docker compose --env-file .env.local up -d postgres`                                                  |
| `S3_ENDPOINT is not configured`                    | Fill the `S3_*` values in `.env.local`; placeholders are rejected.                                     |
| `No snapshot at ...`                               | Run `push` on the machine that has the data.                                                           |
| `Downloaded dump does not match its manifest`      | Retry. If it persists, the remote object is damaged; push a fresh snapshot.                            |
| `restored schema does not match the snapshot`      | The source schema changed during the dump. Push again from a quiet database.                           |
| `restored database does not match the fingerprint` | The dump or restore is inconsistent. The backup is intact; retry, then push a fresh snapshot.          |
| `pg_restore: unsupported version`                  | The dump came from a newer PostgreSQL. Use the pinned `18.7` image.                                    |
| `database ... is being accessed by other users`    | Stop the dev server. The swap uses `WITH (FORCE)` but other clients can race.                          |
| `The database changed while it was being dumped`   | Stop writes during `push`, or retry. The manifest is never published for a moving database.            |
| `Local Postgres changed since the last sync`       | `push` your work, or `pull --force` to discard it. Delete `.db-sync/state.json` to reset the baseline. |
| `The snapshot changed since your last sync`        | `pull` first, or `push --force` to overwrite the newer team data.                                      |
| `Both local Postgres and the snapshot changed`     | Reconcile deliberately: push your work, or pull with `--force` to discard it.                          |
| Graph apply refuses the artifact                   | Artifact checksum or schema mismatch. Rebuild; do not bypass the check.                                |
| Pull succeeded but the app sees old data           | Restart the dev server so its pool reconnects to the restored database.                                |
