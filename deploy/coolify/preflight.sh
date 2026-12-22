#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env.coolify}"
COMPOSE_FILE="$ROOT_DIR/deploy/coolify/compose.yaml"
KNOWN_HOSTS_FILE="${KNOWN_HOSTS_FILE:-}"

fail() { printf 'PRE-FLIGHT FAILED: %s\n' "$*" >&2; exit 1; }
pass() { printf 'OK: %s\n' "$*"; }

[[ -f "$ENV_FILE" ]] || fail "Missing $ENV_FILE. Run deploy/coolify/generate-env.sh first."
[[ -r "$ENV_FILE" ]] || fail "Environment file is not readable."
command -v docker >/dev/null 2>&1 || fail "Docker CLI is not installed."
docker info >/dev/null 2>&1 || fail "Docker Engine is unavailable."
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is unavailable."
pass "Docker Engine and Compose are available."

for key in API_IMAGE WEB_IMAGE CREDENTIAL_ENCRYPTION_KEY MCP_PUBLIC_ORIGIN; do
  grep -Eq "^$key=.+$" "$ENV_FILE" || fail "Missing $key in environment file."
done
grep -Eq '^CREDENTIAL_ENCRYPTION_KEY=[0-9a-fA-F]{64}$' "$ENV_FILE" || fail "CREDENTIAL_ENCRYPTION_KEY must be exactly 64 hexadecimal characters."
grep -Eq '^MCP_ADMIN_KEY=[0-9a-fA-F]{64}$' "$ENV_FILE" || fail "MCP_ADMIN_KEY must be exactly 64 hexadecimal characters."
grep -Eq '^MCP_PUBLIC_ORIGIN=https?://[^[:space:]]+$' "$ENV_FILE" || fail "MCP_PUBLIC_ORIGIN must be a valid http:// or https:// URL."
if grep -Eq '^APP_URL=.+$' "$ENV_FILE"; then
  grep -Eq '^APP_URL=https?://[^[:space:]]+$' "$ENV_FILE" || fail "APP_URL must be a valid http:// or https:// URL when set."
fi
if [[ -n "${EXPECTED_PUBLIC_ORIGIN:-}" ]]; then
  grep -Fxq "MCP_PUBLIC_ORIGIN=$EXPECTED_PUBLIC_ORIGIN" "$ENV_FILE" || fail "MCP_PUBLIC_ORIGIN must equal $EXPECTED_PUBLIC_ORIGIN."
fi
pass "Required variables and secret formats are valid (values not displayed)."

volume_prefix="$(grep -E '^VOLUME_PREFIX=' "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
volume_prefix="${volume_prefix:-${VOLUME_PREFIX:-momken-terminal-production}}"

if [[ "${REQUIRE_EXISTING_VOLUMES:-false}" == "true" ]]; then
  sqlite_volume="${volume_prefix}-sqlite"
  preview_volume="${volume_prefix}-preview-artifacts"
  ephemeral_volume="${volume_prefix}-ephemeral-downloads"
  for volume in "$sqlite_volume" "$preview_volume" "$ephemeral_volume"; do
    docker volume inspect "$volume" >/dev/null 2>&1 || fail "Required persistent volume is missing: $volume"
  done
  pass "All required persistent Docker volumes exist."
else
  printf 'NOTE: Compose defines explicit persistent volumes (%s-*).\n' "$volume_prefix"
fi

if [[ -n "$KNOWN_HOSTS_FILE" ]]; then
  [[ -s "$KNOWN_HOSTS_FILE" ]] || fail "SSH known_hosts is missing or empty: $KNOWN_HOSTS_FILE"
  [[ -r "$KNOWN_HOSTS_FILE" ]] || fail "SSH known_hosts is not readable: $KNOWN_HOSTS_FILE"
  pass "SSH known_hosts exists and is readable."
else
  printf 'NOTE: KNOWN_HOSTS_FILE is optional; the active API uses outbound Connector Agent transport.\n'
fi

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" config -q || fail "Coolify Compose configuration validation failed."
pass "Coolify Compose configuration is valid."
printf '\nPre-flight passed. No containers were started, stopped, or modified.\n'
