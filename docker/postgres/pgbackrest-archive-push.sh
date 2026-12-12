#!/bin/sh
# PostgreSQL archive_command entry point (see docs/BACKUP.md).
#
# PostgreSQL invokes this with the WAL segment path as $1 (%p). Before the
# operator has created /etc/pgbackrest/pgbackrest.conf on the host, skipping
# with exit 0 is deliberate: a failing archive_command makes PostgreSQL retain
# WAL forever and eventually fills the disk, while skipping loses only the
# PITR trail for a database that has no backups configured yet. The log line
# keeps the skip visible in the container logs.
set -eu

if [ ! -f /etc/pgbackrest/pgbackrest.conf ]; then
  echo "pgbackrest-archive-push: /etc/pgbackrest/pgbackrest.conf missing; skipping WAL archive for $1 (see docs/BACKUP.md)" >&2
  exit 0
fi

exec pgbackrest --stanza=pharmeazor archive-push "$1"
