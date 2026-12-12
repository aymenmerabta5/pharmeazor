# Production backups (pgBackRest PITR + weekly backup sets)

Production PostgreSQL runs in `compose.production.yml` as the `postgres`
service (PostgreSQL 18.7 + pgvector 0.8.7 + pgBackRest 2.60.1, built from
`docker/postgres/Dockerfile`) and is backed up to the existing private R2
bucket under the `prod/` prefix. This document is the operator runbook:
setup, schedule, restore, drills, and failure response.

Status: the machinery is implemented in this repository (image, Compose
service, runner, systemd timers, CD pre-deploy hook). Production is not
hosted yet, so the one-time host setup below is still pending; no live
backups exist until it is done on the first production host.

`db:sync` (`docs/DB_SYNC.md`) is a separate developer tool. It shares the
bucket under its own `db-snapshots/` prefix and is unchanged.

## What is backed up, and how

| Component                                                 | Mechanism                                                                                        | Destination (existing bucket)                | Recovery point                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------- | ---------------------------------------- |
| PostgreSQL (source of truth)                              | pgBackRest physical backups + continuous WAL archiving (`archive_timeout=60`, async spool)       | `prod/pgbackrest/pharmeazor/`                | Any second within ~28 days (PITR)        |
| PostgreSQL logical export                                 | Weekly `pg_dump -Fc`, age-encrypted                                                              | `prod/logical/<label>.dump.age`              | Weekly; cross-major-version escape hatch |
| Eve workflow volume                                       | Weekly `tar.gz` while the app container is paused, age-encrypted                                 | `prod/eve/<label>.tar.gz.age`                | Weekly, paired with the logical export   |
| Neo4j registry projection                                 | Not dumped. Rebuilt from PostgreSQL on restore (`retrieval:graph:build/apply/verify`)            | —                                            | Deterministic rebuild                    |
| Neo4j candidate layer (`:Evidence`, published `MENTIONS`) | Import artifacts + approval inputs archived at import/publish time (`db:backup graph-artifacts`) | `prod/graph-artifacts/<run-id>.tar.gz.age`   | Per approved import                      |
| Backup-set manifest                                       | One JSON tying the components of a weekly set to one restore point                               | `prod/manifests/<id>.json` (+ `latest.json`) | Weekly                                   |

Not backed up, deliberately: Redis (cache, no AOF), Caddy certificates
(re-obtainable via ACME), uploads (production storage is already the R2
bucket), and `.env.production` itself (escrow secrets separately; see
"Secrets escrow").

Recovery objectives: **RPO ≈ 1 minute of WAL** for PostgreSQL (segment
switch at 60 s plus async archive-push lag; watch the lag, below), **PITR
window ≈ 28 days** (`repo1-retention-full=4` weekly fulls, daily diffs).
Logical exports keep a 7-day-grained copy for 90 days because physical
backups cannot cross a PostgreSQL major version.

## Schedule (systemd timers on the Docker host)

Installed by `docker/backup/install-timers.sh` (see setup). All units run
`docker/backup/run-backup.sh <mode>`:

| Timer                      | When               | Job                                                        |
| -------------------------- | ------------------ | ---------------------------------------------------------- |
| `pharmeazor-backup-full`   | Sundays 00:00      | Full backup (anchors the week)                             |
| `pharmeazor-backup-diff`   | Daily 03:30        | Differential backup                                        |
| `pharmeazor-backup-check`  | Daily 05:00        | `pgbackrest check` (archiving path)                        |
| `pharmeazor-backup-verify` | Mondays 04:00      | `pgbackrest verify` (repo checksums + WAL)                 |
| `pharmeazor-backup-weekly` | Sundays 03:30      | Logical dump + Eve snapshot + backup-set manifest          |
| `pharmeazor-backup-drill`  | 1st of month 04:30 | Restore latest backup to a scratch volume, promote, assert |

Every CD deploy additionally runs `run-backup.sh predeploy` on the host
before the stack is recreated: an annotated diff backup
(`--annotation=deploy=<image-tag>`). It is **fail-closed** — if the backup
fails, the deploy aborts before anything is recreated.

Optional alerting: set `BACKUP_NOTIFY_URL` to a dead-man's-switch ping URL
(e.g. healthchecks.io). The runner pings it on success and `<url>/fail` on
failure. No ping is also a signal: a backup that stops reporting is missed.

## One-time host setup

Operator-owned host files live in the deploy directory next to
`compose.production.yml` and are never synced by CD: `pgbackrest.conf`,
`age-recipient.txt`, `.env.production`. The CD workflow syncs only the
Compose contract, `docker/backup/run-backup.sh`, and
`docker/postgres/init/01-extensions.sql`.

1. **R2 token.** Create an R2 API token with Object Read & Write scoped to
   the existing bucket; put its keys in `.env.production` as
   `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` (they fall back
   to `S3_*` when unset). Honest limitation: R2 static tokens scope to
   buckets, not prefixes, so this token can also reach uploads in the same
   bucket. Encryption covers confidentiality and the bucket lock (below)
   covers recent-object deletion; if that stops being acceptable, move
   backups to a dedicated bucket (one variable: `BACKUP_BUCKET`).
2. **Bucket lock + lifecycle (Cloudflare dashboard, bucket Settings).**
   - Bucket lock rule on prefix `prod/`: retain 7 days.
   - Lifecycle backstops (pgBackRest expiry is primary; these only catch
     orphans): expire `prod/pgbackrest/` after 60 days, `prod/logical/`
     after 90 days, `prod/eve/` after 35 days, `prod/graph-artifacts/`
     after 180 days. No rule on `prod/manifests/` (small; keep).
     Never set a lifecycle expiry shorter than the matching bucket lock.
3. **age keypair.** Generate one (`age-keygen`), store the private key in
   the team password manager only, and write the public key alone to
   `age-recipient.txt` on the host. The host can encrypt; it cannot decrypt.
4. **Cipher passphrase.** Generate a long random passphrase for
   `BACKUP_PGBACKREST_CIPHER_PASS`. Losing it loses the whole PITR repo, so
   escrow it with the age private key and prove both in the first drill.
5. **`.env.production`.** Add the `BACKUP_*` variables (see `.env.example`)
   plus `POSTGRES_USER/PASSWORD/DB` and a `DATABASE_URL` pointing at the
   in-stack service (`postgresql://<user>:<password>@postgres:5432/<db>`).
6. **`pgbackrest.conf`.** Copy `docker/postgres/pgbackrest.conf.example` to
   `pgbackrest.conf` in the deploy directory, replace the bucket/account
   placeholders, `chmod 600`. It contains no secrets.
7. **First backup + stanza.**
   ```bash
   cd /srv/pharmeazor   # deploy directory
   docker compose --env-file .env.production -f compose.production.yml up -d postgres
   bash docker/backup/run-backup.sh pitr-full   # stanza-create + first full
   bash docker/backup/run-backup.sh check
   ```
   Until `pgbackrest.conf` exists, the archive wrapper
   (`pgbackrest-archive-push`) skips WAL archiving with exit 0 and a loud
   log line, so first boot cannot wedge on WAL accumulation. The moment the
   file exists, archiving is mandatory — create the stanza the same day.
8. **Timers.** `sudo docker/backup/install-timers.sh /srv/pharmeazor`, then
   `systemctl list-timers 'pharmeazor-backup-*'`.
9. **First drill.** Run `run-backup.sh drill` once by hand and
   `bun run db:backup verify-logical --set latest` from a workstation with
   the age private key. Record both durations; they are your measured
   restore times, not estimates.

### Secrets escrow checklist

In the password manager (never only on the host): pgBackRest cipher
passphrase, age private key, backup R2 secret, `POSTGRES_PASSWORD`,
`BETTER_AUTH_SECRET`, `EVE_INTERNAL_AUTH_SECRET`. A backup set without
these is unreadable; a host loss without them is unrecoverable.

## Restore

### PostgreSQL to a point in time (primary path)

```bash
cd /srv/pharmeazor
bash docker/backup/run-backup.sh restore-pitr --yes --target-time '2026-12-12 09:15:00+00'
```

This stops app + postgres, restores with `--delta` into the data volume,
promotes at the target, and brings postgres back. **The app stays stopped
on purpose.** Then, in order:

1. `bun run db:verify` against the restored database.
2. Rebuild the registry graph: `retrieval:graph:build`, then
   `retrieval:graph:apply -- --apply`, then `retrieval:graph:verify`
   (run with the production env file; see `docs/KG.md`).
3. If the manifest for the nearest weekly set records candidate artifacts
   and those candidates must serve again, re-import them from
   `prod/graph-artifacts/` — only through the approval gate in `docs/KG.md`.
4. Restore the Eve volume from the same weekly set if workflow state must
   match (app stopped; replace the volume contents, never merge).
5. Start the app and verify `/api/health`.

Target-time caution: pick a target at least a few minutes in the past.
Async archive-push lags behind the database; a target whose WAL has not
reached R2 fails with "recovery ended before target was reached". Check
`pg_stat_archiver` and the spool before a same-hour restore.

### Logical export (cross-version or repo-loss path)

`bun run db:backup verify-logical --set <id>` already proves the drill
path (download → age-decrypt → scratch restore → assertions). For a real
restore, decrypt the `.dump.age` with the escrowed age key and
`pg_restore` into the target database the same way, then follow steps 1–5
above. Physical PITR cannot cross a PostgreSQL major version; logical
exports can.

### Drills

- Monthly (timer): PITR drill to a scratch volume. Failure pages like a
  missed backup — treat a red drill as "no backup".
- Quarterly (workstation, with the age private key):
  `bun run db:backup verify-logical --set latest`.

## Failure response

| Symptom                         | Likely cause                                                                               | Action                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backups stop, disk grows        | R2 unreachable; WAL queues in the spool/async queue                                        | Fix network/credentials; check `pg_stat_archiver.failed_count`, spool volume size, `pgbackrest check`. Postgres retains WAL until archiving succeeds — watch disk before it fills. |
| `verify`/`check` failures       | Corrupt/missing repo objects, wrong cipher pass                                            | Stop running expiries; re-run `verify` for the exact error; restore-drill into scratch before touching the live volume.                                                            |
| Drill fails                     | Repo unreadable (passphrase, token, lock)                                                  | Treat as no-backup incident: fix, re-drill, and take a fresh full backup.                                                                                                          |
| "database changed" style aborts | Normal: logical exports are point-in-time via MVCC; PITR is unaffected                     | Only `db:sync push` aborts on concurrent writes; production backup paths do not.                                                                                                   |
| Stale lock skips                | Fallback lockdir older than 3 h is stolen automatically; `flock` releases on process death | Check `systemctl status pharmeazor-backup-*` and journal.                                                                                                                          |

## Rehearsal evidence (local, 2026-12-12)

- Image build asserts PostgreSQL 18.7, pgvector 0.8.7, pgBackRest 2.60.1,
  age 1.2.1 (`docker/postgres/Dockerfile`, also asserted in CI).
- PITR lab: full backup, insert victim row, record target, delete row,
  restore `--type=time` to the target, promote — victim row present,
  post-delete row absent, `vector` 0.8.7 registered. The lab also caught
  the async-archive lag race above (restore before the segment landed).
- Logical drill against a mock S3: `put` → `set` → `list` →
  `verify-logical` returned `ok` (vector present, tables counted, repo
  `db:verify` worker passed) in ~5 s on the small lab database. That is a
  mechanism proof, not a production-size RTO measurement.
- Open item: the full `run-backup.sh` mode rehearsal (all timers, Eve
  pause, in-place `restore-pitr`) still needs one clean run on a healthy
  Docker host. Local attempts reached stanza-create and caught two real
  bugs, both fixed and verified: Compose `-c"wal_level=replica"` items
  passed literal quotes to Postgres (`FATAL: unrecognized parameter
  ""wal_level"`), and `repo1-path` must begin with `/`. Remaining attempts
  were blocked by local Docker Desktop instability under host disk
  pressure (C: fell to 0.2 GB free; daemon networking flakes, engine
  deaths) and a stale fallback lockdir from killed runs. Re-run before
  relying on the weekly/drill timers unattended.
