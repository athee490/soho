#!/usr/bin/env bash
set -Eeuo pipefail
state_dir=${SOHO_STATE_DIR:-.soho-state}; state_file="$state_dir/install.state"; mkdir -p "$state_dir"; chmod 700 "$state_dir"
usage(){ echo "Usage: $0 {status|advance STAGE|reset|uninstall}"; }
write_state(){ local stage=$1 tmp="$state_file.tmp"; printf '%s\n' "$stage" > "$tmp"; chmod 600 "$tmp"; mv -f "$tmp" "$state_file"; }
case "${1:-status}" in
 status) printf 'stage=%s\n' "$(cat "$state_file" 2>/dev/null || echo preflight)" ;;
 advance) stage=${2:?stage required}; case "$stage" in preflight|prepare|fetch|configure|migrate|start|verify|bootstrap-ready) write_state "$stage"; echo "state=$stage";; *) echo "Unknown stage: $stage" >&2; exit 2;; esac ;;
 reset) [[ "${SOHO_RESET_CONFIRM:-}" == "RESET_INSTALL_STATE" ]] || { echo 'Refusing reset without SOHO_RESET_CONFIRM=RESET_INSTALL_STATE.' >&2; exit 1; }; rm -f "$state_file"; echo 'state reset; persistent data was not touched.' ;;
 uninstall) [[ "${SOHO_UNINSTALL_CONFIRM:-}" == "UNINSTALL_KEEP_DATA" ]] || { echo 'Refusing uninstall without SOHO_UNINSTALL_CONFIRM=UNINSTALL_KEEP_DATA.' >&2; exit 1; }; echo 'Application files may be removed by the operator; persistent volumes and backups are intentionally retained.' ;;
 *) usage; exit 2;;
esac
