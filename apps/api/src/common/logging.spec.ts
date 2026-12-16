import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Module,
  NotFoundException,
  Post,
  UseGuards,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule, Logger, PinoLogger } from 'nestjs-pino';
import { Writable } from 'node:stream';
import pino from 'pino';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { Public } from '../auth/decorators.js';
import { RefusedTokenLimiter, UserThrottlerGuard } from '../auth/throttle.js';
import { TOKEN_VERIFIER, VerifierUnavailableError } from '../auth/token-verifier.js';
import { IdentityService } from '../identity/identity.service.js';
import { Roles, RolesGuard } from '../moderation/roles.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isProbe,
  pinoHttpOptions,
  REDACT_PATHS,
  requestLogLevel,
  sanitizeUrl,
  SECURITY_EVENT_LEVEL,
  SECURITY_EVENTS,
  SecurityEventsModule,
  scrubPersonal,
  serializeErr,
} from './logging.js';

// The event names are part of the alarm contract (docs/compliance/logging-events.md).
describe('security event names (SOC-APP-08)', () => {
  it('are stable', () => {
    expect(Object.values(SECURITY_EVENTS).sort()).toEqual([
      'account.deleted',
      'auth.token_invalid',
      'authz.forbidden',
      'authz.reauth_required',
      'data.exported',
      'event.chat_link_changed',
      'recap.removed',
      'role.granted',
      'role.revoked',
      'throttle.limited',
      'vendor.booking_answered',
      'vendor.contact_changed',
      'vendor.flagged',
      'vendor.link_refused',
    ]);
  });

  it('log at info or warn, never error', () => {
    for (const level of Object.values(SECURITY_EVENT_LEVEL))
      expect(['info', 'warn']).toContain(level);
    expect(Object.keys(SECURITY_EVENT_LEVEL).sort()).toEqual(Object.values(SECURITY_EVENTS).sort());
  });
});

describe('request log level and probes (SOC-APP-08, SOC-APP-12)', () => {
  it('keeps 4xx below error and 5xx at error', () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      expect(requestLogLevel({}, { statusCode: status }, new Error('x'))).toBe('warn');
    }
    expect(requestLogLevel({}, { statusCode: 500 })).toBe('error');
    expect(requestLogLevel({}, { statusCode: 503 })).toBe('error');
    expect(requestLogLevel({}, { statusCode: 200 })).toBe('info');
  });

  it('logs a 503 from a feature that is off on purpose as warn, but only that', () => {
    expect(requestLogLevel({}, { statusCode: 503, locals: { featureOff: true } })).toBe('warn');
    expect(requestLogLevel({}, { statusCode: 503, locals: {} })).toBe('error');
    expect(requestLogLevel({}, { statusCode: 500, locals: { featureOff: true } })).toBe('error');
  });

  it('does not log the load balancer probes', () => {
    expect(isProbe('/health')).toBe(true);
    expect(isProbe('/health/ready')).toBe(true);
    expect(isProbe('/health/ready?x=1')).toBe(true);
    expect(isProbe('/v1/explore')).toBe(false);
  });
});

describe('redaction helpers (SOC-APP-09)', () => {
  it('drops query strings and push tokens from URLs', () => {
    expect(sanitizeUrl('/v1/events/by-slug/x?invite=SECRET&email=a@b.ca')).toBe(
      '/v1/events/by-slug/x',
    );
    expect(sanitizeUrl('/v1/me/push-tokens/ExponentPushToken[abc]')).toBe(
      '/v1/me/push-tokens/[redacted]',
    );
  });

  it('cuts a Prisma error down to its reason', () => {
    const error = new Error(
      'Invalid `prisma.user.create()` invocation:\n\n{ data: { email: "a@b.ca" } }\n\nUnique constraint failed on the fields: (`email`)',
    );
    error.name = 'PrismaClientKnownRequestError';
    Object.assign(error, { meta: { target: ['email'], value: 'a@b.ca' } });
    const out = JSON.stringify(serializeErr(error));
    expect(out).not.toContain('a@b.ca');
    expect(out).toContain('Unique constraint failed');
  });

  // Review of #49: a Stripe SDK error carries the raw response and the objects
  // it names (field names as in stripe-node; UNVERIFIED against every error type).
  class StripeCardError extends Error {}
  const stripeLike = () => {
    const error = new StripeCardError('Your card was declined.');
    Object.assign(error, {
      type: 'StripeCardError',
      code: 'card_declined',
      decline_code: 'insufficient_funds',
      requestId: 'req_123',
      statusCode: 402,
      raw: {
        message: 'Your card was declined.',
        payment_method: { billing_details: { name: 'Avery Lam' } },
      },
      payment_method: {
        id: 'pm_1',
        card: { last4: '9995' },
        billing_details: { name: 'Avery Lam' },
      },
      payment_intent: {
        id: 'pi_1',
        last_payment_error: { payment_method: { card: { last4: '9995' } } },
      },
      headers: { 'request-id': 'req_123' },
      cause: Object.assign(new Error('inner'), { raw: { billing_details: { name: 'Avery Lam' } } }),
    });
    return error;
  };

  it("drops a provider error's nested objects and keeps what identifies it", () => {
    for (const input of [stripeLike(), pino.stdSerializers.err(stripeLike())]) {
      const out = serializeErr(input) as Record<string, unknown>;
      const json = JSON.stringify(out);
      expect(json).not.toContain('Avery Lam');
      expect(json).not.toContain('9995');
      for (const key of ['raw', 'payment_method', 'payment_intent', 'headers']) {
        expect(out).not.toHaveProperty(key);
      }
      expect(out).toMatchObject({
        type: 'StripeCardError',
        code: 'card_declined',
        decline_code: 'insufficient_funds',
        requestId: 'req_123',
        statusCode: 402,
        message: expect.stringContaining('Your card was declined.'),
      });
    }
  });

  // Review of #51: the ids operators look a payment up by, and our own error code.
  it("keeps a Stripe error's PaymentIntent and SetupIntent ids as flat fields", () => {
    const setup = Object.assign(new StripeCardError('declined'), {
      setup_intent: { id: 'seti_1', payment_method: { card: { last4: '9995' } } },
    });
    for (const input of [stripeLike(), pino.stdSerializers.err(stripeLike())]) {
      expect(serializeErr(input)).toMatchObject({ payment_intent_id: 'pi_1' });
    }
    const out = serializeErr(setup) as Record<string, unknown>;
    expect(out).toMatchObject({ setup_intent_id: 'seti_1' });
    expect(out).not.toHaveProperty('setup_intent');
    expect(JSON.stringify(out)).not.toContain('9995');
  });

  it("keeps an HTTP exception's own error code, not its body", () => {
    const error = new HttpException(
      { code: 'card_declined', reason: 'insufficient_funds', email: 'a@b.ca' },
      HttpStatus.PAYMENT_REQUIRED,
    );
    for (const input of [error, pino.stdSerializers.err(error)]) {
      const out = serializeErr(input) as Record<string, unknown>;
      expect(out).toMatchObject({ code: 'card_declined', status: 402 });
      expect(out).not.toHaveProperty('response');
      expect(JSON.stringify(out)).not.toContain('a@b.ca');
    }
  });

  it('serializes a cause by the same rules: a wrapped Prisma error is cut down', () => {
    const prisma = new Error(
      'Invalid `prisma.user.create()` invocation:\n\n{ data: { email: "a@b.ca", name: "Avery Lam" } }\n\nUnique constraint failed on the fields: (`email`)',
    );
    prisma.name = 'PrismaClientKnownRequestError';
    Object.assign(prisma, { code: 'P2002', meta: { target: ['email'] } });
    const wrapped = new Error('Join failed', { cause: prisma });
    for (const input of [wrapped, pino.stdSerializers.err(wrapped)]) {
      const out = serializeErr(input) as Record<string, unknown>;
      const json = JSON.stringify(out);
      expect(json).not.toContain('a@b.ca');
      expect(json).not.toContain('Avery Lam');
      expect(out.message).toBe('Join failed');
      expect(out.cause).toMatchObject({
        code: 'P2002',
        message: expect.stringContaining('Unique constraint failed'),
      });
    }
  });

  it('keeps only the allowed plain fields of a cause that is not an Error', () => {
    const plain = { code: 'E_SEND', email: 'a@b.ca', recipient: 'Avery Lam', attempt: 2 };
    for (const error of [
      new Error('Send failed', { cause: plain }),
      Object.assign(new Error('Send failed'), { cause: plain }),
    ]) {
      for (const input of [error, pino.stdSerializers.err(error)]) {
        const out = serializeErr(input) as Record<string, unknown>;
        expect(out.cause).toEqual({ code: 'E_SEND' });
        expect(JSON.stringify(out)).not.toMatch(/a@b\.ca|Avery Lam/);
      }
    }
  });

  // Second review of #51: pnpm paths in stack frames look like email addresses.
  it('scrubs emails from the message lines of a stack, not from its frames', () => {
    const frame =
      '    at run (/w/node_modules/.pnpm/vitest@5.0.2_@types+node@22.1.0_jsdom@26.1.0/node_modules/vitest/dist/index.js:10:5)';
    const error = new Error('No user person@example.ca');
    error.stack = `Error: No user person@example.ca\n${frame}`;
    const out = serializeErr(error) as { stack: string; message: string };
    expect(out.stack).toBe(`Error: No user [email]\n${frame}`);
    expect(out.message).toBe('No user [email]');
  });

  it('covers the personal fields at several depths', () => {
    for (const key of ['email', 'dateOfBirth', 'address', 'token', 'invite']) {
      expect(REDACT_PATHS).toContain(key);
      expect(REDACT_PATHS).toContain(`*.*.${key}`);
    }
  });
});

// A small app with the real guards, the shared logger options and a sink, to
// assert on the JSON that would reach CloudWatch.
const SECRETS = [
  'SECRET-INVITE',
  'person@example.ca',
  '1990-04-02',
  '12 Elm St',
  'ExponentPushToken[abc123]',
  'Bearer top-secret-token',
];

@Controller()
class ProbeController {
  constructor(private readonly logger: PinoLogger) {}

  @Get('ok')
  @Public()
  ok() {
    return { ok: true };
  }

  @Get('missing')
  @Public()
  missing() {
    throw new NotFoundException();
  }

  @Get('boom')
  @Public()
  boom() {
    throw new Error('database exploded');
  }

  @Get('staff')
  @UseGuards(RolesGuard)
  @Roles('moderator')
  staff() {
    return {};
  }

  @Get('forbidden')
  @Public()
  forbidden() {
    throw new ForbiddenException({ code: 'nope' });
  }

  @Post('echo')
  @Public()
  echo(@Body() body: unknown) {
    this.logger.info({ body, user: { profile: { email: SECRETS[1] } } }, 'echo');
    return body;
  }

  @Delete('push-tokens/:token')
  @Public()
  remove() {
    return {};
  }

  @Get('keys')
  @Public()
  keys() {
    this.logger.info(
      {
        inviteLinkToken: 'LINK-TOKEN',
        fullName: 'Jane Q Public',
        displayName: 'jqp-display',
        row: { cognitoUsername: 'cognito-user-1', clientSecret: 'x-secret', queueName: 'queue-a' },
        modelName: 'Person',
      },
      'keys',
    );
    return {};
  }

  @Get('worker-style')
  @Public()
  workerStyle() {
    const error = new Error(
      'Invalid `prisma.user.update()`:\n\n{ email: "person@example.ca" }\n\nRecord not found',
    );
    error.name = 'PrismaClientKnownRequestError';
    this.logger.error(
      {
        err: error,
        jobId: 'job1',
        payload: { email: SECRETS[1], dateOfBirth: SECRETS[2], address: SECRETS[3] },
      },
      'Job failed',
    );
    return {};
  }
}

describe('request logs end to end (SOC-APP-08, SOC-APP-09)', () => {
  let app: INestApplication;
  const written: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, done) {
      written.push(...chunk.toString().split('\n').filter(Boolean));
      done();
    },
  });
  const records = () => written.map((line) => JSON.parse(line) as Record<string, unknown>);
  const events = () => records().filter((r) => r.event);
  const userRoles: unknown[] = [];

  beforeAll(async () => {
    @Module({
      imports: [
        LoggerModule.forRoot({ pinoHttp: [pinoHttpOptions({ LOG_LEVEL: 'info' }, false), sink] }),
        SecurityEventsModule,
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5 }]),
      ],
      controllers: [ProbeController],
      providers: [
        RolesGuard,
        RefusedTokenLimiter,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: UserThrottlerGuard },
        {
          provide: TOKEN_VERIFIER,
          useValue: {
            verify: (token: string) =>
              token === 'good'
                ? Promise.resolve({ sub: 's' })
                : Promise.reject(
                    token === 'keys-down'
                      ? new VerifierUnavailableError(new Error('timed out'))
                      : new Error('bad'),
                  ),
          },
        },
        {
          provide: IdentityService,
          useValue: { findOrCreate: () => Promise.resolve({ id: 'u1', status: 'active' }) },
        },
        { provide: PrismaService, useValue: { userRole: { findMany: () => userRoles } } },
      ],
    })
    class TestModule {}

    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = moduleRef.createNestApplication({ bufferLogs: true, rawBody: true });
    app.useLogger(app.get(Logger));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('logs expected client errors below level 50 and a server error at 50', async () => {
    const http = app.getHttpServer();
    await request(http).get('/missing').expect(404);
    await request(http).get('/forbidden').expect(403);
    await request(http).get('/staff').expect(401);
    await request(http)
      .post('/echo')
      .set('content-type', 'application/json')
      .send('{"broken":')
      .expect(400);
    expect(records().filter((r) => r.req).length).toBeGreaterThanOrEqual(3);
    for (const line of records()) expect(line.level as number).toBeLessThan(50);

    await request(http).get('/boom').expect(500);
    expect(records().some((r) => (r.level as number) >= 50)).toBe(true);
  });

  it('emits auth.token_invalid and authz.forbidden with a top-level event field', async () => {
    const http = app.getHttpServer();
    written.length = 0;
    await request(http).get('/staff').set('authorization', 'Bearer nonsense').expect(401);
    await request(http).get('/staff').set('authorization', 'Bearer good').expect(403);
    const seen = events();
    expect(seen.map((e) => e.event)).toEqual(['auth.token_invalid', 'authz.forbidden']);
    expect(seen.every((e) => e.level === 40)).toBe(true);
    expect(seen[1]).toMatchObject({ userId: 'u1', route: 'GET /staff' });
    expect(JSON.stringify(seen)).not.toContain('nonsense');
  });

  it('answers 503, not 401, when the signing keys could not be fetched, and lets nobody in (D014)', async () => {
    const http = app.getHttpServer();
    written.length = 0;
    const { body } = await request(http)
      .get('/staff')
      .set('authorization', 'Bearer keys-down')
      .expect(503);
    expect(body.code).toBe('auth_unavailable');
    // Not logged as a bad token: nobody sent one.
    expect(events().map((e) => e.event)).not.toContain('auth.token_invalid');
    // A bad token is still a 401.
    await request(http).get('/staff').set('authorization', 'Bearer nonsense').expect(401);
  });

  it('emits throttle.limited when the rate limit refuses a request', async () => {
    const http = app.getHttpServer();
    written.length = 0;
    for (let i = 0; i < 5; i += 1) await request(http).get('/ok').expect(200);
    await request(http).get('/ok').expect(429);
    const limited = events().filter((e) => e.event === 'throttle.limited');
    expect(limited).toHaveLength(1);
    expect(limited[0]).toMatchObject({ level: 40, route: 'GET /ok' });
    for (const line of records()) expect(line.level as number).toBeLessThan(50);
  });

  it('keeps personal data, tokens and query strings out of the logs', async () => {
    const http = app.getHttpServer();
    // A fresh route bucket for each call: the limit is per route.
    written.length = 0;
    await request(http)
      .post('/echo?invite=SECRET-INVITE&email=person@example.ca')
      .set('authorization', SECRETS[5]!)
      .send({ email: SECRETS[1], dateOfBirth: SECRETS[2], address: SECRETS[3] })
      .expect(201);
    await request(http).delete('/push-tokens/ExponentPushToken[abc123]').expect(200);
    await request(http).get('/worker-style').expect(200);

    const text = written.join('\n');
    expect(records().length).toBeGreaterThanOrEqual(3);
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    // Still useful: the route and the job are there.
    expect(text).toContain('/push-tokens/[redacted]');
    expect(text).toContain('job1');
    expect(text).toContain('Record not found');
  });

  it('redacts personal keys by name, not only the ones listed', async () => {
    written.length = 0;
    await request(app.getHttpServer()).get('/keys').expect(200);
    const text = written.join('\n');
    for (const secret of [
      'LINK-TOKEN',
      'Jane Q Public',
      'jqp-display',
      'cognito-user-1',
      'x-secret',
    ]) {
      expect(text).not.toContain(secret);
    }
    // Not personal, so still there for operations.
    expect(text).toContain('queue-a');
    expect(text).toContain('Person');
  });

  it('does not log body-parser 4xx errors (413, 415) at error', async () => {
    const http = app.getHttpServer();
    written.length = 0;
    await request(http)
      .post('/echo')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ pad: 'x'.repeat(200_000) }))
      .expect(413);
    await request(http)
      .post('/echo')
      .set('content-type', 'application/json')
      .set('content-encoding', 'foo')
      .send('{}')
      .expect(415);
    // Body parsing runs before any guard, so anyone can send these. Nest maps
    // them to an HttpException (platform-express 12.6.3 and later, the locked
    // version); an older platform-express logs each one at error through
    // ExceptionsHandler, so this test guards against a downgrade.
    for (const line of records()) expect(line.level as number).toBeLessThan(50);
  });

  it('records the caller address as clientIp', async () => {
    written.length = 0;
    await request(app.getHttpServer()).get('/missing').expect(404);
    const line = records().find((r) => r.req);
    expect(line?.clientIp).toBeTruthy();
    expect(JSON.stringify(line)).not.toContain('remoteAddress');
  });
});

describe('scrubbing helpers (SOC-APP-09)', () => {
  it('scrubPersonal covers keys by pattern and leaves other fields alone', () => {
    const out = scrubPersonal({
      inviteLinkToken: 'a',
      fullName: 'b',
      displayName: 'c',
      cognitoUsername: 'd',
      contactEmail: 'e',
      nested: { list: [{ pushToken: 'f', modelName: 'User' }] },
      queueName: 'q',
    });
    expect(out).toEqual({
      inviteLinkToken: '[redacted]',
      fullName: '[redacted]',
      displayName: '[redacted]',
      cognitoUsername: '[redacted]',
      contactEmail: '[redacted]',
      nested: { list: [{ pushToken: '[redacted]', modelName: 'User' }] },
      queueName: 'q',
    });
  });

  it('blanks email addresses in error messages of any kind', () => {
    const err = new Error('Email address is not verified: person@example.ca (SES)');
    const out = JSON.stringify(serializeErr(err));
    expect(out).not.toContain('person@example.ca');
    expect(out).toContain('[email]');
  });
});
