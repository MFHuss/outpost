# API and worker image (ADR 0012: one image, two commands). Build from the repo root:
#   docker build -f apps/api/Dockerfile -t outpost-api .
# ECS runs it on ARM64 (Graviton); CI builds with --platform linux/arm64.
#
# Two targets share everything up to the `app` stage:
#   runtime  (the default, last stage) the API and worker. No Prisma CLI.
#   migrate  runtime plus the Prisma CLI under /opt/migrate, for the one-off
#            migration and seed task (ADR 0022). Build it with --target migrate.

# The exact Node release in .nvmrc: its bundled ICU must have tzdata 2026c or
# newer (ADR 0035). Change all three together; the check below fails the build.
FROM node:26.14.0-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@outpost/api...
# A self-contained copy of the API with production dependencies only.
RUN pnpm --filter=@outpost/api deploy --prod --legacy /out \
 && cp -r apps/api/dist /out/dist
# `prisma` is a regular dependency of the API (it is the CLI), but the running
# app only needs @prisma/client and the generated code in dist/. Drop the CLI
# and everything that only it pulled in.
RUN node scripts/docker/prune-pnpm-orphans.mjs /out/node_modules prisma

FROM node:26.14.0-slim AS app
COPY scripts/check-tzdata.mjs /tmp/check-tzdata.mjs
RUN node /tmp/check-tzdata.mjs && rm /tmp/check-tzdata.mjs
# Amazon RDS certificate bundle, so the app can connect with sslmode=verify-full.
RUN mkdir -p /opt/rds
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /opt/rds/global-bundle.pem
ENV NODE_ENV=production NODE_EXTRA_CA_CERTS=/opt/rds/global-bundle.pem
WORKDIR /app/apps/api
COPY --from=build --chown=node:node /out ./

# The Prisma CLI, installed on its own with npm at the versions in
# apps/api/package.json, next to the schema, migrations, config and role SQL.
FROM app AS migrate
USER root
COPY apps/api/package.json /tmp/api-package.json
RUN mkdir -p /opt/migrate \
 && cd /opt/migrate \
 && npm init -y > /dev/null \
 && npm install --omit=dev --no-audit --no-fund --loglevel=error \
      "prisma@$(node -p "require('/tmp/api-package.json').dependencies.prisma")" \
      "dotenv@$(node -p "require('/tmp/api-package.json').dependencies.dotenv")" \
 && rm /tmp/api-package.json
COPY --from=build /repo/apps/api/prisma /opt/migrate/prisma
COPY --from=build /repo/apps/api/prisma.config.ts /opt/migrate/prisma.config.ts
COPY --from=build /repo/scripts/deploy/ensure-app-role.sql /opt/migrate/ensure-app-role.sql
# Fails the build if the CLI, its engines, the config or the schema do not load.
RUN /opt/migrate/node_modules/.bin/prisma validate --config /opt/migrate/prisma.config.ts \
 && chown -R node:node /opt/migrate
USER node
CMD ["/opt/migrate/node_modules/.bin/prisma", "migrate", "deploy", "--config", "/opt/migrate/prisma.config.ts"]

FROM app AS runtime
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
