import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { ENV, type Env } from '../config/env.js';
import { poolConfigFor } from './database-connection.js';

export type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly signsInWithIam: boolean;

  constructor(@Inject(ENV) env: Env) {
    super({ adapter: new PrismaPg(poolConfigFor(env)) });
    this.signsInWithIam = env.DB_AUTH === 'iam';
  }

  /**
   * In IAM mode, connect once at start-up. A wrong role, region or missing
   * `rds-db:connect` permission otherwise shows up only on the first request
   * (the API) or never in a log anyone reads (the worker has no health check).
   * Failing here stops the process, so ECS does not mark the deployment healthy.
   * Master mode keeps connecting lazily, as before.
   */
  async onModuleInit() {
    if (this.signsInWithIam) await this.$queryRaw`SELECT 1`;
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
