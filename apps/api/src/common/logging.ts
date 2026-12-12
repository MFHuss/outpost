import { Global, Injectable, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { IncomingMessage } from 'node:http';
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

/**
 * Keys whose values are personal data or secrets, by name rather than by exact
 * path, so a new field such as `inviteLinkToken` or `cognitoUsername` is
 * covered without anyone remembering to list it: anything ending in email,
 * token, password, secret, address or date of birth; a person's name
 * (`name`, `fullName`, `displayName`, `firstName`, `lastName`, `username` and
 * `*Username`); and a bare `invite`. Deliberately not `*Name` in general:
 * `modelName` or `queueName` are not personal.
 */
export const PERSONAL_KEY =
  /(email|token|password|secret|address|dateofbirth|birthdate)$|^(invite|name|username)$|(full|display|first|last|user)name$/i;

const SKIPPED_KEYS = new Set(['req', 'res', 'err', 'error']);

/**
 * Pino `formatters.log`: copies the logged object with the value of every
 * personal key replaced, to five levels deep. Errors, requests and responses
 * are left to their own serializers. Plain objects and arrays only.
 */
export function scrubPersonal(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => scrubPersonal(item, depth + 1));
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (depth === 0 && SKIPPED_KEYS.has(key)) out[key] = item;
    else if (PERSONAL_KEY.test(key)) out[key] = '[redacted]';
    else out[key] = scrubPersonal(item, depth + 1);
  }
  return out;
}

const EMAIL_IN_TEXT = /[^\s@<>"',;()[\]]+@[^\s@<>"',;()[\]]+\.[^\s@<>"',;()[\]]+/g;

/** Blanks anything that looks like an email address in free text. */
export function scrubEmails(text: string): string {
  return text.replace(EMAIL_IN_TEXT, '[email]');
}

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

/** Object-valued error fields that are kept: the AWS SDK's request metadata (ids and counts). */
const KEPT_ERROR_OBJECTS = new Set(['$metadata']);

/**
 * Error serializer: pino's standard one, minus every nested object and, for
 * Prisma errors, a message cut down to its last line.
 * - Nested objects can hold personal data: Prisma's `meta`, an HTTP client's
 *   `config`, and a Stripe SDK error's `raw`, `payment_method` or
 *   `payment_intent` (a cardholder's name, a card's last four digits). What
 *   identifies an error is plain values, which stay: type, code, decline code,
 *   request id, status. A `cause` is serialized the same way.
 * - Prisma prints the arguments of the failed call (which can hold an email or
 *   a date of birth) before the reason; the reason is the last line.
 */
export function serializeErr(err: unknown, depth = 0): unknown {
  if (err === null || typeof err !== 'object') return err;
  // pino-http hands a custom serializer the error already serialized (a plain
  // object); called directly it gets the Error itself. Spread either way: pino's
  // serialized error keeps the original error behind a `raw` getter.
  const out = {
    ...(err instanceof Error ? pino.stdSerializers.err(err) : err),
  } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(out)) {
    if (value === null || typeof value !== 'object' || KEPT_ERROR_OBJECTS.has(key)) continue;
    if (key === 'cause' && depth < 3) out.cause = serializeErr(value, depth + 1);
    else delete out[key];
  }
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
  // Provider errors (SES, Expo, S3) can name the recipient or the object.
  if (typeof out.message === 'string') out.message = scrubEmails(out.message);
  if (typeof out.stack === 'string') out.stack = scrubEmails(out.stack);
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
    formatters: {
      log: (object: Record<string, unknown>) => scrubPersonal(object) as Record<string, unknown>,
    },
    // The caller's address, for security investigations (failed sign-ins,
    // refused staff actions). `req.ip` honours the trusted proxy hops, so behind
    // the load balancer it is the caller, not the balancer. The standard
    // `remoteAddress` and `remotePort` fields are not logged.
    customProps: (req: IncomingMessage & { ip?: string }) => ({ clientIp: req.ip }),
    serializers: { req: serializeReq, err: serializeErr },
    customLogLevel: requestLogLevel,
    transport: prettyLogs ? { target: 'pino-pretty' } : undefined,
    autoLogging: { ignore: (req: { url?: string }) => isProbe(req.url) },
  };
}
