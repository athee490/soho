#!/usr/bin/env bash
set -Eeuo pipefail
out=${1:-.env}; [[ -e "$out" ]] && { echo "Refusing to overwrite existing $out" >&2; exit 1; }
command -v openssl >/dev/null || { echo 'openssl is required' >&2; exit 1; }
old_umask=$(umask); umask 077
trap 'umask "$old_umask"' EXIT
postgres=$(openssl rand -hex 32); app=$(openssl rand -hex 32); jwt=$(openssl rand -hex 48); encryption=$(openssl rand -hex 32); invite=$(openssl rand -hex 32)
cat > "$out" <<EOF
POSTGRES_PASSWORD=$postgres
SOHO_APP_DB_PASSWORD=$app
JWT_SECRET=$jwt
SOHO_ENCRYPTION_KEY=$encryption
SOHO_INVITATION_HMAC_KEY=$invite
SOHO_PROFILE=self_hosted_single_vps
SOHO_AUTH_PROVIDER=local
SOHO_COMMUNICATION_MODE=native_internal
SOHO_MAIL_MODE=internal_only
SOHO_STORAGE_PROVIDER=filesystem
SOHO_STORAGE_ROOT=/var/lib/soho/files
SOHO_SCANNER_PROVIDER=clamav
SOHO_SCANNER_HOST=clamav
SOHO_BACKUP_ROOT=/var/backups/soho
SOHO_BACKUP_SCHEDULE=0 2 * * *
SOHO_TLS_PROVIDER=caddy
SOHO_MONITORING_MODE=built_in
SOHO_EXTERNAL_TELEMETRY=false
EOF
chmod 600 "$out"; echo "Generated $out with independent secrets (mode 0600)."
