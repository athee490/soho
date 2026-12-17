#!/usr/bin/env bash
set -Eeuo pipefail
root=${SOHO_BACKUP_ROOT:-./backups}; mkdir -p "$root"; chmod 700 "$root"; stamp=$(date -u +%Y%m%dT%H%M%SZ); work=$(mktemp -d); trap 'rm -rf "$work"' EXIT; umask 077
if [[ -n "${MIGRATION_DATABASE_URL:-}" ]]; then pg_dump "$MIGRATION_DATABASE_URL" --format=custom --no-owner --no-acl > "$work/database.dump"; else docker compose exec -T db pg_dump -U postgres -d soho --format=custom --no-owner --no-acl > "$work/database.dump"; fi
sha256sum "$work/database.dump" > "$work/database.dump.sha256"
cat > "$work/manifest.json" <<EOF
{"sohoVersion":"${SOHO_VERSION:-development}","timestamp":"$stamp","databaseBytes":$(stat -c%s "$work/database.dump"),"databaseSha256":"$(awk '{print $1}' "$work/database.dump.sha256")","warning":"Local-only backup does not protect against VPS or disk loss."}
EOF
archive="$root/soho-$stamp.tar.gz"; tar -C "$work" -czf "$archive" database.dump database.dump.sha256 manifest.json; sha256sum "$archive" > "$archive.sha256"; chmod 600 "$archive" "$archive.sha256"; echo "$archive"
