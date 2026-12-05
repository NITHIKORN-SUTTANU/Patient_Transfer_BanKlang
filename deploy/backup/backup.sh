#!/bin/sh
# Hourly PostgreSQL backups for the production stack (compose.production.yaml, service "backup").
# Each dump is written to a temporary name, checked with pg_restore --list, given a
# SHA-256 file and only then published. The newest BACKUP_KEEP dumps are kept.
# /backups should be storage outside this server (a mounted network share or a
# folder synchronised off-host); keeping it only on the same disk is not a backup.
set -eu
interval="${BACKUP_INTERVAL_SECONDS:-3600}"
keep="${BACKUP_KEEP:-72}"
dir=/backups
mkdir -p "$dir"
while :; do
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  name="patient_transfer-$stamp.dump"
  tmp="$dir/.$name.partial"
  if pg_dump -h database -U patient_transfer -d patient_transfer -Fc -f "$tmp" && pg_restore --list "$tmp" >/dev/null; then
    mv "$tmp" "$dir/$name"
    (cd "$dir" && sha256sum "$name" > "$name.sha256")
    date -u +%s > "$dir/last-success"
    echo "backup ok $name"
    ls -1t "$dir"/patient_transfer-*.dump | tail -n +"$((keep + 1))" | while read -r old; do rm -f "$old" "$old.sha256"; done
  else
    rm -f "$tmp"
    echo "backup FAILED $stamp" >&2
  fi
  sleep "$interval"
done
