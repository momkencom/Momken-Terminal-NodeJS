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

for key in API_IMAGE WEB_IMAGE CREDENTIAL_ENCRYPTION_KEY MCP_PUBLIC_ORIGIN LOCAL_ADMIN_PASSWORD; do
  grep -Eq "^$key=.+$" "$ENV_FILE" || fail "Missing $key in environment file."
done
grep -Eq '^CREDENTIAL_ENCRYPTION_KEY=[0-9a-fA-F]{64}$' "$ENV_FILE" || fail "CREDENTIAL_ENCRYPTION_KEY must be exactly 64 hexadecimal characters."
grep -Eq '^MCP_ADMIN_KEY=[0-9a-fA-F]{64}$' "$ENV_FILE" || fail "MCP_ADMIN_KEY must be exactly 64 hexadecimal characters."
grep -Fxq 'MCP_PUBLIC_ORIGIN=https://termi.dev.momken.com' "$ENV_FILE" || fail "MCP_PUBLIC_ORIGIN must equal https://termi.dev.momken.com."
pass "Required variables and secret formats are valid (values not displayed)."

docker volume inspect momken-terminal-production-sqlite >/dev/null 2>&1 || fail "Required SQLite volume is missing: momken-terminal-production-sqlite"
docker volume inspect momken-terminal-production-preview-artifacts >/dev/null 2>&1 || fail "Required preview volume is missing."
docker volume inspect momken-terminal-production-ephemeral-downloads >/dev/null 2>&1 || fail "Required ephemeral-download volume is missing."
pass "All required persistent Docker volumes exist."

if [[ -n "$KNOWN_HOSTS_FILE" ]]; then
  [[ -s "$KNOWN_HOSTS_FILE" ]] || fail "SSH known_hosts is missing or empty: $KNOWN_HOSTS_FILE"
  [[ -r "$KNOWN_HOSTS_FILE" ]] || fail "SSH known_hosts is not readable: $KNOWN_HOSTS_FILE"
  pass "SSH known_hosts exists and is readable."
else
  printf 'NOTE: Coolify must mount a verified known_hosts file at /home/app/.ssh/known_hosts.coolify. SSH connections remain fail-closed until trusted host keys are added.\n'
fi

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" config -q || fail "Coolify Compose configuration validation failed."
pass "Coolify Compose configuration is valid."
printf '\nPre-flight passed. No containers were started, stopped, or modified.\n'
