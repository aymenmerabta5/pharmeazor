#!/usr/bin/env bash
# Production backup runner (docs/BACKUP.md). Runs on the Docker host only:
# pgBackRest PITR inside the postgres container, weekly logical dump, Eve
# workflow snapshot, backup-set manifests, and the monthly PITR drill.
#
# Invoked by systemd timers (docker/backup/systemd/) and by the CD workflow
# before every deploy (mode: predeploy). All modes are fail-closed: a
# non-zero exit means the backup did not happen.
set -euo pipefail

MODE="${1:-}"
if [ -z "$MODE" ]; then
  echo "usage: run-backup.sh <pitr-full|predeploy|check|verify|weekly|drill|restore-pitr --yes --target-time 'YYYY-MM-DD HH:MM:SS+00'>" >&2
  exit 2
fi
shift || true

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_PATH="${DEPLOY_PATH:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.production.yml}"
cd "$DEPLOY_PATH"

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE")

env_file_value() {
  local key="$1" file="$DEPLOY_PATH/$ENV_FILE" line=""
  if [ -f "$file" ]; then
    line="$(grep -E "^${key}=" "$file" 2>/dev/null | tail -n 1 | cut -d= -f2- || true)"
    line="${line%\"}"; line="${line#\"}"; line="${line%\'}"; line="${line#\'}"
  fi
  printf '%s' "$line"
}

config_value() {
  local key="$1"
  if [ -n "${!key:-}" ]; then
    printf '%s' "${!key}"
  else
    env_file_value "$key"
  fi
}

require_value() {
  local key="$1" value
  value="$(config_value "$key")"
  if [ -z "$value" ] || [[ "$value" == REPLACE_WITH_* ]]; then
    echo "run-backup: $key is not configured in $ENV_FILE (see docs/BACKUP.md)" >&2
    exit 1
  fi
  printf '%s' "$value"
}

notify() {
  local url
  url="$(config_value BACKUP_NOTIFY_URL || true)"
  if [ -n "$url" ]; then
    curl -fsS -m 10 "$url" >/dev/null 2>&1 || true
  fi
}

on_failure() {
  local url
  url="$(config_value BACKUP_NOTIFY_URL || true)"
  if [ -n "$url" ]; then
    curl -fsS -m 10 "${url%/}/fail" >/dev/null 2>&1 || true
  fi
}
trap on_failure ERR

# One backup at a time. Scheduled runs skip quietly when another is active;
# predeploy waits, because failing a deploy on a timer collision is worse
# than deploying minutes late (and the timer run still produces a backup).
LOCKDIR="$DEPLOY_PATH/.backup.lockdir"
LOCK_HELD=""
release_lock() {
  if [ -n "$LOCK_HELD" ]; then
    rmdir "$LOCKDIR" 2>/dev/null || true
    LOCK_HELD=""
  fi
}
acquire_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$DEPLOY_PATH/.backup.lock"
    if [ "$MODE" = "predeploy" ]; then
      flock -w 900 9
    else
      flock -n 9 || { echo "run-backup: another backup is running; skipping ($MODE)" >&2; exit 0; }
    fi
    return 0
  fi
  # Fallback for hosts without flock (e.g. Windows Git Bash rehearsals):
  # atomic mkdir lock with a pid file; a lock older than 3h is stolen so a
  # killed run cannot disable backups forever.
  local wait=0 waited=0 started=""
  if [ "$MODE" = "predeploy" ]; then wait=900; fi
  while true; do
    if mkdir "$LOCKDIR" 2>/dev/null; then
      printf '%s %s\n' "$$" "$(date +%s)" > "$LOCKDIR/pid" 2>/dev/null || true
      LOCK_HELD=1
      trap release_lock EXIT
      return 0
    fi
    started=""
    if [ -f "$LOCKDIR/pid" ]; then
      started="$(awk '{print $2}' "$LOCKDIR/pid" 2>/dev/null || true)"
    fi
    if [ -n "$started" ] && [ $(( $(date +%s) - started )) -gt 10800 ]; then
      rm -rf "$LOCKDIR" 2>/dev/null || true
      continue
    fi
    if [ "$waited" -ge "$wait" ]; then
      if [ "$MODE" = "predeploy" ]; then
        echo "run-backup: timed out waiting for the backup lock" >&2
        exit 1
      fi
      echo "run-backup: another backup is running; skipping ($MODE)" >&2
      exit 0
    fi
    sleep 2
    waited=$((waited + 2))
  done
}
acquire_lock

pbr() {
  "${COMPOSE[@]}" exec -T -u postgres postgres pgbackrest --stanza=pharmeazor "$@"
}

pg_user() { config_value POSTGRES_USER; }
pg_db() { config_value POSTGRES_DB; }

ensure_postgres() {
  "${COMPOSE[@]}" up -d postgres >/dev/null
  local i
  for i in $(seq 1 60); do
    if "${COMPOSE[@]}" exec -T postgres pg_isready -U "$(pg_user)" -d "$(pg_db)" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "run-backup: postgres did not become ready" >&2
  return 1
}

ensure_stanza() {
  if pbr info >/dev/null 2>&1; then
    return 0
  fi
  echo "run-backup: creating pgBackRest stanza (first backup on this host)" >&2
  pbr stanza-create
}

has_backups() {
  pbr info --output=json 2>/dev/null | grep -q '"label"'
}

pitr_backup() {
  local type="$1" annotation="${2:-}"
  ensure_postgres
  ensure_stanza
  if ! has_backups; then
    type="full"
  fi
  if [ -n "$annotation" ]; then
    pbr backup --type="$type" --annotation="$annotation"
  else
    pbr backup --type="$type"
  fi
}

service_container() {
  "${COMPOSE[@]}" ps -q "$1" 2>/dev/null | head -n 1
}

running_image() {
  local service="$1" cid
  cid="$(service_container "$service")"
  if [ -n "$cid" ]; then
    docker inspect -f '{{.Config.Image}}' "$cid" 2>/dev/null || true
  fi
}

run_db_backup() {
  # Prefer a local bun + checkout (maintainer rehearsals); on the production
  # host use the app image, the same pattern CD uses for sandbox templates.
  # db-backup.ts expects the subcommand first and --env-file after it.
  local -a cmd=("$@")
  if [ -f "$DEPLOY_PATH/scripts/db-backup.ts" ] && command -v bun >/dev/null 2>&1; then
    # Relative on purpose: db-backup.ts resolves it against its own repo
    # root, which is the same directory this runner operates from.
    cmd+=(--env-file "$ENV_FILE")
    bun "$DEPLOY_PATH/scripts/db-backup.ts" "${cmd[@]}"
    return $?
  fi
  local app_image
  app_image="$(config_value APP_IMAGE || true)"
  if [ -z "$app_image" ]; then
    app_image="$(running_image app || true)"
  fi
  if [ -z "$app_image" ]; then
    echo "run-backup: cannot run db-backup.ts (no bun checkout, no APP_IMAGE, no running app container)" >&2
    return 1
  fi
  # Translate host workdir paths to the in-container mount (/backup-work).
  local -a container_cmd=()
  local arg
  for arg in "${cmd[@]}"; do
    container_cmd+=("${arg/$BACKUP_WORKDIR//backup-work}")
  done
  container_cmd+=(--env-file "/backup-work/nonexistent.env")
  docker run --rm \
    --env-file "$DEPLOY_PATH/$ENV_FILE" \
    --volume "$BACKUP_WORKDIR:/backup-work:ro" \
    --entrypoint bun \
    "$app_image" scripts/db-backup.ts "${container_cmd[@]}"
}

case "$MODE" in
  pitr-full)
    pitr_backup full
    notify
    ;;
  pitr-diff)
    pitr_backup diff
    notify
    ;;
  predeploy)
    # CD calls this before recreating the stack. Fail-closed: set -e in the
    # caller aborts the deploy when the backup fails.
    tag="$(config_value APP_IMAGE || true)"
    tag="${tag##*:}"
    if [ -z "$tag" ]; then tag="$(date -u +%Y%m%dT%H%M%SZ)"; fi
    pitr_backup diff "deploy=${tag}"
    notify
    ;;
  check)
    ensure_postgres
    ensure_stanza
    pbr check
    notify
    ;;
  verify)
    ensure_postgres
    ensure_stanza
    pbr verify
    notify
    ;;
  drill)
    ensure_postgres
    postgres_image="$(running_image postgres || true)"
    if [ -z "$postgres_image" ]; then postgres_image="$(require_value POSTGRES_IMAGE)"; fi
    cipher_pass="$(require_value BACKUP_PGBACKREST_CIPHER_PASS)"
    s3_key="$(config_value BACKUP_S3_ACCESS_KEY_ID || config_value S3_ACCESS_KEY_ID)"
    s3_secret="$(config_value BACKUP_S3_SECRET_ACCESS_KEY || config_value S3_SECRET_ACCESS_KEY)"
    # Drill target: the end of the latest backup. Restoring to a wall-clock
    # target hours in the past fails on young repositories (target before
    # the first backup) and races async WAL archiving on recent targets;
    # the latest backup stop always has its WAL archived and still proves
    # repo reads, WAL replay, promotion, and data assertions.
    latest_stop_epoch="$(pbr info --output=json 2>/dev/null | grep -o '"stop":[0-9]\+' | tail -n 1 | cut -d: -f2 || true)"
    if [ -n "$latest_stop_epoch" ]; then
      target="$(date -u -d "@$latest_stop_epoch" '+%Y-%m-%d %H:%M:%S+00')"
    else
      # Two hours ago by default: old enough that the WAL covering the target
    # is certainly archived (async archive-push can lag behind the target,
    # which makes promote fail with "recovery ended before target").
    # BACKUP_DRILL_TARGET overrides with an explicit timestamp (rehearsals).
    target="${BACKUP_DRILL_TARGET:-$(date -u -d '2 hours ago' '+%Y-%m-%d %H:%M:%S+00')}"
    fi
    scratch_volume="pharmeazor-pitr-drill-$(date -u +%s)"
    drill_container="pharmeazor-pitr-drill"
    cleanup_drill() {
      docker rm -f "$drill_container" >/dev/null 2>&1 || true
      docker volume rm "$scratch_volume" >/dev/null 2>&1 || true
    }
    trap 'on_failure; cleanup_drill' ERR
    trap 'cleanup_drill; release_lock' EXIT
    docker volume create "$scratch_volume" >/dev/null
    docker run --rm -v "$scratch_volume:/var/lib/postgresql" --entrypoint sh "$postgres_image" \
      -c 'chown -R postgres:postgres /var/lib/postgresql'
    docker run --rm --user postgres \
      -e "PGBACKREST_REPO1_CIPHER_PASS=$cipher_pass" \
      -e "PGBACKREST_REPO1_S3_KEY=$s3_key" \
      -e "PGBACKREST_REPO1_S3_KEY_SECRET=$s3_secret" \
      -v "$scratch_volume:/var/lib/postgresql" \
      -v "$DEPLOY_PATH/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" \
      "$postgres_image" \
      pgbackrest --stanza=pharmeazor restore --type=time --target="$target" --target-action=promote
    docker run -d --name "$drill_container" --user postgres \
      -e "PGBACKREST_REPO1_CIPHER_PASS=$cipher_pass" \
      -e "PGBACKREST_REPO1_S3_KEY=$s3_key" \
      -e "PGBACKREST_REPO1_S3_KEY_SECRET=$s3_secret" \
      -v "$scratch_volume:/var/lib/postgresql" \
      -v "$DEPLOY_PATH/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" \
      "$postgres_image" \
      postgres -c port=55433 -c listen_addresses= -c unix_socket_directories=/var/run/postgresql
    ready=0
    for i in $(seq 1 60); do
      if docker exec -u postgres "$drill_container" pg_isready -h /var/run/postgresql -p 55433 -U postgres >/dev/null 2>&1; then
        ready=1
        break
      fi
      sleep 2
    done
    if [ "$ready" != "1" ]; then
      echo "run-backup drill: scratch Postgres did not become ready" >&2
      docker logs "$drill_container" >&2 || true
      on_failure
      exit 1
    fi
    in_recovery="$(docker exec -u postgres "$drill_container" psql -h /var/run/postgresql -p 55433 -U postgres -d "$(pg_db)" -At -c 'SELECT pg_is_in_recovery()')"
    vector="$(docker exec -u postgres "$drill_container" psql -h /var/run/postgresql -p 55433 -U postgres -d "$(pg_db)" -At -c "SELECT extversion FROM pg_extension WHERE extname='vector'")"
    tables="$(docker exec -u postgres "$drill_container" psql -h /var/run/postgresql -p 55433 -U postgres -d "$(pg_db)" -At -c "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname='public'")"
    echo "run-backup drill: target=$target in_recovery=$in_recovery vector=$vector public_tables=$tables"
    if [ "$in_recovery" != "f" ] || [ -z "$vector" ] || [ "$tables" -lt 5 ]; then
      echo "run-backup drill: FAILED assertions" >&2
      on_failure
      exit 1
    fi
    trap - EXIT ERR
    cleanup_drill
    notify
    ;;
  weekly)
    stamp="$(date -u +%Y%m%dT%H%M%SZ)"
    label="weekly-${stamp}"
    BACKUP_WORKDIR="$DEPLOY_PATH/.backup-work/$label"
    mkdir -p "$BACKUP_WORKDIR"
    trap 'on_failure; rm -rf "$BACKUP_WORKDIR"' ERR

    pitr_backup diff "weekly=${label}"
    pbr info --output=json > "$BACKUP_WORKDIR/pitr-info.json"

    # Logical export (cross-version escape hatch), age-encrypted in-stream.
    if [ ! -f "$DEPLOY_PATH/age-recipient.txt" ]; then
      echo "run-backup weekly: $DEPLOY_PATH/age-recipient.txt missing (see docs/BACKUP.md)" >&2
      exit 1
    fi
    postgres_image="$(running_image postgres || true)"
    if [ -z "$postgres_image" ]; then postgres_image="$(require_value POSTGRES_IMAGE)"; fi
    "${COMPOSE[@]}" exec -T postgres pg_dump -U "$(pg_user)" -d "$(pg_db)" -Fc --no-owner --no-privileges \
      | "${COMPOSE[@]}" exec -T -i postgres age -e -R /etc/age-recipient.txt > "$BACKUP_WORKDIR/logical.dump.age"
    if [ ! -s "$BACKUP_WORKDIR/logical.dump.age" ]; then
      echo "run-backup weekly: logical dump is empty" >&2
      exit 1
    fi

    # Eve workflow snapshot while the app is paused (consistent volume copy).
    app_cid="$(service_container app || true)"
    if [ -n "$app_cid" ] && docker inspect -f '{{.State.Running}}' "$app_cid" 2>/dev/null | grep -q true; then
      eve_volume="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/apps/harness/.eve/.workflow-data"}}{{.Name}}{{end}}{{end}}' "$app_cid")"
      if [ -n "$eve_volume" ]; then
        echo "run-backup weekly: pausing app for Eve volume snapshot ($eve_volume)"
        docker pause "$app_cid" >/dev/null
        tar_ok=0
        if docker run --rm -v "$eve_volume:/data:ro" "$postgres_image" sh -c 'tar -czf - -C /data .' \
          | "${COMPOSE[@]}" exec -T -i postgres age -e -R /etc/age-recipient.txt > "$BACKUP_WORKDIR/eve.tar.gz.age"; then
          tar_ok=1
        fi
        docker unpause "$app_cid" >/dev/null || true
        if [ "$tar_ok" != "1" ] || [ ! -s "$BACKUP_WORKDIR/eve.tar.gz.age" ]; then
          echo "run-backup weekly: Eve snapshot failed" >&2
          exit 1
        fi
      else
        echo "run-backup weekly: app has no Eve workflow volume mount; skipping Eve snapshot" >&2
      fi
    else
      echo "run-backup weekly: app container not running; skipping Eve snapshot" >&2
    fi

    set_args=(set --trigger weekly --pitr-info "$BACKUP_WORKDIR/pitr-info.json")
    if [ -f "$BACKUP_WORKDIR/logical.dump.age" ]; then
      run_db_backup put --kind logical --file "$BACKUP_WORKDIR/logical.dump.age" --label "$label" > "$BACKUP_WORKDIR/logical-meta.json"
      set_args+=(--logical "$BACKUP_WORKDIR/logical-meta.json")
    fi
    if [ -f "$BACKUP_WORKDIR/eve.tar.gz.age" ]; then
      run_db_backup put --kind eve --file "$BACKUP_WORKDIR/eve.tar.gz.age" --label "$label" > "$BACKUP_WORKDIR/eve-meta.json"
      set_args+=(--eve "$BACKUP_WORKDIR/eve-meta.json")
    fi
    run_db_backup "${set_args[@]}" > "$BACKUP_WORKDIR/set-out.json"
    cat "$BACKUP_WORKDIR/set-out.json"
    rm -rf "$BACKUP_WORKDIR"
    trap - ERR
    notify
    ;;
  restore-pitr)
    target=""
    yes=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --yes) yes="1" ;;
        --target-time) shift; target="${1:-}" ;;
        --target-time=*) target="${1#--target-time=}" ;;
        *) echo "restore-pitr: unknown argument $1" >&2; exit 2 ;;
      esac
      shift
    done
    if [ "$yes" != "1" ] || [ -z "$target" ]; then
      echo "usage: run-backup.sh restore-pitr --yes --target-time 'YYYY-MM-DD HH:MM:SS+00'" >&2
      exit 2
    fi
    echo "run-backup restore-pitr: restoring Postgres to $target (app+postgres will be stopped)" >&2
    echo "run-backup restore-pitr: afterwards follow docs/BACKUP.md (db:verify, graph rebuild, Eve volume, then start app)" >&2
    cipher_pass="$(require_value BACKUP_PGBACKREST_CIPHER_PASS)"
    s3_key="$(config_value BACKUP_S3_ACCESS_KEY_ID || config_value S3_ACCESS_KEY_ID)"
    s3_secret="$(config_value BACKUP_S3_SECRET_ACCESS_KEY || config_value S3_SECRET_ACCESS_KEY)"
    pg_image="$(running_image postgres || true)"
    if [ -z "$pg_image" ]; then pg_image="$(require_value POSTGRES_IMAGE)"; fi
    pg_cid="$(service_container postgres || true)"
    pg_volume=""
    if [ -n "$pg_cid" ]; then
      pg_volume="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Name}}{{end}}{{end}}' "$pg_cid")"
    fi
    if [ -z "$pg_volume" ]; then
      echo "run-backup restore-pitr: cannot resolve the postgres data volume" >&2
      exit 1
    fi
    "${COMPOSE[@]}" stop app >/dev/null 2>&1 || true
    "${COMPOSE[@]}" stop postgres >/dev/null 2>&1 || true
    docker run --rm --user postgres \
      -e "PGBACKREST_REPO1_CIPHER_PASS=$cipher_pass" \
      -e "PGBACKREST_REPO1_S3_KEY=$s3_key" \
      -e "PGBACKREST_REPO1_S3_KEY_SECRET=$s3_secret" \
      -v "$pg_volume:/var/lib/postgresql" \
      -v "$DEPLOY_PATH/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" \
      "$pg_image" \
      pgbackrest --stanza=pharmeazor restore --delta --type=time --target="$target" --target-action=promote
    "${COMPOSE[@]}" up -d postgres >/dev/null
    ensure_postgres
    echo "run-backup restore-pitr: Postgres restored and up. App was NOT restarted; follow docs/BACKUP.md restore steps." >&2
    ;;
  *)
    echo "run-backup: unknown mode $MODE" >&2
    exit 2
    ;;
esac
