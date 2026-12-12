# Docker production contract

There are exactly two Compose files:

- `docker-compose.yml` is the development infrastructure stack: Postgres 18.7
  with pgvector 0.8.7, Neo4j 5.26.34 Community, Redis, the Upstash-compatible
  REST proxy, and the optional TEI retrieval services.
- `compose.production.yml` is the production application stack: the application
  image and a Caddy edge proxy. The application image runs the Next.js server
  and the private loopback Eve harness under one supervisor.

`compose.dev.yml` and `docker-compose.override.yml` are intentionally absent. A
second development file let the services drift, and the pgvector build is not
optional for this project.

The image build requires BuildKit and never copies `.env*` into a layer. Runtime
secrets are injected separately through Compose `env_file` or the host secret
store. Replace every required `REPLACE_WITH_*` value before building; schema
validation intentionally fails closed for selected providers such as Redis.

The application artifacts are built before the image, not inside it. The agent
sandbox prepares its template against the Docker daemon, and the daemon binds
the project path of the machine that runs the build, so the build has to run
where the daemon can reach it. The image then assembles the artifacts it
produced and installs the production dependency graph.

Eve prepares one Docker sandbox template per agent sandbox during `eve build`
and never rebuilds a missing template in production. The prepared template
image lives on the daemon that ran the build, so a CI-built image deployed to a
different host would otherwise fail with `SandboxTemplateNotProvisionedError`.
`scripts/build-deployment.mjs` therefore packages the prepared images into
`apps/harness/sandbox-images`, and the image build requires that manifest. The
CD workflow loads those archives into the production host daemon before the
application starts.

The build also requires a regular root `bun.lock`. If this project was created
with `--no-install`, run `bun run install:bootstrap` using Bun `1.4.5` before
building. The Dockerfile checks this before its frozen install and rejects a
missing lock, directory, or symbolic link with corrective guidance.
Both container installs read the generated `bunfig.toml`. The current
project-owner-authorized release-age exception is recorded in `AGENTS.md`; the
seven-day policy and the commented audit checks are restored as a separate
change.

## Production Compose (Caddy)

On a machine that runs a local production stack, set the public edge values in
`.env.local` before the first start:

```text
APP_DOMAIN=pharmeazor.example.com
ACME_EMAIL=admin@example.com
APP_BIND_ADDRESS=0.0.0.0
APP_HTTP_PORT=80
APP_HTTPS_PORT=443
APP_ENV_FILE=.env.local
BETTER_AUTH_URL=https://pharmeazor.example.com
NEXT_PUBLIC_APP_URL=https://pharmeazor.example.com
NEXT_PUBLIC_API_URL=https://pharmeazor.example.com
# APP_IMAGE=ghcr.io/<owner>/<repository>:<commit-sha>
```

`APP_ENV_FILE` selects the runtime environment file and defaults to
`.env.local`. `APP_IMAGE` selects the image the app service runs; leave it
unset for a local `--build`, and set it to the immutable GHCR tag on the
production host.

`APP_DOMAIN` must be a DNS name that already points at the host. Caddy obtains
and renews the certificate automatically and stores it in the `caddy_data`
volume. Use `APP_DOMAIN=:80` only for a plain-HTTP smoke test, or
`APP_DOMAIN=localhost` for Caddy's local CA.

Build the application artifacts first, then start the stack:

```bash
bun --env-file=.env.local scripts/build-deployment.mjs
docker compose --env-file .env.local -f compose.production.yml up -d --build
docker compose --env-file .env.local -f compose.production.yml ps
curl -fsS "https://${APP_DOMAIN}/api/health"
```

Caddy is the only published service. The application container is reachable
only on the Compose `edge` network at `app:3000`, and Caddy forwards every
application route to it: pages, oRPC, auth, webhooks, PDF, retrieval, agent
streams, and workflow callbacks. The Eve harness stays on its private loopback
port and is reached through the web proxy at `/api/agent/harness/v1/*`.

`flush_interval -1` is deliberate: it disables response buffering so agent SSE
streams and long-running API responses reach the browser as they are produced.
The reverse proxy also health-checks `/api/health`.

The application service sets `stop_grace_period: 30s` and inherits the image
health check at `/api/health`.

The Compose file mounts the stable named volume
`pharmeazor-production_eve_workflow_data` at
`/app/apps/harness/.eve/.workflow-data`. `docker compose down` preserves it;
never use `down -v` unless deleting Workflow state is intentional. Caddy's
certificates live in `pharmeazor-production_caddy_data`.

This profile uses process-local admission or Workflow state. Run exactly one
application replica until a shared transactional adapter is configured.

## Database

The application expects PostgreSQL 18.7 with the pgvector 0.8.7 extension. The
production Compose file runs PostgreSQL in-stack as the `postgres` service
(same pinned build from `docker/postgres/Dockerfile`, plus pgBackRest 2.60.1
for PITR backups to R2 — see `docs/BACKUP.md`); point `DATABASE_URL` at that
service (`postgresql://<user>:<password>@postgres:5432/<db>`), or override it
for an externally managed instance that already has the extension.

The development database is started with:

```bash
docker compose --env-file .env.local up -d postgres
```

Compose builds the pgvector image on first run and mounts
`docker/postgres/init` so a fresh database registers the extension
automatically. For a database that already exists, run
`bun run db:ensure-extensions` once; it is idempotent.

`docker-compose.yml` and `start-database.sh` are generator-owned and are
rewritten by `ghostinit sync`. There is one development Compose file and no
override: Postgres with pgvector, Neo4j 5, Redis, and the Upstash-compatible
REST proxy all live in `docker-compose.yml`, so a regeneration must be
re-applied with the same contents. Keep the pgvector build, the Neo4j digest
pin, and the persistent volumes when you restore it.

## Neo4j graph database

The development compose file defines an independent Neo4j 5.26.34 Community
service. It does not replace PostgreSQL and does not import graph data on
startup. Its data is stored in the named `neo4j_data` volume.

Add the Neo4j variables to `.env.local` before any Compose command. Missing
credentials are rejected by Compose interpolation:

```text
NEO4J_USER=neo4j
NEO4J_PASSWORD=<strong password of at least 8 characters without />
NEO4J_HTTP_PORT=7475
NEO4J_BOLT_PORT=7688
NEO4J_DATABASE=neo4j
NEO4J_HTTP_URL=http://localhost:7475
```

Start only Neo4j:

```bash
docker compose --env-file .env.local up -d neo4j
docker compose --env-file .env.local ps neo4j
docker compose --env-file .env.local logs -f neo4j
```

- Browser: `http://localhost:7475/browser/`
- Bolt: `bolt://localhost:7688`
- Database: `neo4j`
- User/password: `NEO4J_USER` / `NEO4J_PASSWORD`
- From another Compose service: `http://neo4j:7474`

Stop it without deleting data:

```bash
docker compose --env-file .env.local stop neo4j
```

`docker compose down -v` deletes the graph volume and is never part of normal
operation. Graph population remains approval-gated and is not run by Compose.

`compose.production.yml` keeps the same database contract: point
`NEO4J_HTTP_URL` at an externally managed Neo4j 5 instance in production.

## Team database sync

Local volumes are per-developer. To move the register, retrieval chunks, and
embeddings between machines, use the snapshot workflow in `docs/DB_SYNC.md`:

```bash
bun run db:sync status
bun run db:sync push --label register-2026-12-04
bun run db:sync pull --yes
```

It shares PostgreSQL through the private R2 bucket and rebuilds Neo4j from the
restored database. Neo4j Community has no replication and its volume is never
copied. Extracted graph candidates remain approval-gated.

## Continuous integration environment

The server environment schema fails closed for Redis and for the other
providers that must be reachable at runtime, so a build cannot run against the
placeholder values in `.env.example`. CI generates a throwaway `.env.local`
with non-secret placeholders instead:

```bash
bun scripts/prepare-ci-env.mjs
```

That file is never committed. To verify a database against the same contract
the pipeline uses, run `bun run db:verify`, which asserts the server version,
the registered `vector` extension, the `halfvec` type, and a real vector
distance computation.

## Production host and CD

The production Compose stack runs on a Docker host with the Compose plugin. The
host does not need Bun, Node, or the repository build artifacts: it pulls the
prebuilt image from GitHub Container Registry and runs `compose.production.yml`.
CI builds a single-platform image for the runner (`linux/amd64`), including the
sandbox template; use an amd64 host, or add a buildx multi-platform job before
targeting arm64.

Create a deploy directory, for example `/srv/pharmeazor`, owned by the deploy
user. The CD workflow syncs `compose.production.yml`,
`docker/caddy/Caddyfile`, `docker/backup/run-backup.sh`, and
`docker/postgres/init/01-extensions.sql` into it. Keep the runtime
environment file there as `.env.production`; it is never committed and the
workflow does not copy it. Restrict it to the deploy user with
`chmod 600 .env.production`. Two more host files are operator-owned and never
synced: `pgbackrest.conf` (no secrets inside) and `age-recipient.txt` (age
public key only). See `docs/BACKUP.md` for their setup.

```text
/srv/pharmeazor/
  compose.production.yml
  docker/caddy/Caddyfile
  docker/backup/run-backup.sh
  docker/postgres/init/01-extensions.sql
  pgbackrest.conf          # operator-owned, chmod 600
  age-recipient.txt        # operator-owned, public key only
  .env.production
```

`.env.production` carries the runtime values, including `APP_DOMAIN`,
`ACME_EMAIL`, `DATABASE_URL`, `NEO4J_HTTP_URL`, `BETTER_AUTH_SECRET`,
`BETTER_AUTH_URL`, storage and model credentials, `DOCKER_GID`, the
`POSTGRES_*` values, and the backup credentials (`BACKUP_S3_*`,
`BACKUP_PGBACKREST_CIPHER_PASS`, `BACKUP_AGE_RECIPIENT`; see
`docs/BACKUP.md`). It must
contain `APP_DOMAIN` and the Caddy settings because the CD command passes it to
Compose with `--env-file`. It does not need `APP_IMAGE`; the CD command sets the
immutable image tag.

The host needs:

- Docker Engine with the Compose plugin.
- A DNS record for `APP_DOMAIN` pointing at the host.
- Inbound TCP 80 and 443, and UDP 443 for HTTP/3.
- A Docker daemon for the agent sandbox. The Compose file mounts
  `/var/run/docker.sock` and adds `DOCKER_GID`; see the agent sandbox section.
- The prepared `eve-sandbox-template:*` images on that daemon. CD loads them
  from the application image before starting the stack. Do not run
  `docker image prune -a` on this daemon; redeploy to restore a pruned template.
- A deploy user that can run `docker compose` and write the deploy directory.
- A GHCR read token with `read:packages` for the deploy user. The CD workflow
  logs in with `GHCR_READ_TOKEN` on every deploy.
- The backup host files (`pgbackrest.conf`, `age-recipient.txt`) and the
  `pharmeazor-backup-*` systemd timers from `docker/backup/install-timers.sh`;
  see `docs/BACKUP.md`. CD runs a fail-closed pre-deploy PITR backup, so the
  backup variables in `.env.production` must be set before the first deploy
  that carries the `postgres` service.

### First production start

1. Create the host directory and `.env.production`.
2. Copy the initial `compose.production.yml` and `docker/caddy/Caddyfile` there,
   or let the first CD run sync them.
3. Start the stack from an image already published to GHCR:

```bash
cd /srv/pharmeazor
export APP_IMAGE=ghcr.io/<owner>/<repository>:<commit-sha>
APP_ENV_FILE=.env.production \
  docker compose --env-file .env.production -f compose.production.yml pull app
# Load the sandbox templates before the first start. The CD workflow does this
# on every deploy; a manual start must do it once.
docker run --rm --network none \
  --group-add "$(stat -c %g /var/run/docker.sock)" \
  --volume /var/run/docker.sock:/var/run/docker.sock \
  --entrypoint bun \
  "$APP_IMAGE" scripts/load-sandbox-images.mjs
APP_ENV_FILE=.env.production \
  docker compose --env-file .env.production -f compose.production.yml up -d --no-build
```

For a first start before CI has published an image, build on a machine with the
artifacts and Docker daemon, push the immutable tag to GHCR, and set `APP_IMAGE`
on the host. After that, CI publishes the image on every successful `main` run.

### CI publishing

`.github/workflows/ci.yml` builds the image on the runner that owns the Docker
daemon, then publishes it to GitHub Container Registry on `main`:

```text
ghcr.io/<owner>/<repository>:<commit-sha>
ghcr.io/<owner>/<repository>:latest
```

The `containers` job overlays `PRODUCTION_BUILD_ENV` on the CI-safe build
environment before the Next.js build. That secret contains only build-time
values that Next.js inlines, such as `NEXT_PUBLIC_APP_URL`, `BETTER_AUTH_URL`,
and public analytics keys. Server credentials stay in the runtime secret store
and are never copied into the image. The overlay script requires
`BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`, and `NEXT_PUBLIC_API_URL`, so a
production build cannot silently fall back to localhost URLs.

The build step also sets `TRUSTED_PROXY=true`. The production image is always
served behind Caddy, which overwrites `X-Forwarded-For`, and the auth module
rejects a non-local `BETTER_AUTH_URL` without that flag while Next.js collects
page data. `compose.production.yml` sets the same value on the runtime
container, so the build and the deployed topology agree.

The same job runs `scripts/build-deployment.mjs`, which prepares the Eve
artifacts and packages the Docker sandbox templates that `eve build` created.
The image build requires `apps/harness/sandbox-images/manifest.json`, so an
image that cannot load its templates on the production host fails the build
instead of failing the first agent session.

### CD deployment

`.github/workflows/deploy.yml` runs after CI succeeds on `main`. A successful
CI run only deploys when its commit is still the tip of `main`, so re-running CI
for an older commit cannot silently roll production back; use the manual
dispatch for a rollback. It:

1. Checks out the exact commit CI validated.
2. Resolves the immutable image tag
   `ghcr.io/<owner>/<repository>:<commit-sha>`.
3. Syncs `compose.production.yml`, `docker/caddy/Caddyfile`,
   `docker/backup/run-backup.sh`, and `docker/postgres/init/01-extensions.sql`
   to the host. `pgbackrest.conf` and `age-recipient.txt` are operator-owned
   and never synced (see `docs/BACKUP.md`).
4. Logs in to GHCR on the host with `GHCR_READ_TOKEN`.
5. Validates the synced Compose contract against the host environment.
6. Pulls the Postgres image, runs the fail-closed pre-deploy PITR backup
   (`run-backup.sh predeploy`; a failed backup aborts the deploy), pulls the
   app image, and loads its packaged sandbox templates into the host daemon.
7. Recreates the stack and restarts Caddy so it reads the synced Caddyfile.
8. Verifies `PRODUCTION_URL/api/health` from the runner.

Configure the `production` GitHub environment with:

| Kind        | Name                   | Purpose                                                          |
| ----------- | ---------------------- | ---------------------------------------------------------------- |
| Secret      | `DEPLOY_HOST`          | SSH host name or address.                                        |
| Secret      | `DEPLOY_USER`          | SSH user that owns the deploy directory and can run Docker.      |
| Secret      | `DEPLOY_SSH_KEY`       | Private key for that user, in OpenSSH format.                    |
| Secret      | `DEPLOY_KNOWN_HOSTS`   | Pinned `ssh-keyscan -p <port> -H <host>` output.                 |
| Secret      | `DEPLOY_PATH`          | Absolute deploy directory, for example `/srv/pharmeazor`.        |
| Secret      | `GHCR_READ_TOKEN`      | GitHub token with `read:packages` for the host's `docker login`. |
| Repo secret | `PRODUCTION_BUILD_ENV` | Build-time `KEY=VALUE` lines overlaid before the image build.    |
| Variable    | `DEPLOY_PORT`          | Optional SSH port. Defaults to `22`.                             |
| Variable    | `GHCR_USERNAME`        | Optional token owner. Defaults to the repository owner.          |
| Variable    | `PRODUCTION_URL`       | Public base URL, for example `https://pharmeazor.example.com`.   |

`PRODUCTION_BUILD_ENV` is a repository secret because the CI `containers` job
reads it without the `production` environment. The deploy secrets and variables
belong to the `production` environment.

`PRODUCTION_BUILD_ENV` must contain the build-time public values, at minimum:

```text
BETTER_AUTH_URL=https://pharmeazor.example.com
NEXT_PUBLIC_APP_URL=https://pharmeazor.example.com
NEXT_PUBLIC_API_URL=https://pharmeazor.example.com
```

It must not contain database passwords, API keys, or other server credentials.
Those belong in `.env.production` on the host.

Manual redeploy or rollback:

```bash
gh workflow run CD
gh workflow run CD -f image_tag=<previous-sha> -f compose_ref=<previous-sha>
```

The second form deploys an existing GHCR tag and checks out the same commit for
the Compose contract. Without `compose_ref`, the workflow uses the current branch
head; if the Compose contract changed between the two commits, pass `compose_ref`
or roll back the code and the image together.

The production host never builds the image. `Dockerfile` and the prebuilt
`apps/web/.next` / `apps/harness/.output` artifacts stay on the build machine.
CD starts the stack with `--no-build`, so Compose cannot fall back to a local
build even if the image pull is incomplete.

## Standalone Docker

The application is built before the image, because the agent sandbox prepares
its template against the Docker daemon and the daemon binds the project path
of the machine that runs the build. These commands work from PowerShell, cmd,
bash, and zsh (enter the `docker run` command on one line where shell
continuation differs):

```bash
bun --env-file=.env.local scripts/build-deployment.mjs
docker build -t pharmeazor .
docker run -d --name pharmeazor --env-file .env.local -p 127.0.0.1:3000:3000 \
  --mount type=volume,src=pharmeazor_eve_workflow_data,dst=/app/apps/harness/.eve/.workflow-data \
  --mount type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock \
  --group-add "$(stat -c %g /var/run/docker.sock)" pharmeazor
docker inspect --format "{{json .State.Health}}" pharmeazor
docker stop --time 30 pharmeazor
```

Standalone Docker exposes the application directly. Put a TLS-terminating
proxy in front of it; `compose.production.yml` does that with Caddy. The sandbox
template is already on the daemon that built the image; if you move the image to
another host, run `scripts/load-sandbox-images.mjs` there first.

`STOPSIGNAL SIGTERM` selects the signal but does not extend Docker's default
10-second timeout. Always retain the Compose grace period or use
`docker stop --time 30` for standalone containers.

## Agent sandbox

The agent runs its tools in a Docker container that carries a Python runtime,
so the host needs a reachable Docker daemon.

- The application is built before the image, because the agent sandbox
  prepares its template against the Docker daemon and the daemon binds the
  project path of the machine that runs the build. CI builds on a runner with a
  daemon, packages the prepared templates into the image, and CD loads them
  into the production daemon before startup.
- The runtime creates the sandbox container on the same daemon, so the running
  container needs the same socket and a process that may use it. The image
  runs as uid 1000, so add the group that owns the host socket with
  `--group-add`.
- The prepared template image lives on the daemon that loaded it. Keep those
  images on the host, and run every replica against the same daemon. A daemon
  that loses a template fails the session with
  `SandboxTemplateNotProvisionedError`; redeploy to load it again.
- The socket grants control of the daemon, which is a root-equivalent
  privilege on the host. Keep the daemon on a dedicated machine.

See `docs/EVE_SELF_HOSTING.md` for the full contract and
`apps/harness/agent/sandbox/README.md` for the runtime the container provides.
The production host must provide the Docker daemon; CD does not deploy to a
host without one.
