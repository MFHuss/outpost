import { ServiceUnavailableException } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import { HealthController, READINESS_TIMEOUT_MS } from './health.controller.js';
import type { PrismaService } from './prisma/prisma.service.js';

function controller(query: () => Promise<unknown>) {
  const logger = { setContext: vi.fn(), warn: vi.fn() };
  const prisma = { $queryRaw: query } as unknown as PrismaService;
  return { ctl: new HealthController(prisma, logger as unknown as PinoLogger), logger };
}

describe('GET /health (ADR 0055)', () => {
  it('is alive without asking the database', () => {
    const query = vi.fn(() => Promise.reject(new Error('connection refused')));
    const { ctl } = controller(query);
    expect(ctl.check()).toEqual({ status: 'ok' });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('GET /health/ready (SOC-APP-12)', () => {
  afterEach(() => vi.useRealTimers());

  it('is ready when the database answers', async () => {
    const { ctl, logger } = controller(() => Promise.resolve([{ '?column?': 1 }]));
    await expect(ctl.ready()).resolves.toEqual({ status: 'ok' });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('answers 503 when the query fails, without logging at error', async () => {
    const { ctl, logger } = controller(() => Promise.reject(new Error('connection refused')));
    await expect(ctl.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('answers 503 when the database never answers', async () => {
    vi.useFakeTimers();
    const { ctl } = controller(() => new Promise(() => {}));
    const outcome = expect(ctl.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS + 1);
    await outcome;
  });
});
