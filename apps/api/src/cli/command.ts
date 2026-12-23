// What every operator command shares: one way to open the database, one way to
// report a failure. The commands run on a deployed task (the worker's or the
// migrate one) and on a developer machine.
import '../load-env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { databaseEnv } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { poolConfigFor } from '../prisma/database-connection.js';

/** Why a command changed nothing, in words for the operator. Printed as it is. */
export class CommandRefused extends Error {}

/**
 * The settings for one connection or a pool, made the way the API and worker
 * make theirs (ADR 0022): an RDS IAM token when DB_AUTH=iam, the URL or
 * password otherwise. Only the database settings are read, because the migrate
 * task has no others.
 */
export function databaseConfig() {
  return poolConfigFor(databaseEnv());
}

/** A database client for a script. The caller disconnects it. */
export function openDatabase(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg(databaseConfig()) });
}

/**
 * One line about an unexpected error. Never the error object: Node prints its
 * fields too, and a database error can carry a connection string or a query's
 * arguments (an email address). Prisma puts the cause on its last line, below
 * the call and its arguments.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const message = error.message.trim();
  const text = message.startsWith('Invalid `') ? (message.split('\n').at(-1) ?? '') : message;
  const { code } = error as { code?: unknown };
  return (
    [text, typeof code === 'string' && !text.includes(code) ? `(${code})` : '']
      .filter(Boolean)
      .join(' ')
      .replace(/\bpostgres(ql)?:\/\/\S+/gi, '[connection string]')
      // An RDS IAM token is a signed URL without its scheme.
      .replace(/\S*X-Amz-\S*/gi, '[token]') || error.name
  );
}

/**
 * Runs a command against the database and closes the connection, whatever
 * happened. Exit code 1 when it refused or failed; 2 is for wrong arguments,
 * which each command checks before it gets here.
 */
export async function runCommand(run: (prisma: PrismaClient) => Promise<void>): Promise<void> {
  let prisma: PrismaClient | undefined;
  try {
    prisma = openDatabase();
    await run(prisma);
  } catch (error) {
    console.error(
      error instanceof CommandRefused ? error.message : `Failed: ${describeError(error)}`,
    );
    process.exitCode = 1;
  } finally {
    await prisma?.$disconnect().catch(() => {});
  }
}
