import { Global, Injectable, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { IncomingMessage } from 'node:http';
import { createErrorReporter, type ErrorReporter } from '@outpost/error-reporting/server';
import pino from 'pino';
import type { Env } from '../config/env.js';
import { clientAddress, VISITOR_HEADER, type ClientRequest } from './client-address.js';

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
  /** A staff member's sign-in was too old for the route; they must sign in again (ADR 0054). */
  reauthRequired: 'authz.reauth_required',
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
  /** A host set, changed or cleared an event's group chat link (ADR 0047). */
  chatLinkChanged: 'event.chat_link_changed',
  /** A venue answered or withdrew through its signed link (ADR 0049). */
  vendorBookingAnswered: 'vendor.booking_answered',
  /** A venue link was refused: unknown, changed, too late or closed. */
  vendorLinkRefused: 'vendor.link_refused',
  /** A venue flagged a request (not us, not OK, stop emails). */
  vendorFlagged: 'vendor.flagged',
  /** Staff set or changed a venue's contact address (never logged itself). */
  vendorContactChanged: 'vendor.contact_changed',
  /**
   * Someone other than staff took a recap photo down (ADR 0050): its uploader or a
   * host (with their id), or a person in it (never their id).
   */
  recapRemoved: 'recap.removed',
} as const;

export type SecurityEventName = (typeof SECURITY_EVENTS)[keyof typeof SECURITY_EVENTS];

/** Refusals are warn (a spike is worth a look); changes of state are info. */
export const SECURITY_EVENT_LEVEL: Record<SecurityEventName, 'info' | 'warn'> = {
  'auth.token_invalid': 'warn',
  'authz.forbidden': 'warn',
  'authz.reauth_required': 'warn',
  'role.granted': 'info',
  'role.revoked': 'info',
  'throttle.limited': 'warn',
  'account.deleted': 'info',
  'data.exported': 'info',
  'event.chat_link_changed': 'info',
  'vendor.booking_answered': 'info',
  'vendor.link_refused': 'warn',
  'vendor.flagged': 'warn',
  'vendor.contact_changed': 'info',
  'recap.removed': 'info',
};

/** Fields allowed on a security event: identifiers and routes only, never contact details. */
export interface SecurityEventFields {
  userId?: string;
  route?: string;
  role?: string;
  via?: string;
  reason?: string;
  eventId?: string;
  /** `set`, `changed` or `cleared`. */
  change?: string;
  /** A chat link's registry key and host name, never the link itself (it is an invite). */
  linkType?: string;
  linkHost?: string;
  vendorId?: string;
  bookingId?: string;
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
  // The visitor's address and its HMAC (ADR 0058); `clientIp` already says who.
  `req.headers["${VISITOR_HEADER}"]`,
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

/** A stack frame line (`    at fn (/path/file.js:1:2)`): code locations, never personal data. */
const STACK_FRAME = /^\s+at\s/;

/**
 * Blanks email-like strings in a stack's message lines only. Frames are left
 * alone: pnpm's paths (`.pnpm/vitest@5.0.2_@types+node@22.1.0/...`) look
 * like addresses to the email pattern.
 */
export function scrubStack(stack: string): string {
  return stack
    .split('\n')
    .map((line) => (STACK_FRAME.test(line) ? line : scrubEmails(line)))
    .join('\n');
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
 * Plain-value error fields that are kept; every other field is dropped. Names
 * as in Node, stripe-node, Prisma and the AWS SDK (UNVERIFIED for every error
 * class). None is free text except `message` and `stack`, which are scrubbed.
 */
const KEPT_ERROR_FIELDS = new Set([
  'type',
  'name',
  'message',
  'stack',
  'code',
  'errno',
  'syscall',
  'status',
  'statusCode',
  // stripe-node
  'rawType',
  'decline_code',
  'doc_url',
  'param',
  'requestId',
  'charge',
  'payment_method_type',
  // Prisma
  'clientVersion',
  'errorCode',
  // AWS SDK
  '$fault',
]);

/** Objects on a Stripe error whose id is kept, as `<name>_id`. */
const ID_OF_ERROR_OBJECTS = ['payment_intent', 'setup_intent'];

const isScalar = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/**
 * An error's own fields and its cause. From the Error itself where there is one:
 * pino's serialized form folds every cause's message and stack into its own,
 * which would carry a wrapped Prisma error's message past the trimming.
 */
function errorParts(err: object): { fields: Record<string, unknown>; cause: unknown } {
  // pino's serialized error keeps the original behind a `raw` getter.
  const original = err instanceof Error ? err : (err as { raw?: unknown }).raw;
  if (original instanceof Error) {
    const fields: Record<string, unknown> = {
      type: original.constructor.name || original.name,
      message: original.message,
      stack: original.stack,
    };
    for (const key in original) {
      if (fields[key] === undefined)
        fields[key] = (original as unknown as Record<string, unknown>)[key];
    }
    return { fields, cause: original.cause };
  }
  const fields = { ...err } as Record<string, unknown>;
  return { fields, cause: fields.cause };
}

/**
 * Error serializer: an allow-list of plain-value fields, and, for Prisma
 * errors, a message cut down to its last line. A `cause` (an Error or not) is
 * serialized by the same rules, three levels deep.
 * - Other fields can hold personal data: Prisma's `meta`, an HTTP client's
 *   `config`, a Stripe SDK error's `raw`, `payment_method` or `payment_intent`
 *   (a cardholder's name, a card's last four digits), or a plain `email` on a
 *   non-Error cause. What identifies an error stays: type, code, decline code,
 *   request id, status, the AWS SDK's `$metadata`, the ids of the PaymentIntent
 *   or SetupIntent a Stripe error names (`payment_intent_id`,
 *   `setup_intent_id`), and an HTTP exception's own error code (as `code`).
 * - Prisma prints the arguments of the failed call (which can hold an email or
 *   a date of birth) before the reason; the reason is the last line.
 */
export function serializeErr(err: unknown, depth = 0): unknown {
  if (err === null || typeof err !== 'object') {
    return depth > 0 && typeof err === 'string' ? scrubEmails(err) : err;
  }
  // pino-http hands a custom serializer the error already serialized (a plain
  // object); called directly it gets the Error itself.
  const { fields, cause } = errorParts(err);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (KEPT_ERROR_OBJECTS.has(key) && value !== null && typeof value === 'object') {
      out[key] = value;
    } else if (KEPT_ERROR_FIELDS.has(key) && isScalar(value)) out[key] = value;
  }
  for (const key of ID_OF_ERROR_OBJECTS) {
    const value = fields[key];
    const id = typeof value === 'object' && value !== null ? (value as { id?: unknown }).id : value;
    if (typeof id === 'string') out[`${key}_id`] = id;
  }
  // Nest's HttpException carries our error body (`{ code: 'card_declined', ... }`) as `response`.
  const response = fields.response as { code?: unknown } | null | undefined;
  if (out.code === undefined && typeof response?.code === 'string') out.code = response.code;
  if (cause !== undefined && cause !== null && depth < 3)
    out.cause = serializeErr(cause, depth + 1);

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
  if (typeof out.stack === 'string') out.stack = scrubStack(out.stack);
  return out;
}

// ---------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------

/**
 * Request log level. 5xx is error; 4xx is the caller's mistake and is warn;
 * an unhandled error on a response that was not a 4xx is error. A 503 from a
 * feature that is off on purpose (`FeatureOffFilter`) is warn, so it does not
 * set off the error alarm.
 */
export function requestLogLevel(
  _req: unknown,
  res: { statusCode: number; locals?: Record<string, unknown> },
  err?: Error,
): 'error' | 'warn' | 'info' {
  if (res.statusCode === 503 && res.locals?.['featureOff'] === true) return 'warn';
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

/**
 * Also sends the error behind each line at level 50 and above to Sentry (ADR 0064), so its
 * rule is the error alarm's: something is broken on our side. What a report holds is decided in
 * `@outpost/error-reporting`; nothing else from the line goes with it.
 */
export function reportLoggedErrors(reporter: ErrorReporter) {
  return function (this: pino.Logger, args: unknown[], method: pino.LogFn, level: number) {
    const first = args[0] as { err?: unknown; res?: unknown } | undefined;
    // pino-http's own line about a 5xx (it has `res`) repeats an error Nest already logged.
    if (level >= 50 && first && !first.res) {
      reporter.report(first instanceof Error ? first : first.err);
    }
    method.apply(this, args as Parameters<pino.LogFn>);
  };
}

/** The `pinoHttp` options for both processes. */
export function pinoHttpOptions(
  env: Pick<Env, 'LOG_LEVEL'> & Partial<Pick<Env, 'SENTRY_DSN' | 'APP_ENV'>>,
  prettyLogs: boolean,
) {
  // Undefined while SENTRY_DSN is unset: no hook, nothing sent.
  const reporter = createErrorReporter({ dsn: env.SENTRY_DSN, environment: env.APP_ENV });
  return {
    ...(reporter && { hooks: { logMethod: reportLoggedErrors(reporter) } }),
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    formatters: {
      log: (object: Record<string, unknown>) => scrubPersonal(object) as Record<string, unknown>,
    },
    // The caller's address, for security investigations (failed sign-ins,
    // refused staff actions). The same answer the rate limits use
    // (`clientAddress`, ADR 0058): the visitor behind the web server when it
    // signed the address, else `req.ip`, which honours the trusted proxy hops.
    // `clientIpVia: 'web'` marks the first case. The standard `remoteAddress`
    // and `remotePort` fields are not logged.
    customProps: (req: IncomingMessage & ClientRequest) => {
      const { address, viaWebServer } = clientAddress(req);
      return viaWebServer ? { clientIp: address, clientIpVia: 'web' } : { clientIp: address };
    },
    serializers: { req: serializeReq, err: serializeErr },
    customLogLevel: requestLogLevel,
    transport: prettyLogs ? { target: 'pino-pretty' } : undefined,
    autoLogging: { ignore: (req: { url?: string }) => isProbe(req.url) },
  };
}
