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
# Both FROM lines are pinned by the digest of the multi-architecture index
# (ADR 0046). Keep the tag in front of the digest: Dependabot's Docker updates
# bump both, and the .nvmrc check in ci.yml reads the tag.
FROM node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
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

# The Prisma CLI for the migrate target, installed with npm at the versions in
# apps/api/package.json. It gets its own stage so the app stage can drop npm.
FROM base AS prisma-cli
COPY apps/api/package.json /tmp/api-package.json
RUN mkdir -p /opt/migrate \
 && cd /opt/migrate \
 && npm init -y > /dev/null \
 && npm install --omit=dev --no-audit --no-fund --loglevel=error \
      "prisma@$(node -p "require('/tmp/api-package.json').dependencies.prisma")" \
      "dotenv@$(node -p "require('/tmp/api-package.json').dependencies.dotenv")"

FROM node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS app
# Debian security updates published since the base image was built (SOC-APP-03),
# with the package lists removed in the same layer.
# A cached layer keeps the packages of the day it was first built, so later
# fixes would never arrive. The workflows pass today's date (UTC), which makes
# this layer build again once a day. A local build without the argument uses
# whatever is cached: add --build-arg APT_UPDATES_AS_OF=$(date -u +%F) or
# --no-cache when the packages must be current.
ARG APT_UPDATES_AS_OF=not-set
RUN echo "Debian updates as of ${APT_UPDATES_AS_OF}" \
 && apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*
# The API never runs npm, npx or corepack, and the npm CLI carries its own
# dependencies that scanners flag. Removed here; the build stages above keep them.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY scripts/check-tzdata.mjs /tmp/check-tzdata.mjs
RUN node /tmp/check-tzdata.mjs && rm /tmp/check-tzdata.mjs
# Amazon RDS certificate bundle, so the app can connect with sslmode=verify-full.
# The download is checked against a SHA-256 (INF-18). AWS replaces the bundle from
# time to time; when the build fails here, read the new file, confirm it is the one
# AWS publishes, and update the checksum. Value taken 2026-12-11 from the download
# itself: UNVERIFIED against a value published by AWS (none found).
RUN mkdir -p /opt/rds
ADD --chmod=644 --checksum=sha256:90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /opt/rds/global-bundle.pem
ENV NODE_ENV=production NODE_EXTRA_CA_CERTS=/opt/rds/global-bundle.pem
WORKDIR /app/apps/api
COPY --from=build --chown=node:node /out ./

# The Prisma CLI from the prisma-cli stage, next to the schema, migrations, config
# and role SQL.
FROM app AS migrate
COPY --from=prisma-cli --chown=node:node /opt/migrate /opt/migrate
COPY --from=build --chown=node:node /repo/apps/api/prisma /opt/migrate/prisma
COPY --from=build --chown=node:node /repo/apps/api/prisma.config.ts /opt/migrate/prisma.config.ts
COPY --from=build --chown=node:node /repo/scripts/deploy/ensure-app-role.sql /opt/migrate/ensure-app-role.sql
# Fails the build if the CLI, its engines, the config or the schema do not load.
USER node
RUN /opt/migrate/node_modules/.bin/prisma validate --config /opt/migrate/prisma.config.ts
CMD ["/opt/migrate/node_modules/.bin/prisma", "migrate", "deploy", "--config", "/opt/migrate/prisma.config.ts"]

FROM app AS runtime
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
