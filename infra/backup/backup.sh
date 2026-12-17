#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
root=${SOHO_BACKUP_ROOT:-./backups}; mkdir -p "$root"; chmod 700 "$root"
stamp=$(date -u +%Y%m%dT%H%M%SZ); work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
key_file=${SOHO_BACKUP_KEY_FILE:-}
if [[ "${SOHO_REQUIRE_ENCRYPTION:-false}" == "true" && ! -r "$key_file" ]]; then echo 'SOHO_REQUIRE_ENCRYPTION=true requires readable SOHO_BACKUP_KEY_FILE.' >&2; exit 1; fi
if [[ -n "$key_file" && ! -r "$key_file" ]]; then echo "Backup key file is not readable: $key_file" >&2; exit 1; fi
if [[ -n "${MIGRATION_DATABASE_URL:-}" ]]; then pg_dump "$MIGRATION_DATABASE_URL" --format=custom --no-owner --no-acl > "$work/database.dump"; else docker compose exec -T db pg_dump -U postgres -d soho --format=custom --no-owner --no-acl > "$work/database.dump"; fi
 (cd "$work" && sha256sum database.dump > database.dump.sha256)
cat > "$work/manifest.json" <<EOF
{"sohoVersion":"${SOHO_VERSION:-development}","timestamp":"$stamp","databaseBytes":$(stat -c%s "$work/database.dump"),"databaseSha256":"$(awk '{print $1}' "$work/database.dump.sha256")","encrypted":$([[ -n "$key_file" ]] && echo true || echo false),"encryption":"$([[ -n "$key_file" ]] && echo openssl-aes-256-cbc-pbkdf2 || echo none)","warning":"Keep the backup key outside the application host."}
EOF
plain="$work/soho-$stamp.tar.gz"; tar -C "$work" -czf "$plain" database.dump database.dump.sha256 manifest.json
if [[ -n "$key_file" ]]; then archive="$root/soho-$stamp.tar.gz.enc"; openssl enc -aes-256-cbc -salt -pbkdf2 -iter 600000 -in "$plain" -out "$archive" -pass "file:$key_file"; else archive="$root/soho-$stamp.tar.gz"; mv "$plain" "$archive"; fi
sha256sum "$archive" > "$archive.sha256"; chmod 600 "$archive" "$archive.sha256"; echo "$archive"
