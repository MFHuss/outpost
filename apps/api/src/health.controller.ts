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
 * `/health` is the liveness check (and the deploy smoke test). `/health/ready`
 * is what the load balancer's target group checks: it also needs the database
 * (SOC-APP-12). Neither is written to the request log.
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
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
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
      // Warn, not error: the load balancer probes every few seconds, and a
      // database outage is already caught by the healthy-hosts alarm (ADR 0043).
      this.logger.warn({ reason: error instanceof Error ? error.message : 'unknown' }, 'Not ready');
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
    return { status: 'ok' };
  }
}
