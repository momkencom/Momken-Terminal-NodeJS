# Deploy Momken Terminal with GitHub Actions and Coolify

The production pipeline is:

1. GitHub Actions installs the Bun-locked workspace, builds and tests the TypeScript applications.
2. On pushes to `main`, GitHub Actions builds the API and web Docker images and publishes immutable SHA tags plus the moving `latest` tags to GitHub Container Registry (GHCR).
3. After both images are published, GitHub Actions calls the Coolify deployment webhook. Coolify pulls the new images and recreates the Compose services.

The production API uses **SQLite**. It does not use PostgreSQL.

## 1. Configure GitHub

Add this repository Actions secret:

- `COOLIFY_WEBHOOK_URL`: the deployment webhook URL generated for this Coolify Compose resource.

The workflow uses the built-in `GITHUB_TOKEN` with `packages: write`; no GHCR password is stored in GitHub secrets.

If the GHCR packages are private, configure a registry credential in Coolify with permission to pull packages from this GitHub owner. Alternatively, make both container packages public after reviewing your image-distribution policy.

## 2. Configure Coolify

Create a **Docker Compose** resource from this repository:

- Repository: `momkencom/Momken-Terminal-NodeJS`
- Branch: `main`
- Compose file: `deploy/coolify/compose.yaml`
- Public service: `web`
- Container port: `3000`
- Domain: `https://terminal.momken.com`

Set these image variables in the Coolify resource:

- `API_IMAGE=ghcr.io/momkencom/momken-terminal-nodejs/api:latest`
- `WEB_IMAGE=ghcr.io/momkencom/momken-terminal-nodejs/web:latest`

Set the deployment webhook URL as the GitHub Actions secret above. Do not put that webhook URL in the repository or in a public issue.

## 3. Generate application secrets

On a trusted workstation:

```sh
bash deploy/coolify/generate-env.sh
```

The script creates `.env.coolify` with mode `0600`. Copy its values into Coolify's Environment Variables. Never commit this file.

Required runtime values:

- `CREDENTIAL_ENCRYPTION_KEY`: 64 hexadecimal characters. Back it up securely; rotating it can make previously encrypted credentials unreadable.
- `MCP_ADMIN_KEY`: 64 hexadecimal characters.
- `MCP_PUBLIC_ORIGIN=https://terminal.momken.com`
- `LOCAL_USER_EMAIL` and `LOCAL_ADMIN_PASSWORD`
- `REGISTRATION_MODE=closed`

Optional SMTP and monitoring values are supported by the API Compose service.

## 4. Persistent data and host prerequisites

The API stores its SQLite database at `/var/lib/momken-terminal/data.sqlite` inside the named volume `momken-terminal-production-sqlite`. The deployment also uses:

- `momken-terminal-production-preview-artifacts`
- `momken-terminal-production-ephemeral-downloads`

For a new installation, create these volumes once on the Coolify Docker host:

```sh
docker volume create momken-terminal-production-sqlite
docker volume create momken-terminal-production-preview-artifacts
docker volume create momken-terminal-production-ephemeral-downloads
```

Do not create a replacement SQLite volume when migrating an existing installation. Back up the current database and verify the restore before cutover.

The API mounts `/etc/momken-terminal/ssh/known_hosts` read-only. Create this file on the Docker host and populate it only with independently verified SSH host keys. Ensure it is readable by the API container's non-root user (UID 1001).

Run the read-only preflight after configuring the host:

```sh
bash deploy/coolify/preflight.sh
```

## 5. Build and deployment behavior

- Pull requests run install, build, lint, test, shell syntax, Compose validation, and Docker image build checks without publishing images or deploying.
- Pushes to `main` run the same checks, publish `api:latest`, `web:latest`, and immutable `<git-sha>` tags to GHCR, then invoke the Coolify webhook.
- `workflow_dispatch` on `main` can be used to rebuild and redeploy the current commit.
- If `COOLIFY_WEBHOOK_URL` is not configured, images are still published but the workflow reports that deployment was skipped.

The Compose services use `pull_policy: always`, so a webhook-triggered redeploy pulls the newly published `latest` images. You can pin `API_IMAGE` and `WEB_IMAGE` to a specific SHA tag in Coolify for controlled rollouts.

After deployment, verify that both services become healthy and that `https://terminal.momken.com` serves the application. Take a database backup and test restore procedures before production cutover.
