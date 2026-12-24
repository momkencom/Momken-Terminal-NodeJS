# Development Agent Enrollment — Handoff

Updated: 2026-12-24

## Scope and safety

- Repository: `momkencom/Momken-Terminal-NodeJS`, branch `main`.
- Target environment: Development only, `https://termi.dev.momken.com`.
- Never modify the Production host or Production agent service/configuration.
- Never store enrollment codes, bearer tokens, or deployment secrets in this file or logs.

## Completed changes

- The generated installer command in `apps/web/src/components/agent-manager.tsx` now passes the selected `--server` explicitly.
- `apps/web/public/install.sh` maps `termi.dev.momken.com` to the Development instance and uses the independent Development binary/config/service paths.
- `apps/api/src/modules/agents.controller.ts` claims an enrollment using one conditional `UPDATE ... RETURNING`, preventing two concurrent requests from consuming the same one-time code.
- `apps/api/test/api.test.ts` covers replay/unknown codes and concurrent enrollment attempts.
- `.github/workflows/ci.yml` now warns and skips the optional Coolify deploy step when either deployment secret is absent; authenticated deploy behavior is unchanged when both exist.

## Verification evidence

- GitHub Actions run #41: build, lint/typecheck, tests, Drizzle schema checks, PostgreSQL migration/CRUD verification, Docker image builds and GHCR publish all passed. The Coolify deploy step failed because `COOLIFY_TOKEN` was not configured.
- Workflow fix commit: `e09197ecb89c9585615833cd2de9d70a0e3abfd0`.
- Concurrent enrollment regression test commit: `45e3a346c35715696b6f06bc9253e455aa0baef5`.
- CI runs #42 and #43 were started for those commits; check their final status before claiming the latest changes are verified.
- Development health endpoint returned `{"status":"ok","engine":"nestjs","database":"sqlite"}`.
- The running Development API container's public-origin settings resolve to `https://termi.dev.momken.com`; one API container was present and SQLite data is mounted at `/var/lib/momken-terminal/data.sqlite`.
- The currently running API image predates the latest code commits because automatic Coolify deployment did not run. No live deployment was performed in this iteration.

## Remaining work

1. Check CI runs #42 and #43, including the optional-deploy warning on #42.
2. Obtain explicit approval before deploying the new image to the Development Coolify app.
3. After deployment, create a brand-new Development enrollment code and install immediately (the code expires after 10 minutes); verify the generated command uses the Development server and the Development-only systemd unit/config.
4. If a fresh code still receives 401, correlate the enrollment-create and enroll request against the same Development API instance/database without logging the code or its hash.
5. Verify Development agent heartbeat and service state. Confirm Production service and config remain unchanged.

## Known unresolved point

The original 401 has not been reproduced with a fresh, newly-created code on the current deployed image. The server URL mapping is now explicit and the one-time claim is atomic, but neither fact alone proves the historical cause of the 401.
