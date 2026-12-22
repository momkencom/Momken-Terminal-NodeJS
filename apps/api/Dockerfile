FROM node:22-bookworm-slim AS base
RUN npm install --global bun@latest
WORKDIR /app

FROM base AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/admin-web/package.json apps/admin-web/package.json
COPY apps/mcp-server/package.json apps/mcp-server/package.json
RUN bun install --frozen-lockfile

FROM deps AS build
COPY . .
WORKDIR /app
RUN bun run --filter=./apps/mcp-server build \
    && bun run --filter=./apps/api build \
    && test -f apps/mcp-server/dist/index.js

FROM node:22-bookworm-slim AS runner
ENV NODE_ENV=production API_ADDR=0.0.0.0:8081 SQLITE_DB_PATH=/var/lib/momken-terminal/data.sqlite
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libstdc++6 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 app \
    && useradd --system --uid 1001 --gid app --home-dir /home/app --create-home app \
    && mkdir -p /var/lib/momken-terminal/ephemeral-downloads /home/app/.ssh /workspace/momken-health/artifacts/compose-previews \
    && chown -R app:app /var/lib/momken-terminal /home/app /workspace/momken-health/artifacts/compose-previews
WORKDIR /app
COPY --from=deps --chown=app:app /app/node_modules ./node_modules
COPY --from=deps --chown=app:app /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps --chown=app:app /app/apps/mcp-server/node_modules ./apps/mcp-server/node_modules
COPY --from=deps --chown=app:app /app/package.json ./package.json
COPY --from=deps --chown=app:app /app/apps/api/package.json ./apps/api/package.json
COPY --from=deps --chown=app:app /app/apps/mcp-server/package.json ./apps/mcp-server/package.json
COPY --from=build --chown=app:app /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=app:app /app/apps/mcp-server/dist ./apps/mcp-server/dist
USER app
EXPOSE 8081
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=12 CMD curl --fail --silent http://127.0.0.1:8081/healthz || exit 1
CMD ["node", "apps/api/dist/main.js"]
