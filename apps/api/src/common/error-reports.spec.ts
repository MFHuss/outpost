import { Controller, Get, type INestApplication, Module, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Logger, LoggerModule, PinoLogger } from 'nestjs-pino';
import { Writable } from 'node:stream';
import request from 'supertest';
import { pinoHttpOptions } from './logging.js';

@Controller()
class ProbeController {
  @Get('boom')
  boom(): never {
    throw Object.assign(new Error('Priya Nair, priya@outpost.example, 1203 9 Ave SE'), {
      code: 'P2002',
      meta: { target: 'SECRET' },
    });
  }

  @Get('missing')
  missing(): never {
    throw new NotFoundException();
  }
}

// In its own file because nestjs-pino keeps one root logger per process (see worker/logging.spec.ts).
describe('error reports from the API and worker (ADR 0065)', () => {
  let app: INestApplication;
  const sent: string[] = [];
  const reports = () =>
    sent.map((body) => JSON.parse(body.trimEnd().split('\n')[2]!) as Record<string, unknown>);

  beforeAll(async () => {
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return new Response(null, { status: 200 });
    });
    const sink = new Writable({ write: (_chunk, _enc, done) => done() });
    const env = {
      LOG_LEVEL: 'info',
      APP_ENV: 'dev',
      SENTRY_DSN: 'https://abc123@o1.ingest.de.sentry.io/42',
    } as const;
    @Module({
      imports: [LoggerModule.forRoot({ pinoHttp: [pinoHttpOptions(env, false), sink] })],
      controllers: [ProbeController],
    })
    class TestModule {}
    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    app.useLogger(app.get(Logger));
    await app.init();
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await app.close();
  });
  beforeEach(() => void (sent.length = 0));

  it('sends one report for a 500, with nothing from the request or the message', async () => {
    await request(app.getHttpServer())
      .get('/boom?email=priya@outpost.example')
      .set('authorization', 'Bearer SECRET')
      .set('cookie', 'session=SECRET')
      .expect(500);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    // Long enough for the request's own log line, which must not send a second one.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toHaveLength(1);
    expect(reports()[0]).toMatchObject({ environment: 'dev', tags: { code: 'P2002' } });
    expect(sent[0]).not.toMatch(/priya|Ave|SECRET|boom\?|authorization|cookie/i);
  });

  it('sends nothing for a 404, a warning or a line with no error', async () => {
    await request(app.getHttpServer()).get('/missing').expect(404);
    const logger = await app.resolve(PinoLogger);
    logger.warn({ err: new Error('x') }, 'Not ready');
    logger.error({ email: 'priya@outpost.example' }, 'Priya');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);
  });

  it('sends the error of a failed worker job, and not the job', async () => {
    const logger = await app.resolve(PinoLogger);
    logger.error(
      { err: new TypeError('fetch failed'), payload: { address: 'SECRET' } },
      'Job failed',
    );
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain('fetch failed');
    expect(sent[0]).not.toMatch(/SECRET|Job failed/);
  });

  it('adds no hook at all without a DSN', () => {
    expect(pinoHttpOptions({ LOG_LEVEL: 'info' }, false)).not.toHaveProperty('hooks');
  });
});
