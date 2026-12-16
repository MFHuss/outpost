import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { PinoLogger } from 'nestjs-pino';
import { Public } from './auth/decorators.js';
import { PrismaService } from './prisma/prisma.service.js';

/** How long the readiness check waits for the database before answering 503. */
export const READINESS_TIMEOUT_MS = 2_000;

/** Resolves with `work`, or rejects after `ms` (the timer is always cleared). */
async function within<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Two probes (ADR 0055). `/health` is liveness: the process is up and serving
 * HTTP. It never touches the database, because the load balancer checks it
 * and ECS replaces a task the balancer calls unhealthy, and a short database
 * outage must not make ECS replace every task. `/health/ready` is readiness:
 * it also needs the database (SOC-APP-12), and the deploy smoke test and the
 * load test wait for it. Neither is written to the request log.
 */
@ApiExcludeController()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(HealthController.name);
  }

  @Get()
  @Public()
  @SkipThrottle()
  check() {
    return { status: 'ok' };
  }

  /** 200 when the database answers `SELECT 1` within the timeout, otherwise 503. */
  @Get('ready')
  @Public()
  @SkipThrottle()
  async ready() {
    try {
      await within(this.prisma.$queryRaw`SELECT 1`, READINESS_TIMEOUT_MS);
    } catch (error) {
      // Warn, not error: callers poll it while they wait, and a
      // database outage already shows as API 5xx and error logs, which have
      // their own alarms (ADR 0043, ADR 0055).
      this.logger.warn({ reason: error instanceof Error ? error.message : 'unknown' }, 'Not ready');
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
    return { status: 'ok' };
  }
}
