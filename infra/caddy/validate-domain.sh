#!/usr/bin/env bash
set -Eeuo pipefail
host=${1:?Usage: validate-domain.sh FQDN EXPECTED_IPV4}; expected=${2:?Usage: validate-domain.sh FQDN EXPECTED_IPV4}
[[ "$host" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$ && "$host" != *..* ]] || { echo "DOMAIN-001 invalid canonical hostname: $host" >&2; exit 1; }
command -v getent >/dev/null || { echo 'getent is required' >&2; exit 1; }
actual=$(getent ahostsv4 "$host" | awk '{print $1}' | sort -u | paste -sd, - || true)
[[ -n "$actual" ]] || { echo "DOMAIN-002 DNS does not resolve: $host" >&2; exit 1; }
IFS=, read -r -a addresses <<< "$actual"; for address in "${addresses[@]}"; do [[ "$address" == "$expected" ]] || { echo "DOMAIN-003 A record mismatch: expected $expected, got $actual" >&2; exit 1; }; done
echo "DOMAIN-OK $host resolves to $actual"
