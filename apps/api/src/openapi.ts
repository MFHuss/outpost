// Writes the OpenAPI document for packages/api-client. Needs no database: the
// app is never initialised (no `init` or `listen`), so PrismaService's start-up
// check does not run, and no query runs here.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

process.env.APP_ENV ??= 'local';
process.env.AUTH_MODE ??= 'local';
process.env.LOCAL_AUTH_SECRET ??= 'openapi-generation-only-not-a-real-secret';
process.env.DATABASE_URL ??= 'postgresql://unused@localhost:5432/unused';

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('./app.module.js');
const { buildOpenApiDocument } = await import('./openapi-document.js');

const app = await NestFactory.create(AppModule, { logger: false });
const document = buildOpenApiDocument(app);
const out = resolve(process.argv[2] ?? '../../packages/api-client/openapi.json');
writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
await app.close();
console.warn(`Wrote ${out}`);
