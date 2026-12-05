#!/bin/sh
# Restore a backup into a NEW database for checking. The live database is never touched.
# Usage (on the server):
#   docker compose -f compose.production.yaml --env-file .env.production run --rm backup \
#     sh /scripts/restore.sh patient_transfer-20261214T020000Z.dump
# Switching the application to the restored database is a separate, deliberate step
# described in docs/guides/OPERATIONS.md.
set -eu
file="${1:?Give the dump file name from the backup folder}"
cd /backups
[ -f "$file" ] || { echo "No such backup: $file" >&2; exit 1; }
sha256sum -c "$file.sha256"
target="patient_transfer_restore_$(date -u +%Y%m%d%H%M%S)"
createdb -h database -U patient_transfer "$target"
pg_restore -h database -U patient_transfer -d "$target" --exit-on-error --single-transaction --no-owner "$file"
echo "Restored into database $target. Table row counts:"
psql -h database -U patient_transfer -d "$target" -Atc "SELECT relname || ': ' || n_live_tup FROM pg_stat_user_tables WHERE schemaname='patient_transfer' ORDER BY relname" 2>/dev/null || true
psql -h database -U patient_transfer -d "$target" -Atc "SELECT 'bookings: ' || count(*) FROM patient_transfer.bookings; SELECT 'migrations: ' || count(*) FROM public.patient_transfer_migrations" 2>/dev/null || true
