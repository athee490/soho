#!/usr/bin/env bash
set -Eeuo pipefail
archive=${1:?Usage: verify.sh BACKUP_ARCHIVE}; [[ -f "$archive" ]] || { echo 'Backup archive not found' >&2; exit 1; }; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT; tar -xzf "$archive" -C "$tmp"; sha256sum -c "$tmp/database.dump.sha256"; test -s "$tmp/manifest.json"; grep -q '"timestamp"' "$tmp/manifest.json"; echo "Verified backup manifest: $tmp/manifest.json"; echo 'Restore target is isolated by policy; use restore.sh with an explicit staging database.'
