#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
OUTPUT_FILE="${1:-$ROOT_DIR/.env.coolify}"
PUBLIC_ORIGIN="https://termi.dev.momken.com"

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
local_admin_password="$(openssl rand -hex 32)"

cat > "$OUTPUT_FILE" <<EOF
# Generated locally. Never commit or share this file.
API_IMAGE=ghcr.io/momkencom/momken-terminal-nodejs/api:latest
WEB_IMAGE=ghcr.io/momkencom/momken-terminal-nodejs/web:latest
CREDENTIAL_ENCRYPTION_KEY=$credential_key
MCP_ADMIN_KEY=$mcp_admin_key
MCP_PUBLIC_ORIGIN=$PUBLIC_ORIGIN
LOCAL_USER_EMAIL=admin@momken.com
LOCAL_ADMIN_PASSWORD=$local_admin_password
REGISTRATION_MODE=closed
EOF

chmod 600 "$OUTPUT_FILE"
printf 'Generated Coolify environment file: %s\n' "$OUTPUT_FILE"
printf 'MCP_PUBLIC_ORIGIN: %s\n' "$PUBLIC_ORIGIN"
printf 'Generated 64-character hex values for the encryption key and admin credentials.\n'
printf 'Configure GHCR pull credentials in Coolify if these container packages are private.\n'
printf 'Copy values into the Coolify resource Environment Variables; do not commit this file.\n'
