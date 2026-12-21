# syntax=docker/dockerfile:1

# Lattice OS production container for self-hosted / appliance distribution.
# The Next.js config emits `output: standalone` outside Vercel/Tauri builds,
# so the runtime image only needs the traced server bundle and static assets.

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN apk add --no-cache libc6-compat \
  && corepack enable
WORKDIR /app

FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1
# Install from the complete workspace so overrides, patched dependencies,
# workspace manifests and package-local node_modules stay in the same stage.
# .dockerignore excludes local credentials and generated dependency trees.
COPY . .
RUN test "$(pnpm --version)" = "11.6.0" \
  && pnpm install --frozen-lockfile
RUN pnpm build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN apk add --no-cache curl \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./

COPY --from=builder --chown=nextjs:nodejs /app/scripts/preflight-healthcheck.cjs ./preflight-healthcheck.cjs

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD ["node", "/app/preflight-healthcheck.cjs"]

CMD ["node", "server.js"]
