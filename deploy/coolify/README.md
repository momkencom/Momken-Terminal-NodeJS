# Deploy Momken Terminal with GitHub Actions and Coolify

The production pipeline is:

1. GitHub Actions installs the Bun-locked workspace, builds and tests the TypeScript applications.
2. On pushes to `main`, GitHub Actions builds the API and web Docker images and publishes immutable SHA tags plus the moving `latest` tags to GitHub Container Registry (GHCR).
3. After both images are published, GitHub Actions calls the Coolify deployment webhook. Coolify pulls the new images and recreates the Compose services.

The production API uses **SQLite**. It does not use PostgreSQL.

## 1. Configure GitHub

Add this repository Actions secret:

- `COOLIFY_WEBHOOK_URL`: the authenticated Deploy Webhook URL copied from this Coolify application.
- `COOLIFY_TOKEN`: a Coolify API token with the `deploy` permission for the application's team.

The workflow uses the built-in `GITHUB_TOKEN` with `packages: write`; no GHCR password is stored in GitHub secrets. Coolify's Deploy Webhook is called with an authenticated HTTP `POST` and the bearer token.

If the GHCR packages are private, configure a registry credential in Coolify with permission to pull packages from this GitHub owner. Alternatively, make both container packages public after reviewing your image-distribution policy.

## 2. Configure Coolify

Create a **Docker Compose** resource from this repository:

- Repository: `momkencom/Momken-Terminal-NodeJS`
- Branch: `main`
- Compose file: `deploy/coolify/compose.yaml`
- Public service: `web`
- Container port: `3000`
- Domain: `https://termi.dev.momken.com`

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
- `MCP_PUBLIC_ORIGIN=https://termi.dev.momken.com`
- `REGISTRATION_MODE=closed`

On first launch without an existing administrator, the application automatically redirects to `/setup` to create the initial admin account.

Optional SMTP and monitoring values are supported by the API Compose service.

## 4. Persistent data and host prerequisites

The API stores its SQLite database at `/var/lib/momken-terminal/data.sqlite`. Coolify parses the Compose volume declarations and creates one resource-scoped persistent volume for each mount:

- `sqlite-data` for the SQLite database
- `preview-artifacts` for Compose preview artifacts
- `ephemeral-downloads` for temporary downloads

Do not add duplicate persistent-storage entries in Coolify; let the Compose resource manage these three volumes. Do not replace or rename the SQLite volume when migrating an existing installation. Back up the current database and verify the restore before cutover.

The API reads SSH trust data from `/home/app/.ssh/known_hosts.coolify`, supplied by a Coolify **file-storage** entry. Configure that entry as a file (not a directory) and add only independently verified host keys. The initial file contains only a comment, so SSH connections reject unknown hosts by design. Do not use unverified `ssh-keyscan` output as a trust decision.

For a manual Compose deployment, pass `KNOWN_HOSTS_FILE=/path/to/verified/known_hosts` to the preflight script. To require already-existing persistent volumes, set `REQUIRE_EXISTING_VOLUMES=true`; for a Coolify resource, also set `COOLIFY_RESOURCE_UUID` to its application UUID. On a new Coolify install, leave the volume check disabled so Coolify can create the volumes during the first deployment.

Run the read-only preflight after configuring the environment:

```sh
bash deploy/coolify/preflight.sh
```

## 5. Build and deployment behavior

- Pull requests run install, build, lint, test, shell syntax, Compose validation, and Docker image build checks without publishing images or deploying.
- Pushes to `main` run the same checks, publish `api:latest`, `web:latest`, and immutable `<git-sha>` tags to GHCR, then invoke the Coolify webhook.
- `workflow_dispatch` on `main` can be used to rebuild and redeploy the current commit.
- The deployment job fails if either `COOLIFY_WEBHOOK_URL` or `COOLIFY_TOKEN` is missing, so a published image cannot be mistaken for a completed deployment.

The Compose services use `pull_policy: always`, so a webhook-triggered redeploy pulls the newly published `latest` images. You can pin `API_IMAGE` and `WEB_IMAGE` to a specific SHA tag in Coolify for controlled rollouts.

After deployment, verify that both services become healthy and that `https://termi.dev.momken.com` serves the application. Take a database backup and test restore procedures before production cutover.
