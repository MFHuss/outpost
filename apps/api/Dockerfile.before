# API and worker image (ADR 0012: one image, two commands). Build from the repo root:
#   docker build -f apps/api/Dockerfile -t outpost-api .
# ECS runs it on ARM64 (Graviton); CI builds with --platform linux/arm64.

FROM node:22-slim AS base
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

FROM node:22-slim AS runtime
# Amazon RDS certificate bundle, so the app can connect with sslmode=verify-full.
RUN mkdir -p /opt/rds
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /opt/rds/global-bundle.pem
ENV NODE_ENV=production NODE_EXTRA_CA_CERTS=/opt/rds/global-bundle.pem
WORKDIR /app/apps/api
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
