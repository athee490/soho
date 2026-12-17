#!/usr/bin/env bash
set -Eeuo pipefail
json=false; [[ "${1:-}" == "--json" ]] && json=true
fail=0; checks=()
check(){ local id="$1" ok="$2" message="$3"; checks+=("$id|$ok|$message"); [[ "$ok" == pass ]] || fail=1; }
command -v docker >/dev/null && check DEP-DOCKER pass 'Docker is available' || check DEP-DOCKER fail 'Install Docker Engine and Compose v2.'
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then check DEP-COMPOSE pass 'Docker Compose v2 is available'; else check DEP-COMPOSE fail 'Install the Docker Compose plugin.'; fi
arch=$(uname -m); [[ "$arch" == x86_64 || "$arch" == aarch64 ]] && check DEP-ARCH pass "Supported architecture: $arch" || check DEP-ARCH fail "Unsupported architecture: $arch"
mem=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0); (( mem >= 2048 )) && check DEP-MEMORY pass "${mem}MB RAM detected" || check DEP-MEMORY warn "At least 2GB RAM is recommended."
disk=$(df -Pk . | awk 'NR==2{print $4}'); (( disk >= 1024*1024*10 )) && check DEP-DISK pass 'At least 10GB free disk detected' || check DEP-DISK warn 'Less than 10GB free disk space is available.'
if $json; then printf '['; first=true; for item in "${checks[@]}"; do IFS='|' read -r id status message <<<"$item"; $first || printf ','; first=false; printf '{"id":"%s","status":"%s","message":"%s"}' "$id" "$status" "$message"; done; printf ']\n'; else printf '%-18s %-6s %s\n' ID STATUS MESSAGE; printf '%s\n' "${checks[@]}" | column -t -s '|'; fi
exit "$fail"
