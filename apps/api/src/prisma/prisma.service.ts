import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { ENV, type Env } from '../config/env.js';
import { within } from '../common/within.js';
import { CONNECTION_TIMEOUT_MS, poolConfigFor } from './database-connection.js';

/**
 * How long the start-up check may take: two connection attempts' worth, so a
 * slow first connect is not fatal but a stalled one is.
 */
export const STARTUP_CHECK_TIMEOUT_MS = 2 * CONNECTION_TIMEOUT_MS;

export type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly signsInWithIam: boolean;

  constructor(@Inject(ENV) env: Env) {
    super({ adapter: new PrismaPg(poolConfigFor(env)) });
    this.signsInWithIam = env.DB_AUTH === 'iam';
  }

  /**
   * Start-up check, in both modes: `SELECT 1` within STARTUP_CHECK_TIMEOUT_MS,
   * or the process stops before it listens. The load balancer checks only
   * liveness (ADR 0055), so this is what keeps a release that cannot reach the
   * database (wrong host, password, security group, certificate, or in IAM
   * mode a wrong role, region or `rds-db:connect` permission) from ever
   * becoming healthy: its tasks exit, the old tasks keep serving, and the
   * deployment circuit breaker rolls the release back. It also surfaces the
   * same mistakes in the worker, which has no health check. It runs once, on
   * start, so running tasks are unaffected by a later database outage.
   *
   * Runs on `app.init()` (and `listen`, which calls it). Code that only builds
   * the module without init (the OpenAPI generator, the route inventory test)
   * still needs no database. The operator CLI and the seed do not use this
   * service.
   */
  async onModuleInit() {
    try {
      await within(this.$queryRaw`SELECT 1`, STARTUP_CHECK_TIMEOUT_MS);
    } catch (error) {
      // Prisma's message opens with "Invalid `prisma.$queryRaw()` invocation:"
      // and puts the cause on its last line; keep that line and the code.
      const e = error as { message?: string; code?: string } | undefined;
      const lastLine = (e?.message ?? '').trim().split('\n').at(-1) ?? '';
      const reason = [lastLine, e?.code].filter(Boolean).join(' ') || 'unknown error';
      const mode = this.signsInWithIam ? 'iam' : 'master';
      throw new Error(`Database start-up check failed (DB_AUTH=${mode}): ${reason}`);
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
