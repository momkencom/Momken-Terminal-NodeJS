FROM node:22-bookworm-slim AS base
RUN npm install --global bun@1.2.22
WORKDIR /app

FROM base AS deps
COPY package.json bun.lock pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/admin-web/package.json apps/admin-web/package.json
COPY apps/mcp-server/package.json apps/mcp-server/package.json
RUN bun install --frozen-lockfile

FROM deps AS build
ARG API_INTERNAL_URL=http://api:8081
ARG NEXT_PUBLIC_DEMO_LOGIN_ENABLED=false
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_PUBLIC_DEMO_LOGIN_ENABLED=$NEXT_PUBLIC_DEMO_LOGIN_ENABLED
COPY . .
WORKDIR /app/apps/web
RUN mkdir -p public && bun run build

FROM node:22-bookworm-slim AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs
WORKDIR /app
COPY --from=build --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/apps/web/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/apps/web/public ./public
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=12 CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
