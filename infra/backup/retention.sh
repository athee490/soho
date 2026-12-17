#!/usr/bin/env bash
set -Eeuo pipefail
root=${SOHO_BACKUP_ROOT:-./backups}; keep_daily=${SOHO_KEEP_DAILY:-7}; keep_weekly=${SOHO_KEEP_WEEKLY:-4}; keep_monthly=${SOHO_KEEP_MONTHLY:-3}; dry_run=${SOHO_RETENTION_DRY_RUN:-true}
mapfile -t archives < <(find "$root" -maxdepth 1 -type f \( -name 'soho-*.tar.gz' -o -name 'soho-*.tar.gz.enc' \) -printf '%T@ %p\n' | sort -nr | cut -d' ' -f2-)
[[ ${#archives[@]} -gt 0 ]] || { echo 'No backup archives found.'; exit 0; }
keep=(); for archive in "${archives[@]:0:$keep_daily}"; do keep+=("$archive"); done
for ((i=keep_daily; i<${#archives[@]} && i<keep_daily+keep_weekly*7; i+=7)); do keep+=("${archives[$i]}"); done
for ((i=keep_daily+keep_weekly*7; i<${#archives[@]} && i<keep_daily+keep_weekly*7+keep_monthly*30; i+=30)); do keep+=("${archives[$i]}"); done
for archive in "${archives[@]}"; do [[ " ${keep[*]} " == *" $archive "* ]] && continue; if [[ "$dry_run" == true ]]; then echo "Would remove $archive and checksum"; else rm -f -- "$archive" "$archive.sha256"; echo "Removed $archive and checksum"; fi; done
