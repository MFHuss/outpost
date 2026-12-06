import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * Locally DATABASE_URL comes from .env. In AWS the task gets DB_HOST, DB_PORT and
 * DB_NAME as plain variables and DB_USER / DB_PASSWORD from the RDS managed
 * secret, so the URL is assembled here (the migrate task runs `prisma migrate deploy`).
 * The app itself builds the same URL in src/config/env.ts.
 */
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const { DB_HOST, DB_PORT = '5432', DB_NAME, DB_USER, DB_PASSWORD } = process.env;
  if (!DB_HOST || !DB_NAME || !DB_USER || !DB_PASSWORD) {
    // `prisma generate` needs no database, so don't fail here.
    return 'postgresql://unset@localhost:5432/unset';
  }
  // The migration engine does its own TLS; `require` encrypts the connection.
  // Whether it also verifies the RDS certificate is UNVERIFIED.
  return (
    `postgresql://${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASSWORD)}` +
    `@${DB_HOST}:${DB_PORT}/${DB_NAME}?sslmode=require`
  );
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: databaseUrl() },
});
