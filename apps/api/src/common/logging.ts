import { Global, Injectable, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import pino from 'pino';
import type { Env } from '../config/env.js';

/**
 * Shared logging rules for the API and the worker (SOC-APP-08, SOC-APP-09).
 *
 * Two promises:
 * - Nothing at level 50 (error) or above unless something is broken on our
 *   side. The error alarm counts those lines (ADR 0043), so expected client
 *   errors (401, 403, 404, 429, bad input) log at warn or below.
 * - Personal data and secrets stay out of CloudWatch (90-day retention, wide
 *   read access): no query strings, no tokens in paths, no email, date of
 *   birth or address fields, no Prisma error arguments.
 */

// ---------------------------------------------------------------------------
// Security events
// ---------------------------------------------------------------------------

/**
 * Stable event names. A CloudWatch metric filter matches `{ $.event = "..." }`,
 * so renaming one breaks an alarm: add a new name instead. Listed with their
 * log level in docs/compliance/logging-events.md.
 */
export const SECURITY_EVENTS = {
  /** A bearer token failed verification (bad signature, expired, wrong pool). */
  tokenInvalid: 'auth.token_invalid',
  /** A signed-in person was refused a staff-only route. */
  forbidden: 'authz.forbidden',
  /** A staff role was granted (operator CLI). */
  roleGranted: 'role.granted',
  /** A staff role was revoked (operator CLI). */
  roleRevoked: 'role.revoked',
  /** A request was refused by the rate limiter. */
  throttled: 'throttle.limited',
  /** An account was deleted by its owner. */
  accountDeleted: 'account.deleted',
  /** A person's data export was produced. Reserved: emitted once SOC-APP-05 ships. */
  dataExported: 'data.exported',
} as const;

export type SecurityEventName = (typeof SECURITY_EVENTS)[keyof typeof SECURITY_EVENTS];

/** Refusals are warn (a spike is worth a look); changes of state are info. */
export const SECURITY_EVENT_LEVEL: Record<SecurityEventName, 'info' | 'warn'> = {
  'auth.token_invalid': 'warn',
  'authz.forbidden': 'warn',
  'role.granted': 'info',
  'role.revoked': 'info',
  'throttle.limited': 'warn',
  'account.deleted': 'info',
  'data.exported': 'info',
};

/** Fields allowed on a security event: identifiers and routes only, never contact details. */
export interface SecurityEventFields {
  userId?: string;
  route?: string;
  role?: string;
  via?: string;
  reason?: string;
}

interface LevelLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

/** Writes one structured line with a top-level `event` field. */
export function logSecurityEvent(
  logger: LevelLogger,
  event: SecurityEventName,
  fields: SecurityEventFields = {},
): void {
  logger[SECURITY_EVENT_LEVEL[event]]({ event, ...fields }, event);
}

@Injectable()
export class SecurityEvents {
  constructor(private readonly logger: PinoLogger) {
    logger.setContext('security');
  }

  emit(event: SecurityEventName, fields: SecurityEventFields = {}): void {
    logSecurityEvent(this.logger, event, fields);
  }
}

@Global()
@Module({ providers: [SecurityEvents], exports: [SecurityEvents] })
export class SecurityEventsModule {}

/** Plain pino logger for command line tools that run outside Nest (grant-role). */
export function cliLogger() {
  return pino({ level: 'info', base: { service: 'cli' } });
}

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

const PERSONAL_KEYS = ['email', 'dateOfBirth', 'address', 'token', 'invite', 'password'];

/**
 * Paths redacted wherever they appear within three levels of a logged object
 * (`req.body.email`, `err.meta.email`, `row.user.email`). Free text inside an
 * error message is not covered; see `serializeErr` for the database case.
 */
export const REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'req.body',
  ...PERSONAL_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`, `*.*.*.${key}`]),
];

/** Removes what must not be logged from a request URL: the query string and path tokens. */
export function sanitizeUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  const path = url.split('?', 1)[0] ?? url;
  return path.replace(/(\/push-tokens\/)[^/]+/, '$1[redacted]');
}

/** The path part of a URL, for matching without the query string. */
export function pathOf(url: string | undefined): string {
  return (url ?? '').split('?', 1)[0] ?? '';
}

/**
 * Request serializer: pino's standard one, minus the query string, the query
 * and params objects and any token in the path. Query strings carry invite
 * tokens and `?email=`; params carry push tokens.
 */
function serializeReq(req: unknown): unknown {
  const out = pino.stdSerializers.req(req as never) as unknown as Record<string, unknown>;
  out.url = sanitizeUrl(out.url as string | undefined);
  delete out.query;
  delete out.params;
  return out;
}

/**
 * Error serializer: pino's standard one, minus Prisma's `meta` and, for Prisma
 * errors, a message cut down to its last line. Prisma prints the arguments of
 * the failed call (which can hold an email or a date of birth) before the
 * reason; the reason is the last line.
 */
export function serializeErr(err: unknown): unknown {
  // pino-http hands a custom serializer the error already serialized (a plain
  // object); called directly it gets the Error itself.
  const out = (err instanceof Error
    ? pino.stdSerializers.err(err)
    : { ...(err as object) }) as unknown as Record<string, unknown>;
  delete out.meta;
  delete out.config;
  const name = String(out.name ?? out.type ?? '');
  if (name.startsWith('PrismaClient')) {
    const lines = String(out.message ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    out.message = `${name}: ${lines.at(-1) ?? ''}`;
    // The stack repeats the full message on its first line.
    out.stack = undefined;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------

/**
 * Request log level. 5xx is error; 4xx is the caller's mistake and is warn;
 * an unhandled error on a response that was not a 4xx is error.
 */
export function requestLogLevel(
  _req: unknown,
  res: { statusCode: number },
  err?: Error,
): 'error' | 'warn' | 'info' {
  if (res.statusCode >= 500) return 'error';
  if (res.statusCode >= 400) return 'warn';
  if (err) return 'error';
  return 'info';
}

/** Probes that would drown the logs: the load balancer checks every few seconds. */
export function isProbe(url: string | undefined): boolean {
  const path = pathOf(url);
  return path === '/health' || path === '/health/ready';
}

/** The `pinoHttp` options for both processes. */
export function pinoHttpOptions(env: Pick<Env, 'LOG_LEVEL'>, prettyLogs: boolean) {
  return {
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    serializers: { req: serializeReq, err: serializeErr },
    customLogLevel: requestLogLevel,
    transport: prettyLogs ? { target: 'pino-pretty' } : undefined,
    autoLogging: { ignore: (req: { url?: string }) => isProbe(req.url) },
  };
}
