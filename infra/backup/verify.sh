#!/usr/bin/env bash
set -Eeuo pipefail
archive=${1:?Usage: verify.sh BACKUP_ARCHIVE}; [[ -f "$archive" ]] || { echo 'Backup archive not found' >&2; exit 1; }; [[ -f "$archive.sha256" ]] && sha256sum -c "$archive.sha256"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
if [[ "$archive" == *.enc ]]; then key_file=${SOHO_BACKUP_KEY_FILE:?Encrypted backup requires SOHO_BACKUP_KEY_FILE}; openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$archive" -out "$tmp/archive.tar.gz" -pass "file:$key_file"; tar -xzf "$tmp/archive.tar.gz" -C "$tmp"; else tar -xzf "$archive" -C "$tmp"; fi
(cd "$tmp" && sha256sum -c database.dump.sha256); test -s "$tmp/manifest.json"; grep -q '"timestamp"' "$tmp/manifest.json"; echo "Verified backup manifest: $tmp/manifest.json"; echo 'Restore target is isolated by policy; use restore.sh with an explicit staging database.'
