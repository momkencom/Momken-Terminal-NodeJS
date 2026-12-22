#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
OUTPUT_FILE="${1:-$ROOT_DIR/.env.coolify}"
APP_URL_VALUE="${APP_URL:-${PUBLIC_ORIGIN:-https://terminal.example.com}}"
PUBLIC_ORIGIN_VALUE="${MCP_PUBLIC_ORIGIN:-$APP_URL_VALUE}"
APP_NAME_VALUE="${APP_NAME:-Momken Terminal}"
APP_SHORT_NAME_VALUE="${APP_SHORT_NAME:-}"
APP_SLUG_VALUE="${APP_SLUG:-}"
APP_TAGLINE_VALUE="${APP_TAGLINE:-Devices & infrastructure}"
APP_TAGLINE_AR_VALUE="${APP_TAGLINE_AR:-الأجهزة والبنية التحتية}"
APP_COMPANY_VALUE="${APP_COMPANY:-}"
APP_SUPPORT_EMAIL_VALUE="${APP_SUPPORT_EMAIL:-}"
AGENT_SERVER_URL_VALUE="${AGENT_SERVER_URL:-}"
AGENT_BINARY_NAME_VALUE="${AGENT_BINARY_NAME:-}"
ALLOWED_DEV_ORIGINS_VALUE="${ALLOWED_DEV_ORIGINS:-}"
API_IMAGE_VALUE="${API_IMAGE:-ghcr.io/momkencom/momken-terminal-nodejs/api:latest}"
WEB_IMAGE_VALUE="${WEB_IMAGE:-ghcr.io/momkencom/momken-terminal-nodejs/web:latest}"
COMPOSE_PROJECT_NAME_VALUE="${COMPOSE_PROJECT_NAME:-momken-terminal-coolify}"
VOLUME_PREFIX_VALUE="${VOLUME_PREFIX:-momken-terminal-production}"

if [[ -e "$OUTPUT_FILE" ]]; then
  printf 'Refusing to overwrite existing secrets file: %s\n' "$OUTPUT_FILE" >&2
  printf 'Back it up or choose another output path. This prevents accidental secret rotation.\n' "$OUTPUT_FILE" >&2
  exit 1
fi

command -v openssl >/dev/null 2>&1 || {
  echo "OpenSSL is required. Install openssl and try again." >&2
  exit 1
}

umask 077
credential_key="$(openssl rand -hex 32)"
mcp_admin_key="$(openssl rand -hex 32)"

cat > "$OUTPUT_FILE" <<EOF
# Generated locally. Never commit or share this file.
COMPOSE_PROJECT_NAME=$COMPOSE_PROJECT_NAME_VALUE
VOLUME_PREFIX=$VOLUME_PREFIX_VALUE
API_IMAGE=$API_IMAGE_VALUE
WEB_IMAGE=$WEB_IMAGE_VALUE
APP_NAME=$APP_NAME_VALUE
APP_SHORT_NAME=$APP_SHORT_NAME_VALUE
APP_SLUG=$APP_SLUG_VALUE
APP_TAGLINE=$APP_TAGLINE_VALUE
APP_TAGLINE_AR=$APP_TAGLINE_AR_VALUE
APP_COMPANY=$APP_COMPANY_VALUE
APP_SUPPORT_EMAIL=$APP_SUPPORT_EMAIL_VALUE
APP_URL=$APP_URL_VALUE
MCP_PUBLIC_ORIGIN=$PUBLIC_ORIGIN_VALUE
AGENT_SERVER_URL=$AGENT_SERVER_URL_VALUE
AGENT_BINARY_NAME=$AGENT_BINARY_NAME_VALUE
ALLOWED_DEV_ORIGINS=$ALLOWED_DEV_ORIGINS_VALUE
CREDENTIAL_ENCRYPTION_KEY=$credential_key
MCP_ADMIN_KEY=$mcp_admin_key
REGISTRATION_MODE=closed
EOF

chmod 600 "$OUTPUT_FILE"
printf 'Generated Coolify environment file: %s\n' "$OUTPUT_FILE"
printf 'APP_NAME: %s\n' "$APP_NAME_VALUE"
printf 'APP_URL: %s\n' "$APP_URL_VALUE"
printf 'MCP_PUBLIC_ORIGIN: %s\n' "$PUBLIC_ORIGIN_VALUE"
printf 'Generated 64-character hex values for the encryption key and MCP admin key.\n'
printf 'Create the initial administrator account at /setup after first launch.\n'
printf 'Configure GHCR pull credentials in Coolify if these container packages are private.\n'
printf 'Copy values into the Coolify resource Environment Variables; do not commit this file.\n'
