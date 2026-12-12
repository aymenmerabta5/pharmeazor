# Postgres with the pgvector extension, pgBackRest PITR, and age, fully pinned.
#
# The official image already trusts the signed PGDG apt repository for this
# codename, so the extension is installed from the same source as the server
# itself. Both the server patch and the extension build are pinned: a routine
# repository refresh must never change the vector version under a live
# database, and a rebuild of this file must produce the same bytes.
#
# `postgresql-18-pgvector` declares `postgresql-18 (>> 18.7)`, which is why the
# base moves from 18.6 to 18.7. 18.7 is the current PostgreSQL 18 patch; the
# 18.6 to 18.7 step is a patch bump inside major 18 and needs no pg_upgrade.
#
# pgBackRest (production PITR, see docs/BACKUP.md) and age (client-side
# encryption of logical dumps and Eve workflow snapshots) come from the same
# pinned repositories. pgBackRest is pinned to 2.60.1: never go below 2.59.3,
# which fixed weak encryption subkeys/salts (pgbackrest.org release notes).
# When PGDG/Debian prunes a pinned version the build fails loudly; bump the
# pin deliberately and re-run the PITR drill instead of floating.
FROM postgres:18.7-trixie

# Hold the server packages so installing the extension can never pull a
# different server build in as a side effect of dependency resolution.
RUN set -eux; \
    apt-get update; \
    apt-mark hold postgresql-18 postgresql-client-18; \
    apt-get install -y --no-install-recommends \
        postgresql-18-pgvector=0.8.7-1.pgdg13+2 \
        pgbackrest=2.60.1-1.pgdg13+1 \
        age=1.2.1-1+b5; \
    rm -rf /var/lib/apt/lists/*; \
    postgres --version; \
    test -f /usr/share/postgresql/18/extension/vector.control; \
    test -f /usr/share/postgresql/18/extension/vector--0.8.7.sql; \
    test "$(pgbackrest version)" = "pgBackRest 2.60.1"; \
    test "$(age --version)" = "1.2.1"; \
    install -d -o postgres -g postgres \
        /var/spool/pgbackrest/archive \
        /var/spool/pgbackrest/archive-push \
        /var/log/pgbackrest

# archive_command entry point. Until the operator creates
# /etc/pgbackrest/pgbackrest.conf on the host (docs/BACKUP.md), archiving is
# skipped with a loud log line instead of letting PostgreSQL accumulate WAL
# forever against a stanza that does not exist yet.
COPY pgbackrest-archive-push.sh /usr/local/bin/pgbackrest-archive-push
RUN chmod 755 /usr/local/bin/pgbackrest-archive-push
