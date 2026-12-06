# ADR 0003: Backend: NestJS on ECS Fargate, RDS Postgres + PostGIS, Prisma

- **Status:** Accepted. Where workers run is refined by [ADR 0012](0012-workers-on-fargate.md).
- **Date:** 2026-09-29

## Context

A single backend has to serve web and mobile, own all authorization and payment logic, and run workers. It should use the same language as the clients (TypeScript) and industry-standard frameworks.

## Decision

- **NestJS** (Node 22 LTS) as a **modular monolith**. The modules are: `identity`, `profiles`, `events`, `participation`, `payments`, `vendors`, `social`, `notifications` and `admin`. One codebase has two entry points: the **API** (HTTP) and the **worker** (queue consumers).
- **OpenAPI** is generated from NestJS decorators; clients are generated from it (ADR 0002).
- **ECS Fargate** behind an ALB for the API. Workers run as Lambda (short, spiky jobs) or a Fargate service (long-running consumers).
- **Amazon RDS for PostgreSQL** with **PostGIS** for location search ("events within 5 km"). Automated backups plus point-in-time recovery; a manual snapshot before risky migrations.
- **Prisma** for the data layer and migrations. PostGIS columns and spatial queries go through raw SQL (Prisma has no native geometry type), wrapped in a small repository.

## Consequences

- Nest's module, DI and guard structure makes the authorization and payment boundaries explicit, and it's widely used in enterprise TypeScript.
- A single service keeps operations simple; modules can be split into services later if they need to be.
- The Prisma and PostGIS workaround is a known cost. Revisit Drizzle if spatial queries get heavy.

## Alternatives considered

- **Fastify / Hono (bare):** lighter and faster, but less structure and a less common enterprise standard.
- **FastAPI (Python):** the founder already knows it from Taggr; it adds less new experience and splits languages.
- **Lambda + API Gateway for the whole API:** cheaper when idle, but cold starts, DB connection handling (needs RDS Proxy) and a harder local setup.
- **Aurora Serverless v2:** nice scaling, higher minimum cost; revisit at scale.
